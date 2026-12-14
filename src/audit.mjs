// L5：审计编排 —— 策略校验 → 结构证明 + 逐条见证复核 + 见证搜索 → 两层证据交叉核对 → 三值结论。
//
// 两条独立证据：
//   proof.mjs   只看策略 dial，推导每条规则义务是否被违反（不生成场景、不调求值器）
//   witness.mjs 构造具体场景，同时问策略求值器与 RFC 9111 参考求值器，只有真的分歧才出见证
// 两层必须同向：
//   · 证明说 sound，见证搜索却找到分歧 → RP161（proof:witness-mismatch）弃权
//   · 证明说 flawed，却没有任何一条违反义务能被见证确认 → RP161（proof:missing-witness）弃权
//   · 证明说 unproven，却没有任何 RP160 / RP161 说明原因 → RP161（proof:no-reason）弃权
// 违反义务的见证若被其它 opaque dial 阻断（求值返回 unknown），该义务降级为 unproven，
// 由 RP160 说明原因 —— 不把「没确认」冒充成「已确认缺陷」。
import { validatePolicy, opaqueDials } from './policy.mjs';
import { provePolicy } from './proof.mjs';
import { buildWitness, collectWitnesses } from './witness.mjs';
import { RULES_BY_CODE, RULE_ORDER, finding } from './rules.mjs';
import { EXIT_CODES, exitCodeForVerdict, verdictFromFindings, combineProofStatuses } from './verdict.mjs';
import { PolicyError } from './errors.mjs';
import { evaluatePolicy } from './evaluate.mjs';
import { evaluateReference } from './reference.mjs';
import { normalizeScenario } from './scenario.mjs';

export { PolicyError };

// 不抛异常的校验入口：返回 { ok, errors }。
export function checkPolicy(raw) {
  try {
    validatePolicy(raw);
    return { ok: true, errors: [] };
  } catch (e) {
    if (e instanceof PolicyError) return { ok: false, errors: [e.message] };
    throw e;
  }
}

function sortFindings(list) {
  return [...list].sort((a, b) => {
    const ra = RULE_ORDER.get(a.code) ?? 999;
    const rb = RULE_ORDER.get(b.code) ?? 999;
    if (ra !== rb) return ra - rb;
    const ka = `${a.witness?.kind ?? ''}|${a.witness?.scenario ?? a.witness?.source ?? a.witness?.dial ?? ''}`;
    const kb = `${b.witness?.kind ?? ''}|${b.witness?.scenario ?? b.witness?.source ?? b.witness?.dial ?? ''}`;
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.message < b.message ? -1 : a.message > b.message ? 1 : 0;
  });
}

function summarizePolicy(policy) {
  return {
    cache: policy.cache,
    storage: { ...policy.storage },
    freshness: { ...policy.freshness },
    age: { ...policy.age },
    directives: { ...policy.directives },
    request: { ...policy.request },
    vary: { ...policy.vary },
    opaqueDials: opaqueDials(policy),
  };
}

function countFindings(findings) {
  const bySeverity = {};
  for (const s of ['critical', 'error', 'warning', 'unproven']) {
    bySeverity[s] = findings.filter((f) => f.severity === s).length;
  }
  const kinds = ['divergence', 'unmodeled', 'proof-contradiction'];
  const byKind = {};
  for (const k of kinds) byKind[k] = findings.filter((f) => f.witness?.kind === k).length;
  return {
    findings: findings.length,
    witnesses: byKind.divergence,
    bySeverity,
    byKind,
  };
}

function divergenceWitness(code, scenario, pol, ref) {
  return {
    kind: 'divergence',
    rule: code,
    scenario: scenario.id,
    policy: pol.outcome,
    reference: ref.outcome,
    direction: pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive',
    stored: {
      status: scenario.stored.status,
      headers: { ...scenario.stored.headers },
      requestHeaders: { ...scenario.stored.requestHeaders },
      requestTime: scenario.stored.requestTime,
      responseTime: scenario.stored.responseTime,
    },
    request: { method: scenario.request.method, headers: { ...scenario.request.headers } },
    now: scenario.now,
  };
}

