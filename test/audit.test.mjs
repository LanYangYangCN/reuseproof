import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  auditPolicy, checkRequest, crossCheck, PolicyError, SCHEMA,
} from '../src/index.mjs';

const FIX = (name) => JSON.parse(readFileSync(new URL(`../examples/fixtures/${name}`, import.meta.url), 'utf8'));

const BUGS = [
  ['RP101', 'storage-no-store-ignored.json'], ['RP102', 'storage-private-shared-ignored.json'], ['RP103', 'storage-authorization-shared-ignored.json'],
  ['RP104', 'storage-heuristic-status-not-allowed.json'], ['RP105', 'storage-method-not-cacheable.json'],
  ['RP110', 'freshness-expires-overrides-max-age.json'], ['RP111', 'freshness-s-maxage-ignored-shared.json'], ['RP112', 'freshness-private-uses-s-maxage.json'],
  ['RP113', 'freshness-invalid-expires-fresh.json'], ['RP114', 'freshness-heuristic-wrong-fraction.json'], ['RP115', 'freshness-heuristic-fixed-ignores-last-modified.json'],
  ['RP116', 'freshness-heuristic-disabled.json'],
  ['RP120', 'age-apparent-age-ignored.json'], ['RP121', 'age-response-delay-missing.json'], ['RP122', 'age-resident-time-missing.json'],
  ['RP123', 'age-header-ignored.json'], ['RP124', 'age-negative-apparent-not-clamped.json'], ['RP125', 'age-delta-seconds-wrap32.json'],
  ['RP130', 'directives-no-cache-ignored.json'], ['RP131', 'directives-must-revalidate-ignored.json'], ['RP132', 'directives-stale-always.json'],
  ['RP133', 'directives-stale-while-revalidate-ignored.json'], ['RP134', 'directives-stale-while-revalidate-window-wrong.json'],
  ['RP140', 'request-no-cache-ignored.json'], ['RP141', 'request-max-age-ignored.json'], ['RP142', 'request-min-fresh-ignored.json'],
  ['RP143', 'request-fresh-boundary-inclusive.json'], ['RP144', 'request-max-stale-ignored.json'],
  ['RP150', 'vary-ignored.json'], ['RP151', 'vary-star-matches.json'], ['RP152', 'vary-first-only.json'], ['RP153', 'vary-value-case-folded.json'],
];

test('sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）', () => {
  for (const file of ['sound.json', 'defaults.json']) {
    const r = auditPolicy(FIX(file));
    assert.equal(r.verdict, 'sound', file);
    assert.equal(r.exitCode, 0);
    assert.equal(r.findings.length, 0);
    assert.equal(r.proof.status, 'sound');
    assert.equal(r.counts.witnesses, 0);
    assert.equal(r.search.divergences.length, 0);
    assert.equal(r.search.unknown, 0);
  }
});

test('每条缺陷夹具审计为 flawed，恰好一条对应规则发现，见证可复现', () => {
  for (const [code, file] of BUGS) {
    const r = auditPolicy(FIX(file));
    assert.equal(r.verdict, 'flawed', file);
    assert.equal(r.exitCode, 1, file);
    assert.deepEqual(r.findings.map((f) => f.code), [code], file);
    const f = r.findings[0];
    assert.equal(f.witness.kind, 'divergence');
    assert.equal(f.witness.rule, code);
    assert.ok(f.witness.stored && f.witness.request && Number.isInteger(f.witness.now));
    assert.ok(['over-permissive', 'over-restrictive'].includes(f.witness.direction));
    assert.ok(r.search.divergences.length >= 1, `${file} 见证搜索应至少探到一个分歧`);
    assert.equal(r.counts.witnesses, 1);
  }
});

test('警告级规则（RP116 / RP133 / RP144）仍判 flawed，方向为策略更保守', () => {
  for (const [code, file] of [['RP116', 'freshness-heuristic-disabled.json'], ['RP133', 'directives-stale-while-revalidate-ignored.json'], ['RP144', 'request-max-stale-ignored.json']]) {
    const r = auditPolicy(FIX(file));
    assert.equal(r.verdict, 'flawed', code);
    assert.equal(r.findings[0].severity, 'warning');
    assert.equal(r.findings[0].witness.direction, 'over-restrictive');
    assert.equal(r.counts.bySeverity.warning, 1);
  }
});

