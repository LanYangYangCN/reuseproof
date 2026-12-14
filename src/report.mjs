// L6：渲染 —— 只做排版，不做判定。屏幕上出现的每个结论都必须来自 audit / checkRequest 的结果。
//
// 三条纪律（与家族其它项目一致）：
//   · 策略名、头值里可能有控制字符：走 show() / screenText() 转义后再上屏。
//   · 退出码行由 CLI 层用 withExit() 统一追加到最后一行 —— 渲染函数只把「结论」写在倒数第二行。
//   · --json 输出不追加退出码行：退出码在 JSON 的 exitCode 字段里。
import { VERSION } from './version.mjs';
import { RULES, LAYERS, LAYER_LABELS } from './rules.mjs';
import { VERDICT_LABELS } from './verdict.mjs';

const PAD = (s, n) => String(s).padEnd(n, ' ');

// 控制字符 → 可见转义（只影响屏幕，不影响 JSON 里的原始值）。
export function screenText(s) {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0x0D) out += '\\r';
    else if (c === 0x0A) out += '\\n';
    else if (c === 0x09) out += '\\t';
    else if (c < 0x20 || c === 0x7F || (c >= 0x80 && c <= 0x9F)) out += `\\u${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += s[i];
  }
  return out;
}

// 屏幕上的字符串字面量：JSON 转义后再转义 C1 控制字符。
export function show(s) {
  return screenText(JSON.stringify(String(s)));
}

// 由 CLI 统一追加退出码行：保证「最后一行永远是 退出码 N」，且与真实退出码同源。
export function withExit(text, exitCode) {
  const body = text.endsWith('\n') ? text : `${text}\n`;
  return `${body}退出码 ${exitCode}\n`;
}

function fmtHeaders(h) {
  const keys = Object.keys(h).sort();
  if (keys.length === 0) return '（无）';
  return keys.map((k) => `${k}: ${screenText(h[k])}`).join('、');
}

function findingLines(findings, indent) {
  if (findings.length === 0) return [`${indent}发现（0）：无`];
  const lines = [`${indent}发现（${findings.length}）：`];
  for (const f of findings) {
    lines.push(`${indent}  [${PAD(f.severity, 8)}] ${f.code}  ${PAD(f.title, 46)}  ${screenText(f.message)}`);
  }
  return lines;
}

export function renderAudit(result, opts = {}) {
  if (opts.quiet) return `${result.verdict}\n`;
  const c = result.counts;
  const obs = result.proof.obligations;
  const countStatus = (s) => obs.filter((o) => o.status === s).length;
  const p = result.policy;
  const opaque = p.opaqueDials.length ? p.opaqueDials.join('、') : '（无）';
  const lines = [
    `reuseproof ${VERSION} · HTTP 缓存复用判定策略审计（RFC 9111）`,
    `策略 ${screenText(result.name)} · 缓存 ${p.cache} · 新鲜度优先级 ${p.freshness.precedence} · 启发式 ${p.freshness.heuristic} · opaque ${opaque}`,
    `结构证明 ${result.proof.status}（${obs.length} 条义务：违反 ${countStatus('violated')} · 满足 ${countStatus('satisfied')} · 未决 ${countStatus('unproven')} · 不适用 ${countStatus('na')}）：`,
  ];
  for (const o of obs) {
    lines.push(`  [${PAD(o.status, 9)}] ${o.id}  ${screenText(o.claim)} —— ${screenText(o.detail)}`);
  }
  lines.push(...findingLines(result.findings, ''));
  const d = result.search.divergences;
  const overPermissive = d.filter((x) => x.direction === 'over-permissive').length;
  const overRestrictive = d.filter((x) => x.direction === 'over-restrictive').length;
  lines.push(`见证 ${c.witnesses} 条（divergence ${c.byKind.divergence} · unmodeled ${c.byKind.unmodeled} · proof-contradiction ${c.byKind['proof-contradiction']}）· 严重度 critical ${c.bySeverity.critical} / error ${c.bySeverity.error} / warning ${c.bySeverity.warning} / unproven ${c.bySeverity.unproven}`);
  lines.push(`见证搜索 ${result.search.checked} 个场景：分歧 ${d.length} 个（策略更宽松 ${overPermissive} · 策略更保守 ${overRestrictive}）· opaque 未决 ${result.search.unknown} 个`);
  lines.push('');
  lines.push(`结论 ${result.verdict} —— ${VERDICT_LABELS[result.verdict]}`);
  return `${lines.join('\n')}\n`;
}

export function renderCheckRequest(info) {
  const s = info.scenario;
  const lines = [
    `reuseproof ${VERSION} · 单个场景的复用判定对照`,
    `策略 ${screenText(info.policy)} · 缓存类型见策略`,
    `已存响应 ${s.stored.status} · 头 ${fmtHeaders(s.stored.headers)} · 原请求头 ${fmtHeaders(s.stored.requestHeaders)} · requestTime=${s.stored.requestTime} responseTime=${s.stored.responseTime}`,
    `新请求 ${s.request.method} · 头 ${fmtHeaders(s.request.headers)} · now=${s.now}`,
    `策略判定 ${info.policyResult.outcome}（${info.policyResult.reason}）· currentAge=${info.policyResult.currentAge ?? '（未算）'} freshnessLifetime=${info.policyResult.freshnessLifetime ?? '（未算）'}${info.policyResult.freshnessSource ? ` source=${info.policyResult.freshnessSource}` : ''} · ${info.policyResult.steps.length} 步：`,
  ];
  for (const st of info.policyResult.steps) {
    const detail = st.detail ? `（${screenText(st.detail)}）` : '';
    lines.push(`  [${PAD(st.action, 6)}] ${st.step}${detail}`);
  }
  lines.push(`RFC 9111 参考 ${info.referenceResult.outcome}（${info.referenceResult.reason}）· currentAge=${info.referenceResult.currentAge} freshnessLifetime=${info.referenceResult.freshnessLifetime} source=${info.referenceResult.freshnessSource}`);
  const tag = info.code ? `${info.decision}（${info.code}）` : info.decision;
  lines.push(`结论 ${tag} —— ${screenText(info.message)}`);
  return `${lines.join('\n')}\n`;
}

export function renderRules() {
  const lines = [`reuseproof ${VERSION} · 规则表（${RULES.length} 条 / ${LAYERS.length} 层）`];
  for (const layer of LAYERS) {
    lines.push('');
    lines.push(`[${layer}] ${LAYER_LABELS[layer]}`);
    for (const r of RULES.filter((x) => x.layer === layer)) {
      lines.push(`  ${r.code}  ${PAD(r.severity, 8)}  ${PAD(r.title, 46)}  ${r.summary}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function toJson(result) {
  return `${JSON.stringify({ version: VERSION, ...result }, null, 2)}\n`;
}
