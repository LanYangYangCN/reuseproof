// L2：策略求值器 —— 按被审计策略的 dial 逐项求值，记录每一步 pass / block / opaque。
// 与 reference.mjs 是两份独立实现：审计时同一场景分别问两者，分歧才是见证。
import { parseHttpDate } from './httpdate.mjs';
import {
  parseCacheControl, parseVary, normalizeFieldValue, parseDeltaPolicy,
} from './headers.mjs';
import { HEURISTIC_STATUSES, CACHEABLE_METHODS } from './scenario.mjs';

function varyFieldsMatch(stored, request, fields, caseFold) {
  const fold = (v) => (caseFold ? v.toLowerCase() : v);
  for (const field of fields) {
    const a = stored.requestHeaders[field];
    const b = request.headers[field];
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined) return false;
    if (fold(normalizeFieldValue(a)) !== fold(normalizeFieldValue(b))) return false;
  }
  return true;
}

function agePolicy(policy, stored, now) {
  const a = policy.age;
  const h = stored.headers;
  const parsedDate = parseHttpDate(h.date);
  const dateValue = parsedDate === null ? stored.responseTime : parsedDate;
  const rawApparent = stored.responseTime - dateValue;
  let apparentAge;
  if (a.apparentAge === 'ignore') apparentAge = 0;
  else if (a.apparentAge === 'raw') apparentAge = rawApparent;
  else apparentAge = Math.max(0, rawApparent);
  const responseDelay = a.responseDelay ? Math.max(0, stored.responseTime - stored.requestTime) : 0;
  const ageValue = a.ageHeader ? (parseDeltaPolicy(h.age, a.deltaSeconds) ?? 0) : 0;
  const correctedAgeValue = ageValue + responseDelay;
  const correctedInitialAge = a.apparentAge === 'raw'
    ? apparentAge + correctedAgeValue
    : Math.max(apparentAge, correctedAgeValue);
  const residentTime = a.residentTime ? Math.max(0, now - stored.responseTime) : 0;
  const currentAge = correctedInitialAge + residentTime;
  return { apparentAge, responseDelay, ageValue, correctedAgeValue, correctedInitialAge, residentTime, currentAge };
}

function expiresPolicy(policy, stored, dateValue) {
  const f = policy.freshness;
  if (stored.headers.expires === undefined) return null;
  const exp = parseHttpDate(stored.headers.expires);
  if (exp === null) {
    return { lifetime: f.invalidExpires === 'fresh' ? Number.MAX_SAFE_INTEGER : 0, source: 'expires-invalid' };
  }
  return { lifetime: Math.max(0, exp - dateValue), source: 'expires' };
}

function heuristicPolicy(policy, stored, dateValue) {
  const f = policy.freshness;
  if (f.heuristic === 'opaque') return { unknown: true, dial: 'freshness.heuristic' };
  if (f.heuristic === 'none' || (f.heuristic === 'fixed' && f.heuristicFixedSeconds === 0)) {
    return { lifetime: 0, source: 'none' };
  }
  const statusAllowed = policy.storage.heuristicStatuses === 'all' || HEURISTIC_STATUSES.has(stored.status);
  if (!statusAllowed) return { lifetime: 0, source: 'none' };
  if (f.heuristic === 'fixed') return { lifetime: f.heuristicFixedSeconds, source: 'heuristic-fixed' };
  const lm = parseHttpDate(stored.headers['last-modified']);
  if (lm === null) return { lifetime: 0, source: 'none' };
  const span = Math.max(0, dateValue - lm);
  const pct = f.heuristic === 'last-modified-50pct' ? 0.5 : 0.1;
  return { lifetime: Math.floor(span * pct), source: 'heuristic' };
}