// 两层证据必须同向；返回需要追加的 RP161 发现（0 或 1 条）。
export function crossCheck(proof, findings, subject, search, hasOpaque) {
  const contradiction = findings.some((f) => f.code === 'RP161');
  const confirmed = findings.filter((f) => f.code !== 'RP160' && f.code !== 'RP161');
  if (proof.status === 'sound' && search.divergences.length > 0 && !contradiction) {
    return [finding('RP161', subject, `结构证明给出 sound，但见证搜索在 ${search.divergences.length} 个场景上找到分歧（首个：${search.divergences[0].id}）；两层证据矛盾，弃权`, { kind: 'proof-contradiction', source: 'proof:witness-mismatch' })];
  }
  if (proof.status === 'flawed' && confirmed.length === 0 && !contradiction) {
    return [finding('RP161', subject, '结构证明给出 flawed，但没有任何可复现的见证被确认；证明义务未被满足', { kind: 'proof-contradiction', source: 'proof:missing-witness' })];
  }
  if (proof.status === 'unproven' && !findings.some((f) => f.code === 'RP160' || f.code === 'RP161')) {
    return [finding('RP161', subject, '结构证明未能闭环，且没有给出具体原因；弃权', { kind: 'proof-contradiction', source: 'proof:no-reason' })];
  }
  if (proof.status === 'flawed' && !hasOpaque && search.divergences.length === 0 && confirmed.length > 0) {
    // 有确认缺陷但见证语料一个分歧都没探到：不是矛盾（语料有限），仅记录，不弃权。
    return [];
  }
  return [];
}

