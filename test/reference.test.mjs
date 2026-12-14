import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReference, computeAgeReference, formatHttpDate } from '../src/index.mjs';

const T = 1797206400;
const d = (o = 0) => formatHttpDate(T + o);
function S({ status = 200, headers = {}, requestHeaders = {}, requestHeadersNew = {}, method = 'GET', requestTime = T, responseTime = T, now = T } = {}) {
  return { stored: { status, headers, requestHeaders, requestTime, responseTime }, request: { method, headers: requestHeadersNew }, now };
}

test('参考：max-age 内新鲜、等于寿命即陈旧（严格小于）', () => {
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=60' }, now: T + 59 })).outcome, 'reuse');
  const edge = evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=60' }, now: T + 60 }));
  assert.equal(edge.outcome, 'revalidate');
  assert.equal(edge.reason, 'stale');
});

test('参考：s-maxage 只对共享缓存生效且优先于 max-age', () => {
  const s = S({ headers: { date: d(), 'cache-control': 's-maxage=0, max-age=600' }, now: T + 10 });
  assert.equal(evaluateReference(s, 'shared').outcome, 'revalidate');
  assert.equal(evaluateReference(s, 'shared').freshnessSource, 's-maxage');
  assert.equal(evaluateReference(s, 'private').outcome, 'reuse');
  assert.equal(evaluateReference(s, 'private').freshnessSource, 'max-age');
});

test('参考：max-age 优先于 Expires；Expires 相对 Date 计算', () => {
  const a = S({ headers: { date: d(), 'cache-control': 'max-age=0', expires: d(600) }, now: T + 10 });
  assert.equal(evaluateReference(a).outcome, 'revalidate');
  const b = S({ headers: { date: d(-1000), expires: d(500) }, now: T + 100 });
  const r = evaluateReference(b);
  assert.equal(r.freshnessLifetime, 1500);
  assert.equal(r.currentAge, 1100);
  assert.equal(r.outcome, 'reuse');
});

test('参考：无效 Expires（"0"）视为已过期', () => {
  const r = evaluateReference(S({ headers: { date: d(), expires: '0' }, now: T + 10 }));
  assert.equal(r.freshnessSource, 'expires-invalid');
  assert.equal(r.freshnessLifetime, 0);
  assert.equal(r.outcome, 'revalidate');
});

test('参考：启发式新鲜度取 Last-Modified 至今的 10%，且只用于可启发缓存状态码', () => {
  const ok = evaluateReference(S({ headers: { date: d(), 'last-modified': d(-1000) }, now: T + 50 }));
  assert.equal(ok.freshnessLifetime, 100);
  assert.equal(ok.outcome, 'reuse');
  const stale = evaluateReference(S({ headers: { date: d(), 'last-modified': d(-1000) }, now: T + 100 }));
  assert.equal(stale.outcome, 'revalidate');
  const nonHeuristic = evaluateReference(S({ status: 302, headers: { date: d(), 'last-modified': d(-1000) }, now: T + 50 }));
  assert.equal(nonHeuristic.freshnessLifetime, 0);
  assert.equal(nonHeuristic.outcome, 'revalidate');
});

test('参考：current_age 由 apparent_age / corrected_age_value / resident_time 合成', () => {
  const a = evaluateReference(S({ headers: { date: d(-500), 'cache-control': 'max-age=100' } }));
  assert.equal(a.currentAge, 500);
  assert.equal(a.outcome, 'revalidate');
  const b = evaluateReference(S({ headers: { date: d(), age: '0', 'cache-control': 'max-age=50' }, requestTime: T - 100 }));
  assert.equal(b.currentAge, 100);
  const c = evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=50' }, now: T + 100 }));
  assert.equal(c.currentAge, 100);
  const e = evaluateReference(S({ headers: { date: d(), age: '500', 'cache-control': 'max-age=100' } }));
  assert.equal(e.currentAge, 500);
});

test('参考：apparent_age 钳到 0；Age 超过 2^31 钳到 2^31', () => {
  const skewScenario = S({ headers: { date: d(100), 'cache-control': 'max-age=0' } });
  const skew = evaluateReference(skewScenario);
  assert.equal(skew.currentAge, 0);
  assert.equal(skew.outcome, 'revalidate');
  // currentAge 的 0 也可能来自 corrected_age_value 的 max 吸收；apparent_age 本身必须钳到 0
  assert.equal(computeAgeReference(skewScenario.stored, skewScenario.now).apparentAge, 0);
  const big = evaluateReference(S({ headers: { date: d(), age: '4294967296', 'cache-control': 'max-age=100' } }));
  assert.equal(big.currentAge, 2147483648);
  assert.equal(big.outcome, 'revalidate');
});

test('参考：no-store / private / Authorization 的存储资格', () => {
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'no-store, max-age=600' }, now: T + 10 })).reason, 'response-no-store');
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'private, max-age=600' }, now: T + 10 }), 'shared').reason, 'response-private');
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'private, max-age=600' }, now: T + 10 }), 'private').outcome, 'reuse');
  const auth = S({ headers: { date: d(), 'cache-control': 'max-age=600' }, requestHeaders: { authorization: 'Bearer x' }, now: T + 10 });
  assert.equal(evaluateReference(auth, 'shared').reason, 'authorization');
  assert.equal(evaluateReference(auth, 'private').outcome, 'reuse');
  for (const cc of ['public, max-age=600', 's-maxage=600', 'must-revalidate, max-age=600']) {
    assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': cc }, requestHeaders: { authorization: 'Bearer x' }, now: T + 10 }), 'shared').outcome, 'reuse', cc);
  }
});