test('四个 opaque 策略都判 unproven（退出码 3），只发 RP160', () => {
  for (const [file, dial] of [
    ['opaque-precedence.json', 'freshness.precedence'], ['opaque-heuristic.json', 'freshness.heuristic'],
    ['opaque-stale.json', 'directives.stale'], ['opaque-vary.json', 'vary.match'],
  ]) {
    const r = auditPolicy(FIX(file));
    assert.equal(r.verdict, 'unproven', file);
    assert.equal(r.exitCode, 3);
    assert.deepEqual(r.findings.map((f) => f.code), ['RP160'], file);
    assert.equal(r.findings[0].witness.dial, dial);
    assert.equal(r.proof.status, 'unproven');
    assert.equal(r.policy.opaqueDials[0], dial);
    assert.ok(r.search.unknown > 0, `${file} 应有未决场景`);
  }
});

test('opaque 阻断见证：结构违反被降级为 unproven，不冒充已确认缺陷', () => {
  const r = auditPolicy(FIX('opaque-blocks-witness.json'));
  assert.equal(r.verdict, 'unproven');
  assert.deepEqual(r.findings.map((f) => f.code), ['RP160']);
  const o = r.proof.obligations.find((x) => x.id === 'RP101');
  assert.equal(o.status, 'unproven');
  assert.match(o.detail, /阻断/);
  // 证明层没拦住的违反（RP116 的见证要到陈旧一步才撞上 directives.stale=opaque）由审计层复核降级：
  // 必须给出「见证被 opaque dial 阻断」的说明，且不能再发 RP161（未决不等于两层矛盾）。
  const w = auditPolicy({ schema: SCHEMA, name: 'opaque-stale-witness', directives: { stale: 'opaque' }, freshness: { heuristic: 'none' } });
  assert.equal(w.verdict, 'unproven');
  assert.equal(w.exitCode, 3);
  assert.deepEqual(w.findings.map((f) => f.code), ['RP160']);
  const rp116 = w.proof.obligations.find((x) => x.id === 'RP116');
  assert.equal(rp116.status, 'unproven');
  assert.match(rp116.detail, /见证被 opaque dial（directives\.stale）阻断，未能确认/);
});

test('multi-bug：三条发现按规则顺序排列，计数与搜索一致', () => {
  const r = auditPolicy(FIX('multi-bug.json'));
  assert.equal(r.verdict, 'flawed');
  assert.deepEqual(r.findings.map((f) => f.code), ['RP101', 'RP110', 'RP150']);
  assert.equal(r.counts.findings, 3);
  assert.equal(r.counts.witnesses, 3);
  assert.equal(r.counts.byKind.divergence, 3);
  assert.equal(r.counts.bySeverity.critical, 3);
  const d = r.search.divergences;
  const permissive = d.filter((x) => x.direction === 'over-permissive');
  const restrictive = d.filter((x) => x.direction === 'over-restrictive');
  assert.equal(permissive.length + restrictive.length, d.length);
  assert.ok(permissive.length >= 3, 'no-store / vary.match=none / expires-vs-max-age 至少 3 条更宽松');
  assert.ok(restrictive.length >= 1, 'expires-max-age 在 Expires 早于 max-age 时策略更保守');
  assert.equal(r.counts.witnesses, r.findings.filter((f) => f.witness.kind === 'divergence').length);
});

test('非法策略抛出 PolicyError（退出码映射交给 CLI）', () => {
  assert.throws(() => auditPolicy(FIX('invalid-schema.json')), PolicyError);
  assert.throws(() => auditPolicy(FIX('invalid-enum.json')), /freshness\.precedence/);
});

test('审计结果带完整策略摘要与规则顺序稳定的 JSON 形状', () => {
  const r = auditPolicy(FIX('sound.json'));
  assert.equal(r.schema, SCHEMA);
  assert.equal(r.name, 'rfc-baseline');
  assert.equal(r.policy.cache, 'shared');
  assert.deepEqual(r.policy.opaqueDials, []);
  assert.equal(r.proof.obligations.length, 32);
  assert.deepEqual(Object.keys(r.counts.bySeverity), ['critical', 'error', 'warning', 'unproven']);
  assert.equal(typeof r.search.checked, 'number');
});

