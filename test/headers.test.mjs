import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHeaders, headerValue, normalizeFieldValue, parseCacheControl, parseVary,
  parseDeltaReference, parseDeltaPolicy, DELTA_MAX,
} from '../src/headers.mjs';

test('normalizeHeaders 头名小写且保留字符串值', () => {
  assert.deepEqual(normalizeHeaders({ 'Cache-Control': 'max-age=1', Date: 'x' }), { 'cache-control': 'max-age=1', date: 'x' });
  assert.deepEqual(normalizeHeaders(undefined), {});
  assert.equal(headerValue({ 'x-a': 'v' }, 'X-A'), 'v');
});

test('normalizeFieldValue 折叠空白但保留大小写', () => {
  assert.equal(normalizeFieldValue('  a   b\t c '), 'a b c');
  assert.equal(normalizeFieldValue('Acme'), 'Acme');
});

test('parseCacheControl 解析裸指令、带值与引号值', () => {
  const cc = parseCacheControl('max-age=60, no-cache="Set-Cookie", public, stale-while-revalidate=30');
  assert.equal(cc.get('max-age'), '60');
  assert.equal(cc.get('no-cache'), 'Set-Cookie');
  assert.equal(cc.get('public'), true);
  assert.equal(cc.get('stale-while-revalidate'), '30');
});

test('parseCacheControl 同名指令取第一次出现、非法片段忽略', () => {
  const cc = parseCacheControl('max-age=10, max-age=20, bad name=1, =x, no-store');
  assert.equal(cc.get('max-age'), '10');
  assert.equal(cc.has('no-store'), true);
  assert.equal(parseCacheControl(undefined).size, 0);
  assert.equal(parseCacheControl('').size, 0);
});

test('parseCacheControl 处理引号内逗号与转义', () => {
  const cc = parseCacheControl('no-cache="a, b", x-foo="q\\"v"');
  assert.equal(cc.get('no-cache'), 'a, b');
  assert.equal(cc.get('x-foo'), 'q"v');
});

test('parseVary 小写去重、识别 * 并保留字段顺序', () => {
  assert.deepEqual(parseVary('Accept-Encoding, accept-language, Accept-Encoding'), { fields: ['accept-encoding', 'accept-language'], star: false });
  assert.deepEqual(parseVary('Accept-Encoding, *'), { fields: ['accept-encoding'], star: true });
  assert.deepEqual(parseVary(undefined), { fields: [], star: false });
});

test('parseDeltaReference 非法返回 null、超大值钳到 2^31', () => {
  assert.equal(parseDeltaReference('60'), 60);
  assert.equal(parseDeltaReference('abc'), null);
  assert.equal(parseDeltaReference('-1'), null);
  assert.equal(parseDeltaReference(true), null);
  assert.equal(parseDeltaReference(undefined), null);
  assert.equal(parseDeltaReference('4294967296'), DELTA_MAX);
  assert.equal(DELTA_MAX, 2147483648);
});

test('parseDeltaPolicy 的 wrap32 与 clamp 在 2^32 处分歧', () => {
  assert.equal(parseDeltaPolicy('4294967296', 'clamp'), 2147483648);
  assert.equal(parseDeltaPolicy('4294967296', 'wrap32'), 0);
  assert.equal(parseDeltaPolicy('4294967297', 'wrap32'), 1);
  assert.equal(parseDeltaPolicy('abc', 'wrap32'), null);
});
