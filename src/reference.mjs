// L2：RFC 9111 参考求值器 —— 独立实现「这个已存响应能否被复用」。
// 与 evaluate.mjs（策略求值器）是两份独立代码：它不读策略 dial，只按 RFC 9111 的规则算。
// 返回 { outcome: 'reuse' | 'revalidate', reason, currentAge, freshnessLifetime, fresh, staleness, ... }。
import { parseHttpDate } from './httpdate.mjs';
import {
  parseCacheControl, parseVary, normalizeFieldValue, parseDeltaReference,
} from './headers.mjs';
import { HEURISTIC_STATUSES, CACHEABLE_METHODS } from './scenario.mjs';

function varyMatches(stored, request, vary) {
  for (const field of vary.fields) {
    const a = stored.requestHeaders[field];
    const b = request.headers[field];
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined) return false;
    if (normalizeFieldValue(a) !== normalizeFieldValue(b)) return false;
  }
  return true;
}

// RFC 9111 §4.2.3：current_age 的四项构成。
export function computeAgeReference(stored, now) {
  const h = stored.headers;
  const parsedDate = parseHttpDate(h.date);
  const dateValue = parsedDate === null ? stored.responseTime : parsedDate;
  const apparentAge = Math.max(0, stored.responseTime - dateValue);
  const responseDelay = Math.max(0, stored.responseTime - stored.requestTime);
  const ageValue = parseDeltaReference(h.age) ?? 0;
  const correctedAgeValue = ageValue + responseDelay;
  const correctedInitialAge = Math.max(apparentAge, correctedAgeValue);
  const residentTime = Math.max(0, now - stored.responseTime);
  const currentAge = correctedInitialAge + residentTime;
  return { dateValue, apparentAge, responseDelay, ageValue, correctedAgeValue, correctedInitialAge, residentTime, currentAge };
}

// RFC 9111 §4.2.1–4.2.2：freshness_lifetime 的来源与数值。
export function computeFreshnessReference(stored, resCC, cache) {
  const h = stored.headers;
  const parsedDate = parseHttpDate(h.date);
  const dateValue = parsedDate === null ? stored.responseTime : parsedDate;
  const smax = parseDeltaReference(resCC.get('s-maxage'));
  if (cache === 'shared' && resCC.has('s-maxage') && smax !== null) return { lifetime: smax, source: 's-maxage' };
  const max = parseDeltaReference(resCC.get('max-age'));
  if (resCC.has('max-age') && max !== null) return { lifetime: max, source: 'max-age' };
  if (h.expires !== undefined) {
    const exp = parseHttpDate(h.expires);
    if (exp === null) return { lifetime: 0, source: 'expires-invalid' };
    return { lifetime: Math.max(0, exp - dateValue), source: 'expires' };
  }
  if (HEURISTIC_STATUSES.has(stored.status)) {
    const lm = parseHttpDate(h['last-modified']);
    if (lm !== null) return { lifetime: Math.max(0, Math.floor((dateValue - lm) * 0.1)), source: 'heuristic' };
  }
  return { lifetime: 0, source: 'none' };
}

export function evaluateReference(scenario, cache = 'shared') {
  const { stored, request, now } = scenario;
  const resCC = parseCacheControl(stored.headers['cache-control']);
  const reqCC = parseCacheControl(request.headers['cache-control']);
  const age = computeAgeReference(stored, now);
  const life = computeFreshnessReference(stored, resCC, cache);
  const fresh = age.currentAge < life.lifetime;
  const base = {
    currentAge: age.currentAge,
    freshnessLifetime: life.lifetime,
    freshnessSource: life.source,
    fresh,
    staleness: age.currentAge - life.lifetime,
  };
  const done = (outcome, reason) => ({ outcome, reason, ...base });

  if (!CACHEABLE_METHODS.has(request.method)) return done('revalidate', 'method');
  if (resCC.has('no-store')) return done('revalidate', 'response-no-store');

  const vary = parseVary(stored.headers.vary);
  if (vary.star) return done('revalidate', 'vary-star');
  if (!varyMatches(stored, request, vary)) return done('revalidate', 'vary-mismatch');

  if (cache === 'shared') {
    if (resCC.has('private')) return done('revalidate', 'response-private');
    if (stored.requestHeaders.authorization !== undefined
      && !(resCC.has('public') || resCC.has('s-maxage') || resCC.has('must-revalidate'))) {
      return done('revalidate', 'authorization');
    }
  }

  if (resCC.has('no-cache')) return done('revalidate', 'response-no-cache');
  if (reqCC.has('no-cache')) return done('revalidate', 'request-no-cache');

  const reqMaxAge = parseDeltaReference(reqCC.get('max-age'));
  if (reqCC.has('max-age') && reqMaxAge !== null && age.currentAge > reqMaxAge) {
    return done('revalidate', 'request-max-age');
  }
  const reqMinFresh = parseDeltaReference(reqCC.get('min-fresh'));
  const remaining = life.lifetime - age.currentAge;
  if (reqCC.has('min-fresh') && reqMinFresh !== null && remaining < reqMinFresh) {
    return done('revalidate', 'request-min-fresh');
  }

  if (fresh) return done('reuse', 'fresh');

  // 陈旧：先看禁止陈旧复用的指令，再看许可指令。
  const mustRevalidate = resCC.has('must-revalidate')
    || (cache === 'shared' && (resCC.has('proxy-revalidate') || resCC.has('s-maxage')));
  if (mustRevalidate) return done('revalidate', 'must-revalidate');

  const staleness = age.currentAge - life.lifetime;
  const swr = parseDeltaReference(resCC.get('stale-while-revalidate'));
  if (resCC.has('stale-while-revalidate') && swr !== null && staleness <= swr) {
    return done('reuse', 'stale-while-revalidate');
  }
  if (reqCC.has('max-stale')) {
    const raw = reqCC.get('max-stale');
    if (raw === true) return done('reuse', 'max-stale');
    const ms = parseDeltaReference(raw);
    if (ms !== null && staleness <= ms) return done('reuse', 'max-stale');
  }
  return done('revalidate', 'stale');
}