test('crossCheck：证明 sound 但搜索有分歧 → RP161 proof:witness-mismatch', () => {
  const proof = { status: 'sound', obligations: [] };
  const search = { divergences: [{ id: 'stale-plain', policy: 'reuse', reference: 'revalidate', direction: 'over-permissive' }] };
  const out = crossCheck(proof, [], 'p', search, false);
  assert.equal(out.length, 1);
  assert.equal(out[0].code, 'RP161');
  assert.equal(out[0].witness.source, 'proof:witness-mismatch');
});

test('crossCheck：证明 flawed 却无确认发现 → RP161 proof:missing-witness', () => {
  const out = crossCheck({ status: 'flawed', obligations: [] }, [], 'p', { divergences: [] }, false);
  assert.equal(out.length, 1);
  assert.equal(out[0].witness.source, 'proof:missing-witness');
});

test('crossCheck：证明 unproven 却无 RP160/RP161 → RP161 proof:no-reason', () => {
  const out = crossCheck({ status: 'unproven', obligations: [] }, [], 'p', { divergences: [] }, true);
  assert.equal(out.length, 1);
  assert.equal(out[0].witness.source, 'proof:no-reason');
  assert.deepEqual(crossCheck({ status: 'unproven', obligations: [] }, [{ code: 'RP160' }], 'p', { divergences: [] }, true), []);
});

test('crossCheck：flawed 且有确认发现 → 不追加矛盾', () => {
  const findings = [{ code: 'RP110', witness: { kind: 'divergence' } }];
  assert.deepEqual(crossCheck({ status: 'flawed', obligations: [] }, findings, 'p', { divergences: [{ id: 'x' }] }, false), []);
});

test('auditPolicy 注入坏证明（sound + 空义务）时由搜索揭穿并弃权', () => {
  const r = auditPolicy(FIX('directives-stale-always.json'), { prove: () => ({ status: 'sound', obligations: [] }) });
  assert.equal(r.verdict, 'unproven');
  assert.equal(r.exitCode, 3);
  assert.equal(r.findings[0].code, 'RP161');
  assert.equal(r.findings[0].witness.source, 'proof:witness-mismatch');
});

test('check-request：一致 → agree / 0，分歧 → diverge / 1 并给出规则码', () => {
  const agree = checkRequest(FIX('sound.json'), FIX('scenario-fresh.json'));
  assert.equal(agree.decision, 'agree');
  assert.equal(agree.exitCode, 0);
  assert.equal(agree.code, null);
  assert.equal(agree.policyResult.outcome, 'reuse');
  assert.ok(agree.policyResult.steps.length > 0);

  const diverge = checkRequest(FIX('request-max-age-ignored.json'), FIX('scenario-request-max-age.json'));
  assert.equal(diverge.decision, 'diverge');
  assert.equal(diverge.exitCode, 1);
  assert.equal(diverge.code, 'RP141');
  assert.equal(diverge.agrees, false);
  assert.match(diverge.message, /RP141 request-max-age-ignored/);
});

test('check-request：策略更保守的分歧也判 diverge（RP133 / RP144）', () => {
  const r = checkRequest(FIX('request-max-stale-ignored.json'), FIX('scenario-max-stale.json'));
  assert.equal(r.decision, 'diverge');
  assert.equal(r.exitCode, 1);
  assert.equal(r.code, 'RP144');
  assert.equal(r.policyResult.outcome, 'revalidate');
  assert.equal(r.referenceResult.outcome, 'reuse');
});

test('check-request：走到 opaque dial → unknown / 3（RP160）', () => {
  const r = checkRequest(FIX('opaque-vary.json'), FIX('scenario-vary-mismatch.json'));
  assert.equal(r.decision, 'unknown');
  assert.equal(r.exitCode, 3);
  assert.equal(r.code, 'RP160');
  assert.equal(r.policyResult.outcome, 'unknown');
  assert.equal(r.referenceResult.outcome, 'revalidate');
});

test('check-request：非法场景抛出带「场景不合法」的 PolicyError', () => {
  assert.throws(() => checkRequest(FIX('sound.json'), FIX('scenario-invalid.json')), /场景不合法/);
  assert.throws(() => checkRequest(FIX('sound.json'), { stored: {}, request: {}, now: 1 }), PolicyError);
});