function freshnessPolicy(policy, stored, resCC) {
  const f = policy.freshness;
  const h = stored.headers;
  const parsedDate = parseHttpDate(h.date);
  const dateValue = parsedDate === null ? stored.responseTime : parsedDate;
  if (f.precedence === 'opaque') return { unknown: true, dial: 'freshness.precedence' };

  const smax = resCC.has('s-maxage') ? parseDeltaPolicy(resCC.get('s-maxage'), policy.age.deltaSeconds) : null;
  const max = resCC.has('max-age') ? parseDeltaPolicy(resCC.get('max-age'), policy.age.deltaSeconds) : null;
  const hasSmax = smax !== null;
  const hasMax = max !== null;
  const smaxUsable = policy.cache === 'shared' ? hasSmax : (hasSmax && f.sMaxAgeForPrivate === 'use');
  const expires = () => expiresPolicy(policy, stored, dateValue) ?? heuristicPolicy(policy, stored, dateValue);
  const heuristic = () => heuristicPolicy(policy, stored, dateValue);

  if (f.precedence === 's-maxage-max-age-expires') {
    if (smaxUsable) return { lifetime: smax, source: 's-maxage' };
    if (hasMax) return { lifetime: max, source: 'max-age' };
    return expires();
  }
  if (f.precedence === 'max-age-s-maxage-expires') {
    if (hasMax) return { lifetime: max, source: 'max-age' };
    if (smaxUsable) return { lifetime: smax, source: 's-maxage' };
    return expires();
  }
  // expires-max-age：Expires 最优先，其次 max-age，再其次 s-maxage。
  if (stored.headers.expires !== undefined) return expiresPolicy(policy, stored, dateValue) ?? heuristic();
  if (hasMax) return { lifetime: max, source: 'max-age' };
  if (smaxUsable) return { lifetime: smax, source: 's-maxage' };
  return heuristic();
}

