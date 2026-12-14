import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validatePolicy, provePolicy, proofRuleCodes, SCHEMA } from '../src/index.mjs';

const FIX = (name) => JSON.parse(readFileSync(new URL(`../examples/fixtures/${name}`, import.meta.url), 'utf8'));
const P = (override = {}) => validatePolicy({ schema: SCHEMA, name: 't', ...override });
const ob = (proof, code) => proof.obligations.find((o) => o.id === code);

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

test('proofRuleCodes 返回 32 条（排除 RP160 / RP161）', () => {
  const codes = proofRuleCodes();
  assert.equal(codes.length, 32);
  assert.ok(!codes.includes('RP160'));
  assert.ok(!codes.includes('RP161'));
});

test('sound 策略 32 条义务全部 satisfied 或 na，状态 sound', () => {
  const proof = provePolicy(validatePolicy(FIX('sound.json')));
  assert.equal(proof.status, 'sound');
  assert.equal(proof.obligations.length, 32);
  for (const o of proof.obligations) {
    assert.ok(o.status === 'satisfied' || o.status === 'na', `${o.id} 应为 satisfied/na，实际 ${o.status}`);
  }
  assert.equal(ob(proof, 'RP112').status, 'na');
  assert.equal(ob(proof, 'RP102').status, 'satisfied');
});

test('每条缺陷夹具恰好使对应义务 violated', () => {
  for (const [code, file] of BUGS) {
    const proof = provePolicy(validatePolicy(FIX(file)));
    assert.equal(proof.status, 'flawed', file);
    const violated = proof.obligations.filter((o) => o.status === 'violated').map((o) => o.id);
    assert.deepEqual(violated, [code], `${file} 应只违反 ${code}`);
  }
});

test('私有缓存：共享专属义务为 na，sMaxAgeForPrivate 缺陷落在 RP112', () => {
  const sound = provePolicy(P({ cache: 'private' }));
  assert.equal(ob(sound, 'RP102').status, 'na');
  assert.equal(ob(sound, 'RP103').status, 'na');
  assert.equal(ob(sound, 'RP111').status, 'na');
  assert.equal(ob(sound, 'RP112').status, 'satisfied');
  const bug = provePolicy(P({ cache: 'private', freshness: { sMaxAgeForPrivate: 'use' } }));
  assert.equal(ob(bug, 'RP112').status, 'violated');
  assert.deepEqual(bug.obligations.filter((o) => o.status === 'violated').map((o) => o.id), ['RP112']);
});

test('heuristic=none 与 fixed 0：RP116 violated、RP115 satisfied', () => {
  for (const override of [{ freshness: { heuristic: 'none' } }, { freshness: { heuristic: 'fixed', heuristicFixedSeconds: 0 } }]) {
    const proof = provePolicy(P(override));
    assert.equal(ob(proof, 'RP116').status, 'violated');
    assert.equal(ob(proof, 'RP115').status, 'satisfied');
    assert.equal(ob(proof, 'RP104').status, 'na');
  }
});

test('stale=always：RP133 / RP144 / RP116 记为 na，缺陷只落 RP132', () => {
  const proof = provePolicy(P({ directives: { stale: 'always' } }));
  assert.equal(ob(proof, 'RP132').status, 'violated');
  assert.equal(ob(proof, 'RP133').status, 'na');
  assert.equal(ob(proof, 'RP144').status, 'na');
  assert.equal(ob(proof, 'RP116').status, 'na');
  assert.deepEqual(proof.obligations.filter((o) => o.status === 'violated').map((o) => o.id), ['RP132']);
});

test('vary.match=none：RP151 / RP152 / RP153 记为 na，缺陷只落 RP150', () => {
  const proof = provePolicy(P({ vary: { match: 'none' } }));
  assert.equal(ob(proof, 'RP150').status, 'violated');
  assert.equal(ob(proof, 'RP151').status, 'na');
  assert.equal(ob(proof, 'RP152').status, 'na');
  assert.equal(ob(proof, 'RP153').status, 'na');
});

test('opaque 优先级：相关义务 unproven，其余保持 satisfied / na，状态 unproven', () => {
  const proof = provePolicy(validatePolicy(FIX('opaque-precedence.json')));
  assert.equal(proof.status, 'unproven');
  for (const code of ['RP110', 'RP111', 'RP113', 'RP114', 'RP115', 'RP116', 'RP120', 'RP131', 'RP140']) {
    assert.equal(ob(proof, code).status, 'unproven', code);
  }
  assert.equal(ob(proof, 'RP112').status, 'na');
  assert.equal(ob(proof, 'RP101').status, 'satisfied');
  assert.equal(ob(proof, 'RP150').status, 'satisfied');
});

test('opaque 启发式只影响启发式相关义务', () => {
  const proof = provePolicy(validatePolicy(FIX('opaque-heuristic.json')));
  assert.equal(proof.status, 'unproven');
  for (const code of ['RP104', 'RP114', 'RP115', 'RP116']) assert.equal(ob(proof, code).status, 'unproven', code);
  for (const code of ['RP110', 'RP113', 'RP120', 'RP140']) assert.equal(ob(proof, code).status, 'satisfied', code);
});

test('opaque stale：RP132/133/134/144 unproven，RP131 仍可判定', () => {
  const proof = provePolicy(validatePolicy(FIX('opaque-stale.json')));
  assert.equal(proof.status, 'unproven');
  for (const code of ['RP132', 'RP133', 'RP134', 'RP144']) assert.equal(ob(proof, code).status, 'unproven', code);
  assert.equal(ob(proof, 'RP131').status, 'satisfied');
  assert.equal(ob(proof, 'RP143').status, 'satisfied');
});

test('opaque vary：RP150 unproven，RP151–153 na', () => {
  const proof = provePolicy(validatePolicy(FIX('opaque-vary.json')));
  assert.equal(proof.status, 'unproven');
  assert.equal(ob(proof, 'RP150').status, 'unproven');
  for (const code of ['RP151', 'RP152', 'RP153']) assert.equal(ob(proof, code).status, 'na', code);
});

test('被其它 opaque dial 阻断的违反义务降级为 unproven 而不是 violated', () => {
  const proof = provePolicy(validatePolicy(FIX('opaque-blocks-witness.json')));
  assert.equal(proof.status, 'unproven');
  assert.equal(ob(proof, 'RP101').status, 'unproven');
  assert.match(ob(proof, 'RP101').detail, /opaque/);
  // RP115 的 fixed 分支也走同一条 blocked() 纪律：age.apparentAge=opaque 时见证在年龄一步就被阻断
  const fixed = provePolicy(P({ age: { apparentAge: 'opaque' }, freshness: { heuristic: 'fixed' } }));
  assert.equal(fixed.status, 'unproven');
  assert.equal(ob(fixed, 'RP115').status, 'unproven');
  assert.match(ob(fixed, 'RP115').detail, /opaque/);
});

test('na 义务（私有缓存的共享限制）不触发 violated', () => {
  const proof = provePolicy(P({ cache: 'private', storage: { private: 'ignore', authorization: 'ignore' } }));
  assert.equal(proof.status, 'sound');
  assert.equal(ob(proof, 'RP102').status, 'na');
  assert.equal(ob(proof, 'RP103').status, 'na');
});
