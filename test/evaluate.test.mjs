import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePolicy, evaluatePolicy, formatHttpDate, SCHEMA } from '../src/index.mjs';

const T = 1797206400;
const d = (o = 0) => formatHttpDate(T + o);
const P = (override = {}) => validatePolicy({ schema: SCHEMA, name: 't', ...override });
function S({ status = 200, headers = {}, requestHeaders = {}, requestHeadersNew = {}, method = 'GET', requestTime = T, responseTime = T, now = T } = {}) {
  return { stored: { status, headers, requestHeaders, requestTime, responseTime }, request: { method, headers: requestHeadersNew }, now };
}

test('策略求值器记录完整步骤并返回与参考一致的数值', () => {
  const r = evaluatePolicy(P(), S({ headers: { date: d(), 'cache-control': 'max-age=60' }, now: T + 30 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.reason, 'fresh');
  assert.equal(r.currentAge, 30);
  assert.equal(r.freshnessLifetime, 60);
  assert.equal(r.freshnessSource, 'max-age');
  assert.equal(r.steps[0].step, 'method');
  assert.equal(r.steps.at(-1).step, 'freshness-check');
  assert.equal(r.steps.at(-1).action, 'pass');
});

test('策略求值器：no-store 被忽略时走到新鲜度并复用', () => {
  const p = P({ storage: { noStore: 'ignore' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'no-store, max-age=600' }, now: T + 10 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.steps.find((s) => s.step === 'response-no-store').action, 'pass');
});

test('策略求值器：raw apparentAge 让时钟偏斜产生负年龄', () => {
  const p = P({ age: { apparentAge: 'raw' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(100), 'cache-control': 'max-age=0' } }));
  assert.equal(r.currentAge, -100);
  assert.equal(r.outcome, 'reuse');
});

test('策略求值器：inclusive 边界在 age == lifetime 时仍复用', () => {
  const p = P({ request: { freshBoundary: 'inclusive' } });
  const s = S({ headers: { date: d(), 'cache-control': 'max-age=60' }, now: T + 60 });
  assert.equal(evaluatePolicy(P(), s).outcome, 'revalidate');
  const r = evaluatePolicy(p, s);
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.reason, 'fresh');
});

test('策略求值器：stale=always 跳过许可指令直接复用陈旧响应', () => {
  const p = P({ directives: { stale: 'always' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'max-age=0' }, now: T + 10 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.reason, 'stale-always');
  assert.equal(r.steps.at(-1).detail, 'always');
});

test('策略求值器：SWR double 把窗口放大成两倍', () => {
  const p = P({ directives: { staleWhileRevalidate: 'double' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'max-age=0, stale-while-revalidate=30' }, now: T + 50 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.reason, 'stale-while-revalidate');
  assert.match(r.steps.find((s) => s.step === 'stale-while-revalidate').detail, /window=60/);
});

test('策略求值器：vary.match=none 连 Vary: * 也一起忽略', () => {
  const p = P({ vary: { match: 'none' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'max-age=600', vary: '*' }, now: T + 10 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.steps.find((s) => s.step === 'vary').detail, 'ignored');
});

test('策略求值器：opaque dial 在走到时返回 unknown 并带 opaqueDial', () => {
  const vary = evaluatePolicy(P({ vary: { match: 'opaque' } }), S({ headers: { date: d(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding' }, requestHeaders: { 'accept-encoding': 'gzip' }, requestHeadersNew: { 'accept-encoding': 'br' }, now: T + 10 }));
  assert.equal(vary.outcome, 'unknown');
  assert.equal(vary.opaqueDial, 'vary.match');
  assert.equal(vary.steps.at(-1).action, 'opaque');
  const prec = evaluatePolicy(P({ freshness: { precedence: 'opaque' } }), S({ headers: { date: d(), 'cache-control': 'max-age=600' }, now: T + 10 }));
  assert.equal(prec.outcome, 'unknown');
  assert.equal(prec.opaqueDial, 'freshness.precedence');
  const stale = evaluatePolicy(P({ directives: { stale: 'opaque' } }), S({ headers: { date: d(), 'cache-control': 'max-age=0' }, now: T + 10 }));
  assert.equal(stale.opaqueDial, 'directives.stale');
});

test('策略求值器：stale opaque 之前已被 SWR 许可的复用仍然成立', () => {
  const p = P({ directives: { stale: 'opaque' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'max-age=0, stale-while-revalidate=60' }, now: T + 10 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.reason, 'stale-while-revalidate');
});

test('策略求值器：heuristic=fixed 用固定秒数；fixed 0 等价关闭', () => {
  const fixed = evaluatePolicy(P({ freshness: { heuristic: 'fixed', heuristicFixedSeconds: 3600 } }), S({ headers: { date: d(), 'last-modified': d(-100) }, now: T + 100 }));
  assert.equal(fixed.freshnessLifetime, 3600);
  assert.equal(fixed.outcome, 'reuse');
  const zero = evaluatePolicy(P({ freshness: { heuristic: 'fixed', heuristicFixedSeconds: 0 } }), S({ headers: { date: d(), 'last-modified': d(-100) }, now: T + 5 }));
  assert.equal(zero.freshnessLifetime, 0);
  assert.equal(zero.outcome, 'revalidate');
});

test('策略求值器：共享缓存忽略 Authorization 时直接复用', () => {
  const p = P({ storage: { authorization: 'ignore' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 'max-age=600' }, requestHeaders: { authorization: 'Bearer x' }, now: T + 10 }));
  assert.equal(r.outcome, 'reuse');
  assert.equal(r.steps.find((s) => s.step === 'authorization').action, 'pass');
});

test('策略求值器：私有缓存 + sMaxAgeForPrivate=use 把 s-maxage 当寿命', () => {
  const p = P({ cache: 'private', freshness: { sMaxAgeForPrivate: 'use' } });
  const r = evaluatePolicy(p, S({ headers: { date: d(), 'cache-control': 's-maxage=600' }, now: T + 10 }));
  assert.equal(r.freshnessSource, 's-maxage');
  assert.equal(r.freshnessLifetime, 600);
  assert.equal(r.outcome, 'reuse');
});