export function evaluatePolicy(policy, scenario) {
  const { stored, request, now } = scenario;
  const resCC = parseCacheControl(stored.headers['cache-control']);
  const reqCC = parseCacheControl(request.headers['cache-control']);
  const steps = [];
  let ageInfo = null;
  let lifeInfo = null;

  const base = () => ({
    currentAge: ageInfo ? ageInfo.currentAge : null,
    freshnessLifetime: lifeInfo ? lifeInfo.lifetime : null,
    freshnessSource: lifeInfo ? lifeInfo.source : null,
    fresh: ageInfo && lifeInfo ? ageInfo.currentAge < lifeInfo.lifetime : null,
    staleness: ageInfo && lifeInfo ? ageInfo.currentAge - lifeInfo.lifetime : null,
  });
  const pass = (step, detail) => steps.push({ step, action: 'pass', ...(detail ? { detail } : {}) });
  const end = (outcome, reason, extra = {}) => ({ outcome, reason, steps, ...base(), ...extra });
  const block = (step, reason, detail) => {
    steps.push({ step, action: 'block', ...(detail ? { detail } : {}) });
    return end('revalidate', reason);
  };
  const opaque = (step, dial) => {
    steps.push({ step, action: 'opaque', detail: dial });
    return end('unknown', `opaque:${dial}`, { opaqueDial: dial });
  };

  // 1. 方法
  if (policy.storage.cacheMethods === 'rfc' && !CACHEABLE_METHODS.has(request.method)) {
    return block('method', 'method');
  }
  pass('method');

  // 2. 响应 no-store
  if (policy.storage.noStore === 'obey' && resCC.has('no-store')) return block('response-no-store', 'response-no-store');
  pass('response-no-store');

  // 3. Vary
  const vary = parseVary(stored.headers.vary);
  if (policy.vary.match === 'none') {
    pass('vary', 'ignored');
  } else if (vary.star) {
    if (policy.vary.star === 'never') return block('vary', 'vary-star');
    pass('vary', 'star-match');
  } else if (vary.fields.length > 0) {
    if (policy.vary.match === 'opaque') return opaque('vary', 'vary.match');
    const fields = policy.vary.match === 'first-only' ? vary.fields.slice(0, 1) : vary.fields;
    const matched = varyFieldsMatch(stored, request, fields, policy.vary.match === 'case-fold');
    if (!matched) return block('vary', 'vary-mismatch');
    pass('vary', 'matched');
  } else {
    pass('vary');
  }

  // 4. 共享缓存的存储资格
  if (policy.cache === 'shared') {
    if (policy.storage.private === 'obey' && resCC.has('private')) return block('response-private', 'response-private');
    pass('response-private');
    const hasAuth = stored.requestHeaders.authorization !== undefined;
    const explicit = resCC.has('public') || resCC.has('s-maxage') || resCC.has('must-revalidate');
    if (policy.storage.authorization === 'obey' && hasAuth && !explicit) return block('authorization', 'authorization');
    pass('authorization');
  }

  // 5. 响应 no-cache
  if (policy.directives.noCache === 'revalidate' && resCC.has('no-cache')) {
    return block('response-no-cache', 'response-no-cache');
  }
  pass('response-no-cache');

  // 6. 当前年龄
  if (policy.age.apparentAge === 'opaque') return opaque('age', 'age.apparentAge');
  ageInfo = agePolicy(policy, stored, now);
  pass('age', `currentAge=${ageInfo.currentAge}`);

  // 7. 新鲜度寿命
  lifeInfo = freshnessPolicy(policy, stored, resCC);
  if (lifeInfo.unknown) return opaque('freshness', lifeInfo.dial);
  pass('freshness', `lifetime=${lifeInfo.lifetime} source=${lifeInfo.source}`);

  // 8. 请求指令
  if (policy.request.noCache === 'revalidate' && reqCC.has('no-cache')) {
    return block('request-no-cache', 'request-no-cache');
  }
  pass('request-no-cache');
  const reqMaxAge = parseDeltaPolicy(reqCC.get('max-age'), policy.age.deltaSeconds);
  if (policy.request.maxAge === 'obey' && reqCC.has('max-age') && reqMaxAge !== null
    && ageInfo.currentAge > reqMaxAge) {
    return block('request-max-age', 'request-max-age');
  }
  pass('request-max-age');
  const reqMinFresh = parseDeltaPolicy(reqCC.get('min-fresh'), policy.age.deltaSeconds);
  const remaining = lifeInfo.lifetime - ageInfo.currentAge;
  if (policy.request.minFresh === 'obey' && reqCC.has('min-fresh') && reqMinFresh !== null
    && remaining < reqMinFresh) {
    return block('request-min-fresh', 'request-min-fresh');
  }
  pass('request-min-fresh');

  // 9. 新鲜度判定（边界：strict = age < lifetime；inclusive = age <= lifetime）
  const fresh = policy.request.freshBoundary === 'inclusive'
    ? ageInfo.currentAge <= lifeInfo.lifetime
    : ageInfo.currentAge < lifeInfo.lifetime;
  if (fresh) {
    pass('freshness-check', 'fresh');
    return end('reuse', 'fresh');
  }
  pass('freshness-check', 'stale');

  // 10. 陈旧：禁止指令优先
  const mustBlock = policy.directives.mustRevalidate === 'obey'
    && (resCC.has('must-revalidate')
      || (policy.cache === 'shared' && (resCC.has('proxy-revalidate') || resCC.has('s-maxage'))));
  if (mustBlock) return block('must-revalidate', 'must-revalidate');
  pass('must-revalidate');

  const staleness = ageInfo.currentAge - lifeInfo.lifetime;
  const swr = resCC.has('stale-while-revalidate')
    ? parseDeltaPolicy(resCC.get('stale-while-revalidate'), policy.age.deltaSeconds)
    : null;
  if (policy.directives.staleWhileRevalidate !== 'ignore' && resCC.has('stale-while-revalidate') && swr !== null) {
    const window = policy.directives.staleWhileRevalidate === 'double' ? swr * 2 : swr;
    if (staleness <= window) {
      pass('stale-while-revalidate', `staleness=${staleness} window=${window}`);
      return end('reuse', 'stale-while-revalidate');
    }
    pass('stale-while-revalidate', `outside staleness=${staleness} window=${window}`);
  } else {
    pass('stale-while-revalidate', policy.directives.staleWhileRevalidate === 'ignore' ? 'ignored' : 'absent');
  }

  if (reqCC.has('max-stale') && policy.request.maxStale === 'honor') {
    const raw = reqCC.get('max-stale');
    if (raw === true) {
      pass('request-max-stale', 'any');
      return end('reuse', 'max-stale');
    }
    const ms = parseDeltaPolicy(raw, policy.age.deltaSeconds);
    if (ms !== null && staleness <= ms) {
      pass('request-max-stale', `staleness=${staleness} max-stale=${ms}`);
      return end('reuse', 'max-stale');
    }
    pass('request-max-stale', 'outside');
  } else {
    pass('request-max-stale', policy.request.maxStale === 'ignore' ? 'ignored' : 'absent');
  }

  if (policy.directives.stale === 'opaque') return opaque('stale', 'directives.stale');
  if (policy.directives.stale === 'always') {
    pass('stale', 'always');
    return end('reuse', 'stale-always');
  }
  return block('stale', 'stale');
}
