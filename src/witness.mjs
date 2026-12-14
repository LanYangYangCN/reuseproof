// L3：见证 —— 每条规则一个最小可复现场景 + 固定场景语料上的差分搜索。
// 见证不是手写结论：buildWitness 只给出场景与预期方向，audit.mjs 会真的跑两个求值器核对。
import { formatHttpDate } from './httpdate.mjs';
import { evaluatePolicy } from './evaluate.mjs';
import { evaluateReference } from './reference.mjs';

// 2026-12-14T00:00:00Z（Mon, 14 Dec 2026 00:00:00 GMT），所有时间戳相对它偏移。
export const T0 = 1797206400;
const date = (offset = 0) => formatHttpDate(T0 + offset);

function mk(id, parts) {
  const {
    status = 200, headers = {}, storedRequestHeaders = {}, requestHeaders = {},
    method = 'GET', requestTime = T0, responseTime = T0, now = T0, expected = null,
  } = parts;
  return {
    id,
    stored: {
      status,
      headers: { ...headers },
      requestHeaders: { ...storedRequestHeaders },
      requestTime,
      responseTime,
    },
    request: { method, headers: { ...requestHeaders } },
    now,
    ...(expected ? { expected } : {}),
  };
}

const REUSE = { policy: 'reuse', reference: 'revalidate' };
const CONSERVATIVE = { policy: 'revalidate', reference: 'reuse' };

