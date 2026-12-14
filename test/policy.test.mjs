import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCHEMA, DEFAULTS, validatePolicy, opaqueDials, checkPolicy, PolicyError } from '../src/index.mjs';

const FIX = (name) => JSON.parse(readFileSync(new URL(`../examples/fixtures/${name}`, import.meta.url), 'utf8'));

test('缺省策略取 RFC 9111 标准语义', () => {
  const p = validatePolicy({ schema: SCHEMA, name: 'x' });
  assert.equal(p.cache, 'shared');
  assert.deepEqual(p.storage, DEFAULTS.storage);
  assert.deepEqual(p.freshness, DEFAULTS.freshness);
  assert.deepEqual(p.age, DEFAULTS.age);
  assert.deepEqual(p.directives, DEFAULTS.directives);
  assert.deepEqual(p.request, DEFAULTS.request);
  assert.deepEqual(p.vary, DEFAULTS.vary);
});

test('name 缺省为 unnamed，完整 sound 策略逐字段保留', () => {
  assert.equal(validatePolicy({ schema: SCHEMA }).name, 'unnamed');
  const p = validatePolicy(FIX('sound.json'));
  assert.equal(p.name, 'rfc-baseline');
  assert.equal(p.freshness.heuristicFixedSeconds, 3600);
  assert.equal(p.request.freshBoundary, 'strict');
});

test('未知顶层字段与未知分节字段一律拒绝', () => {
  assert.throws(() => validatePolicy({ schema: SCHEMA, bogus: 1 }), /未知字段：bogus/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, storage: { bogus: 'x' } }), /未知字段：storage\.bogus/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, vary: { match: 'all', extra: 'x' } }), /未知字段：vary\.extra/);
});

test('schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError', () => {
  assert.throws(() => validatePolicy({ schema: 'reuseproof.policy.v0' }), PolicyError);
  assert.throws(() => validatePolicy({ schema: SCHEMA, freshness: { precedence: 'expires-first' } }), /freshness\.precedence/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, age: { responseDelay: 'yes' } }), /age\.responseDelay/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, freshness: { heuristicFixedSeconds: -1 } }), /heuristicFixedSeconds/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, name: '   ' }), /name/);
  assert.throws(() => validatePolicy([]), /策略必须是 JSON 对象/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, storage: 'nope' }), /storage 必须是对象/);
});

test('opaqueDials 按固定顺序列出且只认允许的四个 dial', () => {
  assert.deepEqual(opaqueDials(validatePolicy({ schema: SCHEMA, vary: { match: 'opaque' }, freshness: { precedence: 'opaque' } })), ['freshness.precedence', 'vary.match']);
  assert.deepEqual(opaqueDials(validatePolicy({ schema: SCHEMA })), []);
  assert.throws(() => validatePolicy({ schema: SCHEMA, storage: { noStore: 'opaque' } }), /storage\.noStore/);
  assert.throws(() => validatePolicy({ schema: SCHEMA, age: { deltaSeconds: 'opaque' } }), /age\.deltaSeconds/);
});

test('checkPolicy 不抛异常并返回 { ok, errors }', () => {
  assert.deepEqual(checkPolicy({ schema: SCHEMA }), { ok: true, errors: [] });
  const bad = checkPolicy({ schema: 'nope' });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 1);
});