test('参考：Vary 全字段匹配、* 永不匹配、空白规范化但大小写敏感', () => {
  const base = (vary, oldH, newH) => S({ headers: { date: d(), 'cache-control': 'max-age=600', vary }, requestHeaders: oldH, requestHeadersNew: newH, now: T + 10 });
  assert.equal(evaluateReference(base('Accept-Encoding', { 'accept-encoding': 'gzip' }, { 'accept-encoding': 'gzip' })).outcome, 'reuse');
  assert.equal(evaluateReference(base('Accept-Encoding', { 'accept-encoding': 'gzip' }, { 'accept-encoding': 'br' })).reason, 'vary-mismatch');
  assert.equal(evaluateReference(base('Accept-Encoding, Accept-Language', { 'accept-encoding': 'gzip', 'accept-language': 'zh-CN' }, { 'accept-encoding': 'gzip', 'accept-language': 'en-US' })).reason, 'vary-mismatch');
  assert.equal(evaluateReference(base('*', {}, {})).reason, 'vary-star');
  assert.equal(evaluateReference(base('X-Tag', { 'x-tag': '  a   b ' }, { 'x-tag': 'a b' })).outcome, 'reuse');
  assert.equal(evaluateReference(base('X-Tenant', { 'x-tenant': 'Acme' }, { 'x-tenant': 'acme' })).reason, 'vary-mismatch');
});

test('参考：响应 no-cache 与请求 no-cache 都强制回源', () => {
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'no-cache, max-age=600' }, now: T + 10 })).reason, 'response-no-cache');
  assert.equal(evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=600' }, requestHeadersNew: { 'cache-control': 'no-cache' }, now: T + 10 })).reason, 'request-no-cache');
});

test('参考：请求 max-age 用严格大于、min-fresh 比较剩余新鲜度', () => {
  const ma = (age, req) => evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=600' }, requestHeadersNew: { 'cache-control': `max-age=${req}` }, now: T + age }));
  assert.equal(ma(100, 50).reason, 'request-max-age');
  assert.equal(ma(50, 50).outcome, 'reuse');
  const mf = (age, req) => evaluateReference(S({ headers: { date: d(), 'cache-control': 'max-age=60' }, requestHeadersNew: { 'cache-control': `min-fresh=${req}` }, now: T + age }));
  assert.equal(mf(50, 30).reason, 'request-min-fresh');
  assert.equal(mf(30, 30).outcome, 'reuse');
});

test('参考：陈旧复用只在 max-stale / stale-while-revalidate 许可下，且被 must-revalidate 阻断', () => {
  const stale = S({ headers: { date: d(), 'cache-control': 'max-age=10' }, requestHeadersNew: { 'cache-control': 'max-stale=60' }, now: T + 30 });
  assert.equal(evaluateReference(stale).outcome, 'reuse');
  assert.equal(evaluateReference(stale).reason, 'max-stale');
  const tooOld = S({ headers: { date: d(), 'cache-control': 'max-age=10' }, requestHeadersNew: { 'cache-control': 'max-stale=60' }, now: T + 100 });
  assert.equal(evaluateReference(tooOld).outcome, 'revalidate');
  const bare = S({ headers: { date: d(), 'cache-control': 'max-age=0' }, requestHeadersNew: { 'cache-control': 'max-stale' }, now: T + 99999 });
  assert.equal(evaluateReference(bare).outcome, 'reuse');
  const mr = S({ headers: { date: d(), 'cache-control': 'max-age=0, must-revalidate' }, requestHeadersNew: { 'cache-control': 'max-stale' }, now: T + 10 });
  assert.equal(evaluateReference(mr).reason, 'must-revalidate');
  const swr = S({ headers: { date: d(), 'cache-control': 'max-age=0, stale-while-revalidate=30' }, now: T + 30 });
  assert.equal(evaluateReference(swr).outcome, 'reuse');
  assert.equal(evaluateReference({ ...swr, now: T + 31 }).outcome, 'revalidate');
  const swrMr = S({ headers: { date: d(), 'cache-control': 'max-age=0, must-revalidate, stale-while-revalidate=60' }, now: T + 10 });
  assert.equal(evaluateReference(swrMr).reason, 'must-revalidate');
});

test('参考：共享缓存下 s-maxage / proxy-revalidate 也阻断陈旧复用；私有缓存不阻断', () => {
  const smax = S({ headers: { date: d(), 'cache-control': 's-maxage=0, max-age=600, stale-while-revalidate=60' }, now: T + 10 });
  assert.equal(evaluateReference(smax, 'shared').reason, 'must-revalidate');
  const proxy = S({ headers: { date: d(), 'cache-control': 'max-age=0, proxy-revalidate, stale-while-revalidate=60' }, now: T + 10 });
  assert.equal(evaluateReference(proxy, 'shared').reason, 'must-revalidate');
  assert.equal(evaluateReference(proxy, 'private').outcome, 'reuse');
});

test('参考：非 GET / HEAD 方法一律回源', () => {
  const post = S({ method: 'POST', headers: { date: d(), 'cache-control': 'max-age=600' }, now: T + 10 });
  assert.equal(evaluateReference(post).reason, 'method');
  assert.equal(evaluateReference({ ...post, request: { method: 'HEAD', headers: {} } }).outcome, 'reuse');
});