// 每条规则的最小见证：场景 + 期望的（策略判定，参考判定）。方向由 audit 实跑核对。
export function buildWitness(code, policy) {
  switch (code) {
    case 'RP101':
      return mk('witness-RP101', { headers: { date: date(), 'cache-control': 'no-store, max-age=600' }, now: T0 + 10, expected: REUSE });
    case 'RP102':
      return mk('witness-RP102', { headers: { date: date(), 'cache-control': 'private, max-age=600' }, now: T0 + 10, expected: REUSE });
    case 'RP103':
      return mk('witness-RP103', {
        headers: { date: date(), 'cache-control': 'max-age=600' },
        storedRequestHeaders: { authorization: 'Bearer s3cret' },
        now: T0 + 10, expected: REUSE,
      });
    case 'RP104':
      return mk('witness-RP104', { status: 302, headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 50, expected: REUSE });
    case 'RP105':
      return mk('witness-RP105', { method: 'POST', headers: { date: date(), 'cache-control': 'max-age=600' }, now: T0 + 10, expected: REUSE });
    case 'RP110':
      return mk('witness-RP110', { headers: { date: date(), 'cache-control': 'max-age=0', expires: date(600) }, now: T0 + 10, expected: REUSE });
    case 'RP111':
      return mk('witness-RP111', { headers: { date: date(), 'cache-control': 's-maxage=0, max-age=600' }, now: T0 + 10, expected: REUSE });
    case 'RP112':
      return mk('witness-RP112', { headers: { date: date(), 'cache-control': 's-maxage=600' }, now: T0 + 10, expected: REUSE });
    case 'RP113':
      return mk('witness-RP113', { headers: { date: date(), expires: '0' }, now: T0 + 10, expected: REUSE });
    case 'RP114':
      return mk('witness-RP114', { headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 200, expected: REUSE });
    case 'RP115': {
      // 固定寿命必须真的比 10% 启发式长；按策略配置的固定秒数挑选最小见证。
      const fixed = policy.freshness.heuristicFixedSeconds;
      if (fixed === 1) {
        return mk('witness-RP115', { headers: { date: date(), 'last-modified': date(-5) }, now: T0, expected: REUSE });
      }
      return mk('witness-RP115', { headers: { date: date(), 'last-modified': date(-10) }, now: T0 + 1, expected: REUSE });
    }
    case 'RP116':
      return mk('witness-RP116', { headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 50, expected: CONSERVATIVE });
    case 'RP120':
      return mk('witness-RP120', { headers: { date: date(-500), 'cache-control': 'max-age=100' }, now: T0, expected: REUSE });
    case 'RP121':
      return mk('witness-RP121', {
        headers: { date: date(), age: '0', 'cache-control': 'max-age=50' },
        requestTime: T0 - 100, responseTime: T0, now: T0, expected: REUSE,
      });
    case 'RP122':
      return mk('witness-RP122', { headers: { date: date(), 'cache-control': 'max-age=50' }, now: T0 + 100, expected: REUSE });
    case 'RP123':
      return mk('witness-RP123', { headers: { date: date(), age: '500', 'cache-control': 'max-age=100' }, now: T0, expected: REUSE });
    case 'RP124':
      return mk('witness-RP124', { headers: { date: date(100), 'cache-control': 'max-age=0' }, now: T0, expected: REUSE });
    case 'RP125':
      return mk('witness-RP125', { headers: { date: date(), age: '4294967296', 'cache-control': 'max-age=100' }, now: T0, expected: REUSE });
    case 'RP130':
      return mk('witness-RP130', { headers: { date: date(), 'cache-control': 'no-cache, max-age=600' }, now: T0 + 10, expected: REUSE });
    case 'RP131':
      return mk('witness-RP131', {
        headers: { date: date(), 'cache-control': 'max-age=0, must-revalidate, stale-while-revalidate=60' },
        now: T0 + 10, expected: REUSE,
      });
    case 'RP132':
      return mk('witness-RP132', { headers: { date: date(), 'cache-control': 'max-age=0' }, now: T0 + 10, expected: REUSE });
    case 'RP133':
      return mk('witness-RP133', { headers: { date: date(), 'cache-control': 'max-age=0, stale-while-revalidate=60' }, now: T0 + 10, expected: CONSERVATIVE });
    case 'RP134':
      return mk('witness-RP134', { headers: { date: date(), 'cache-control': 'max-age=0, stale-while-revalidate=30' }, now: T0 + 50, expected: REUSE });
    case 'RP140':
      return mk('witness-RP140', {
        headers: { date: date(), 'cache-control': 'max-age=600' },
        requestHeaders: { 'cache-control': 'no-cache' }, now: T0 + 10, expected: REUSE,
      });
    case 'RP141':
      return mk('witness-RP141', {
        headers: { date: date(), 'cache-control': 'max-age=600' },
        requestHeaders: { 'cache-control': 'max-age=50' }, now: T0 + 100, expected: REUSE,
      });
    case 'RP142':
      return mk('witness-RP142', {
        headers: { date: date(), 'cache-control': 'max-age=60' },
        requestHeaders: { 'cache-control': 'min-fresh=30' }, now: T0 + 50, expected: REUSE,
      });
    case 'RP143':
      return mk('witness-RP143', { headers: { date: date(), 'cache-control': 'max-age=60' }, now: T0 + 60, expected: REUSE });
    case 'RP144':
      return mk('witness-RP144', {
        headers: { date: date(), 'cache-control': 'max-age=10' },
        requestHeaders: { 'cache-control': 'max-stale=60' }, now: T0 + 30, expected: CONSERVATIVE,
      });
    case 'RP150':
      return mk('witness-RP150', {
        headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding' },
        storedRequestHeaders: { 'accept-encoding': 'gzip' },
        requestHeaders: { 'accept-encoding': 'br' }, now: T0 + 10, expected: REUSE,
      });
    case 'RP151':
      return mk('witness-RP151', { headers: { date: date(), 'cache-control': 'max-age=600', vary: '*' }, now: T0 + 10, expected: REUSE });
    case 'RP152':
      return mk('witness-RP152', {
        headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding, Accept-Language' },
        storedRequestHeaders: { 'accept-encoding': 'gzip', 'accept-language': 'zh-CN' },
        requestHeaders: { 'accept-encoding': 'gzip', 'accept-language': 'en-US' }, now: T0 + 10, expected: REUSE,
      });
    case 'RP153':
      return mk('witness-RP153', {
        headers: { date: date(), 'cache-control': 'max-age=600', vary: 'X-Tenant' },
        storedRequestHeaders: { 'x-tenant': 'Acme' },
        requestHeaders: { 'x-tenant': 'acme' }, now: T0 + 10, expected: REUSE,
      });
    default:
      throw new Error(`规则 ${code} 没有见证工厂（RP160 / RP161 由 audit.mjs 直接合成）`);
  }
}