export function auditPolicy(raw, options = {}) {
  const policy = validatePolicy(raw);
  const prove = options.prove ?? provePolicy;
  const baseProof = prove(policy);
  const obligations = baseProof.obligations.map((o) => ({ ...o }));
  const opaque = opaqueDials(policy);
  const hasOpaque = opaque.length > 0;

  const merged = [];
  const seen = new Set();
  const push = (f) => {
    const key = `${f.code}|${f.subject}|${f.witness?.kind ?? ''}|${f.witness?.scenario ?? f.witness?.source ?? f.witness?.dial ?? ''}|${f.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(f);
  };

  for (const o of obligations) {
    if (o.status !== 'violated') continue;
    const witness = buildWitness(o.code, policy);
    const pol = evaluatePolicy(policy, witness);
    const ref = evaluateReference(witness, policy.cache);
    if (pol.outcome === 'unknown') {
      o.status = 'unproven';
      o.detail = `${o.detail}；见证被 opaque dial（${pol.opaqueDial}）阻断，未能确认`;
      continue;
    }
    if (pol.outcome === witness.expected.policy && ref.outcome === witness.expected.reference) {
      const rule = RULES_BY_CODE.get(o.code);
      const dir = pol.outcome === 'reuse' ? '策略更宽松（RFC 参考会回源）' : '策略更保守（RFC 参考允许复用）';
      push(finding(o.code, policy.name, `${rule.summary}；见证 ${witness.id}：策略 ${pol.outcome}（${pol.reason}） vs 参考 ${ref.outcome}（${ref.reason}），${dir}`, divergenceWitness(o.code, witness, pol, ref)));
    } else {
      o.status = 'unproven';
      o.detail = `${o.detail}；见证 ${witness.id} 未复现预期分歧（策略 ${pol.outcome}/${pol.reason}，参考 ${ref.outcome}/${ref.reason}）`;
      push(finding('RP161', policy.name, `结构证明称 ${o.code} 被违反，但见证 ${witness.id} 未复现预期分歧（策略 ${pol.outcome}，参考 ${ref.outcome}）；两层证据矛盾，弃权`, { kind: 'proof-contradiction', source: 'proof:witness-mismatch', rule: o.code }));
    }
  }

  const proof = { status: combineProofStatuses(obligations.map((o) => o.status)), obligations };

  for (const dial of opaque) {
    push(finding('RP160', policy.name, `策略把 ${dial} 标为 opaque：该 dial 的求值行为未声明，无法判定（弃权）`, { kind: 'unmodeled', dial }));
  }

  const searchRaw = collectWitnesses(policy);
  const search = {
    checked: searchRaw.checked,
    unknown: searchRaw.unknown,
    divergences: searchRaw.divergences.map((d) => ({
      id: d.id, policy: d.policy, reference: d.reference, direction: d.direction,
      policyReason: d.policyReason, referenceReason: d.referenceReason,
    })),
  };

  for (const f of crossCheck(proof, merged, policy.name, searchRaw, hasOpaque)) push(f);

  const findings = sortFindings(merged);
  const verdict = verdictFromFindings(findings);
  return {
    schema: policy.schema,
    name: policy.name,
    verdict,
    exitCode: exitCodeForVerdict(verdict),
    policy: summarizePolicy(policy),
    proof,
    findings,
    counts: countFindings(findings),
    search,
  };
}

function sameOutcomePair(w, pol, ref) {
  return w.expected.policy === pol.outcome && w.expected.reference === ref.outcome;
}

function divergenceCode(policy, pol, ref) {
  const proof = provePolicy(policy);
  for (const o of proof.obligations) {
    if (o.status !== 'violated') continue;
    const w = buildWitness(o.code, policy);
    if (sameOutcomePair(w, pol, ref)) return o.code;
  }
  const first = proof.obligations.find((o) => o.status === 'violated');
  return first ? first.code : null;
}

// 单个场景的判定对照：同一场景分别问策略求值器与 RFC 9111 参考求值器，给出 agree / diverge / unknown。
export function checkRequest(rawPolicy, rawScenario) {
  const policy = validatePolicy(rawPolicy);
  let scenario;
  try {
    scenario = normalizeScenario(rawScenario);
  } catch (e) {
    if (e instanceof PolicyError) throw new PolicyError(`场景不合法：${e.message}`);
    throw e;
  }
  const pol = evaluatePolicy(policy, scenario);
  const ref = evaluateReference(scenario, policy.cache);
  const agrees = pol.outcome === ref.outcome;

  let decision = 'agree';
  let exitCode = EXIT_CODES.SOUND;
  let code = null;
  let message = `策略判定与 RFC 9111 参考一致：${pol.outcome}（${pol.reason} / ${ref.reason}）`;
  if (pol.outcome === 'unknown') {
    decision = 'unknown';
    exitCode = EXIT_CODES.UNPROVEN;
    code = 'RP160';
    message = `策略把 ${pol.opaqueDial} 标为 opaque：该 dial 的求值行为未声明，判定不可得（弃权）`;
  } else if (!agrees) {
    decision = 'diverge';
    exitCode = EXIT_CODES.FLAWED;
    code = divergenceCode(policy, pol, ref);
    const title = code ? RULES_BY_CODE.get(code)?.title ?? 'divergence' : 'divergence';
    message = `策略判为 ${pol.outcome}（${pol.reason}），RFC 9111 参考为 ${ref.outcome}（${ref.reason}）${code ? `（${code} ${title}）` : ''}`;
  }

  return {
    policy: policy.name,
    scenario: {
      stored: {
        status: scenario.stored.status,
        headers: { ...scenario.stored.headers },
        requestHeaders: { ...scenario.stored.requestHeaders },
        requestTime: scenario.stored.requestTime,
        responseTime: scenario.stored.responseTime,
      },
      request: { method: scenario.request.method, headers: { ...scenario.request.headers } },
      now: scenario.now,
    },
    decision,
    code,
    exitCode,
    agrees,
    message,
    policyResult: {
      outcome: pol.outcome,
      reason: pol.reason,
      currentAge: pol.currentAge,
      freshnessLifetime: pol.freshnessLifetime,
      freshnessSource: pol.freshnessSource,
      steps: pol.steps,
    },
    referenceResult: {
      outcome: ref.outcome,
      reason: ref.reason,
      currentAge: ref.currentAge,
      freshnessLifetime: ref.freshnessLifetime,
      freshnessSource: ref.freshnessSource,
    },
  };
}
