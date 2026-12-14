import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validatePolicy, buildWitness, SCENARIOS, collectWitnesses, evaluatePolicy, evaluateReference, SCHEMA,
} from '../src/index.mjs';

const FIX = (name) => JSON.parse(readFileSync(new URL(`../examples/fixtures/${name}`, import.meta.url), 'utf8'));

const FIXTURE_BY_CODE = {
  RP101: 'storage-no-store-ignored.json', RP102: 'storage-private-shared-ignored.json', RP103: 'storage-authorization-shared-ignored.json',
  RP104: 'storage-heuristic-status-not-allowed.json', RP105: 'storage-method-not-cacheable.json',
  RP110: 'freshness-expires-overrides-max-age.json', RP111: 'freshness-s-maxage-ignored-shared.json', RP112: 'freshness-private-uses-s-maxage.json',
  RP113: 'freshness-invalid-expires-fresh.json', RP114: 'freshness-heuristic-wrong-fraction.json', RP115: 'freshness-heuristic-fixed-ignores-last-modified.json',
  RP116: 'freshness-heuristic-disabled.json',
  RP120: 'age-apparent-age-ignored.json', RP121: 'age-response-delay-missing.json', RP122: 'age-resident-time-missing.json',
  RP123: 'age-header-ignored.json', RP124: 'age-negative-apparent-not-clamped.json', RP125: 'age-delta-seconds-wrap32.json',
  RP130: 'directives-no-cache-ignored.json', RP131: 'directives-must-revalidate-ignored.json', RP132: 'directives-stale-always.json',
  RP133: 'directives-stale-while-revalidate-ignored.json', RP134: 'directives-stale-while-revalidate-window-wrong.json',
  RP140: 'request-no-cache-ignored.json', RP141: 'request-max-age-ignored.json', RP142: 'request-min-fresh-ignored.json',
  RP143: 'request-fresh-boundary-inclusive.json', RP144: 'request-max-stale-ignored.json',
  RP150: 'vary-ignored.json', RP151: 'vary-star-matches.json', RP152: 'vary-first-only.json', RP153: 'vary-value-case-folded.json',
};

test('每条规则的见证都在对应缺陷策略上复现预期分歧', () => {
  const codes = Object.keys(FIXTURE_BY_CODE);
  assert.equal(codes.length, 32);
  for (const code of codes) {
    const policy = validatePolicy(FIX(FIXTURE_BY_CODE[code]));
    const w = buildWitness(code, policy);
    const pol = evaluatePolicy(policy, w);
    const ref = evaluateReference(w, policy.cache);
    assert.equal(pol.outcome, w.expected.policy, `${code} 策略判定`);
    assert.equal(ref.outcome, w.expected.reference, `${code} 参考判定`);
  }
});

test('RP115 固定寿命为 1 秒时见证改用 5 秒跨度', () => {
  const policy = validatePolicy({ schema: SCHEMA, freshness: { heuristic: 'fixed', heuristicFixedSeconds: 1 } });
  const w = buildWitness('RP115', policy);
  assert.equal(w.stored.headers['last-modified'], 'Sun, 13 Dec 2026 23:59:55 GMT');
  assert.equal(w.now, 1797206400);
  const pol = evaluatePolicy(policy, w);
  const ref = evaluateReference(w, policy.cache);
  assert.equal(pol.freshnessLifetime, 1);
  assert.equal(ref.freshnessLifetime, 0);
  assert.equal(pol.outcome, 'reuse');
  assert.equal(ref.outcome, 'revalidate');
});

test('RP160 / RP161 没有见证工厂，buildWitness 抛错', () => {
  const policy = validatePolicy({ schema: SCHEMA });
  assert.throws(() => buildWitness('RP160', policy), /没有见证工厂/);
  assert.throws(() => buildWitness('RP161', policy), /没有见证工厂/);
  assert.throws(() => buildWitness('RP999', policy), /没有见证工厂/);
});

test('固定语料含 51 个场景，sound 策略零分歧零未决', () => {
  assert.equal(SCENARIOS.length, 51);
  const ids = SCENARIOS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const policy = validatePolicy(FIX('sound.json'));
  const res = collectWitnesses(policy);
  assert.equal(res.checked, 51);
  assert.equal(res.divergences.length, 0);
  assert.equal(res.unknown, 0);
});

test('collectWitnesses 对 stale=always 找到更宽松分歧并标注方向', () => {
  const policy = validatePolicy(FIX('directives-stale-always.json'));
  const res = collectWitnesses(policy);
  assert.ok(res.divergences.length > 0);
  assert.ok(res.divergences.every((d) => d.policy === 'reuse' && d.reference === 'revalidate' && d.direction === 'over-permissive'));
  assert.ok(res.divergences.some((d) => d.id === 'stale-plain'));
});

test('collectWitnesses 对启发式关闭找到更保守分歧', () => {
  const policy = validatePolicy(FIX('freshness-heuristic-disabled.json'));
  const res = collectWitnesses(policy);
  assert.equal(res.divergences.length, 1);
  assert.equal(res.divergences[0].id, 'heuristic-fresh');
  assert.equal(res.divergences[0].direction, 'over-restrictive');
});

test('collectWitnesses 对 opaque 策略跳过未决场景而不记为分歧', () => {
  const policy = validatePolicy(FIX('opaque-stale.json'));
  const res = collectWitnesses(policy);
  assert.equal(res.unknown, 16);
  assert.equal(res.divergences.length, 0);
  assert.equal(res.checked, 51);
});

test('collectWitnesses 支持传入自定义场景子集', () => {
  const policy = validatePolicy(FIX('request-max-age-ignored.json'));
  const res = collectWitnesses(policy, SCENARIOS.filter((s) => s.id === 'request-max-age-fail'));
  assert.equal(res.checked, 1);
  assert.equal(res.divergences.length, 1);
  assert.equal(res.divergences[0].id, 'request-max-age-fail');
});