// 固定场景语料：见证搜索的有限探针集合。sound 策略必须在每一条上都与参考一致。
export const SCENARIOS = [
  mk('fresh-max-age', { headers: { date: date(), 'cache-control': 'max-age=60' }, now: T0 + 30 }),
  mk('fresh-boundary', { headers: { date: date(), 'cache-control': 'max-age=60' }, now: T0 + 60 }),
  mk('stale-plain', { headers: { date: date(), 'cache-control': 'max-age=60' }, now: T0 + 90 }),
  mk('request-no-cache', { headers: { date: date(), 'cache-control': 'max-age=600' }, requestHeaders: { 'cache-control': 'no-cache' }, now: T0 + 10 }),
  mk('request-no-cache-stale', { headers: { date: date(), 'cache-control': 'max-age=0' }, requestHeaders: { 'cache-control': 'no-cache' }, now: T0 + 10 }),
  mk('request-max-age-fail', { headers: { date: date(), 'cache-control': 'max-age=600' }, requestHeaders: { 'cache-control': 'max-age=50' }, now: T0 + 100 }),
  mk('request-max-age-ok', { headers: { date: date(), 'cache-control': 'max-age=600' }, requestHeaders: { 'cache-control': 'max-age=150' }, now: T0 + 100 }),
  mk('request-max-age-zero', { headers: { date: date(), 'cache-control': 'max-age=600' }, requestHeaders: { 'cache-control': 'max-age=0' }, now: T0 }),
  mk('request-min-fresh-fail', { headers: { date: date(), 'cache-control': 'max-age=60' }, requestHeaders: { 'cache-control': 'min-fresh=30' }, now: T0 + 50 }),
  mk('request-min-fresh-ok', { headers: { date: date(), 'cache-control': 'max-age=60' }, requestHeaders: { 'cache-control': 'min-fresh=30' }, now: T0 + 20 }),
  mk('request-max-stale', { headers: { date: date(), 'cache-control': 'max-age=10' }, requestHeaders: { 'cache-control': 'max-stale=60' }, now: T0 + 30 }),
  mk('request-max-stale-too-old', { headers: { date: date(), 'cache-control': 'max-age=10' }, requestHeaders: { 'cache-control': 'max-stale=60' }, now: T0 + 100 }),
  mk('request-max-stale-bare', { headers: { date: date(), 'cache-control': 'max-age=0' }, requestHeaders: { 'cache-control': 'max-stale' }, now: T0 + 99999 }),
  mk('must-revalidate-blocks-max-stale', { headers: { date: date(), 'cache-control': 'max-age=0, must-revalidate' }, requestHeaders: { 'cache-control': 'max-stale' }, now: T0 + 10 }),
  mk('must-revalidate-blocks-swr', { headers: { date: date(), 'cache-control': 'max-age=0, must-revalidate, stale-while-revalidate=60' }, now: T0 + 10 }),
  mk('swr-within', { headers: { date: date(), 'cache-control': 'max-age=0, stale-while-revalidate=60' }, now: T0 + 10 }),
  mk('swr-outside', { headers: { date: date(), 'cache-control': 'max-age=0, stale-while-revalidate=30' }, now: T0 + 50 }),
  mk('swr-boundary', { headers: { date: date(), 'cache-control': 'max-age=0, stale-while-revalidate=30' }, now: T0 + 30 }),
  mk('s-maxage-shared-stale', { headers: { date: date(), 'cache-control': 's-maxage=0, max-age=600' }, now: T0 + 10 }),
  mk('s-maxage-shared-fresh', { headers: { date: date(), 'cache-control': 's-maxage=600, max-age=0' }, now: T0 + 10 }),
  mk('expires-fresh', { headers: { date: date(), expires: date(600) }, now: T0 + 10 }),
  mk('expires-vs-max-age', { headers: { date: date(), 'cache-control': 'max-age=0', expires: date(600) }, now: T0 + 10 }),
  mk('expires-invalid', { headers: { date: date(), expires: '0' }, now: T0 + 10 }),
  mk('expires-past', { headers: { date: date(), expires: date(-100) }, now: T0 }),
  mk('expires-relative-date', { headers: { date: date(-1000), expires: date(500) }, now: T0 + 100 }),
  mk('heuristic-fresh', { headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 50 }),
  mk('heuristic-stale', { headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 200 }),
  mk('heuristic-non-status', { status: 302, headers: { date: date(), 'last-modified': date(-1000) }, now: T0 + 50 }),
  mk('heuristic-no-last-modified', { headers: { date: date() }, now: T0 + 10 }),
  mk('no-store', { headers: { date: date(), 'cache-control': 'no-store, max-age=600' }, now: T0 + 10 }),
  mk('private-directive', { headers: { date: date(), 'cache-control': 'private, max-age=600' }, now: T0 + 10 }),
  mk('authorization', { headers: { date: date(), 'cache-control': 'max-age=600' }, storedRequestHeaders: { authorization: 'Bearer s3cret' }, now: T0 + 10 }),
  mk('authorization-public', { headers: { date: date(), 'cache-control': 'public, max-age=600' }, storedRequestHeaders: { authorization: 'Bearer s3cret' }, now: T0 + 10 }),
  mk('authorization-smaxage', { headers: { date: date(), 'cache-control': 's-maxage=600' }, storedRequestHeaders: { authorization: 'Bearer s3cret' }, now: T0 + 10 }),
  mk('vary-match', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding' }, storedRequestHeaders: { 'accept-encoding': 'gzip' }, requestHeaders: { 'accept-encoding': 'gzip' }, now: T0 + 10 }),
  mk('vary-mismatch', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding' }, storedRequestHeaders: { 'accept-encoding': 'gzip' }, requestHeaders: { 'accept-encoding': 'br' }, now: T0 + 10 }),
  mk('vary-multi-mismatch', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding, Accept-Language' }, storedRequestHeaders: { 'accept-encoding': 'gzip', 'accept-language': 'zh-CN' }, requestHeaders: { 'accept-encoding': 'gzip', 'accept-language': 'en-US' }, now: T0 + 10 }),
  mk('vary-absent-both', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'Accept-Encoding' }, now: T0 + 10 }),
  mk('vary-whitespace', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'X-Tag' }, storedRequestHeaders: { 'x-tag': '  a   b ' }, requestHeaders: { 'x-tag': 'a b' }, now: T0 + 10 }),
  mk('vary-case', { headers: { date: date(), 'cache-control': 'max-age=600', vary: 'X-Tenant' }, storedRequestHeaders: { 'x-tenant': 'Acme' }, requestHeaders: { 'x-tenant': 'acme' }, now: T0 + 10 }),
  mk('vary-star', { headers: { date: date(), 'cache-control': 'max-age=600', vary: '*' }, now: T0 + 10 }),
  mk('apparent-age', { headers: { date: date(-500), 'cache-control': 'max-age=100' }, now: T0 }),
  mk('response-delay', { headers: { date: date(), age: '0', 'cache-control': 'max-age=50' }, requestTime: T0 - 100, responseTime: T0, now: T0 }),
  mk('resident-time', { headers: { date: date(), 'cache-control': 'max-age=50' }, now: T0 + 100 }),
  mk('age-header', { headers: { date: date(), age: '500', 'cache-control': 'max-age=100' }, now: T0 }),
  mk('negative-skew', { headers: { date: date(100), 'cache-control': 'max-age=0' }, now: T0 }),
  mk('age-overflow', { headers: { date: date(), age: '4294967296', 'cache-control': 'max-age=100' }, now: T0 }),
  mk('method-post', { method: 'POST', headers: { date: date(), 'cache-control': 'max-age=600' }, now: T0 + 10 }),
  mk('method-head', { method: 'HEAD', headers: { date: date(), 'cache-control': 'max-age=600' }, now: T0 + 10 }),
  mk('response-no-cache', { headers: { date: date(), 'cache-control': 'no-cache, max-age=600' }, now: T0 + 10 }),
  mk('proxy-revalidate-shared', { headers: { date: date(), 'cache-control': 'max-age=0, proxy-revalidate, stale-while-revalidate=60' }, now: T0 + 10 }),
];

// 差分搜索：同一场景分别问策略求值器与参考求值器；只返回两者都给出确定结论且判定不同的场景。
export function collectWitnesses(policy, scenarios = SCENARIOS) {
  const divergences = [];
  let unknown = 0;
  for (const scenario of scenarios) {
    const pol = evaluatePolicy(policy, scenario);
    const ref = evaluateReference(scenario, policy.cache);
    if (pol.outcome === 'unknown') { unknown += 1; continue; }
    if (pol.outcome === ref.outcome) continue;
    divergences.push({
      id: scenario.id,
      policy: pol.outcome,
      reference: ref.outcome,
      policyReason: pol.reason,
      referenceReason: ref.reason,
      direction: pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive',
      scenario,
    });
  }
  return { divergences, unknown, checked: scenarios.length };
}
