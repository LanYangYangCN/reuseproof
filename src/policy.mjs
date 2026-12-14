// L1：策略校验 —— 策略就是审计对象：一组 dial，缺省值即 RFC 9111 标准语义。
// 未知字段、非法枚举、类型不符一律 PolicyError（不静默回落缺省值）；只有缺省字段才回落缺省值。
import { PolicyError } from './errors.mjs';

export const SCHEMA = 'reuseproof.policy.v1';

export const DEFAULTS = {
  cache: 'shared',
  storage: {
    noStore: 'obey',
    private: 'obey',
    authorization: 'obey',
    heuristicStatuses: 'rfc',
    cacheMethods: 'rfc',
  },
  freshness: {
    precedence: 's-maxage-max-age-expires',
    sMaxAgeForPrivate: 'ignore',
    invalidExpires: 'stale',
    heuristic: 'last-modified-10pct',
    heuristicFixedSeconds: 3600,
  },
  age: {
    apparentAge: 'clamp-zero',
    responseDelay: true,
    residentTime: true,
    ageHeader: true,
    deltaSeconds: 'clamp',
  },
  directives: {
    noCache: 'revalidate',
    mustRevalidate: 'obey',
    stale: 'only-when-allowed',
    staleWhileRevalidate: 'honor',
  },
  request: {
    noCache: 'revalidate',
    maxAge: 'obey',
    minFresh: 'obey',
    maxStale: 'honor',
    freshBoundary: 'strict',
  },
  vary: {
    match: 'all',
    star: 'never',
  },
};

const ENUMS = {
  cache: ['shared', 'private'],
  'storage.noStore': ['obey', 'ignore'],
  'storage.private': ['obey', 'ignore'],
  'storage.authorization': ['obey', 'ignore'],
  'storage.heuristicStatuses': ['rfc', 'all'],
  'storage.cacheMethods': ['rfc', 'all'],
  'freshness.precedence': ['s-maxage-max-age-expires', 'max-age-s-maxage-expires', 'expires-max-age', 'opaque'],
  'freshness.sMaxAgeForPrivate': ['ignore', 'use'],
  'freshness.invalidExpires': ['stale', 'fresh'],
  'freshness.heuristic': ['last-modified-10pct', 'last-modified-50pct', 'fixed', 'none', 'opaque'],
  'age.apparentAge': ['clamp-zero', 'ignore', 'raw', 'opaque'],
  'age.deltaSeconds': ['clamp', 'wrap32'],
  'directives.noCache': ['revalidate', 'ignore'],
  'directives.mustRevalidate': ['obey', 'ignore'],
  'directives.stale': ['only-when-allowed', 'always', 'opaque'],
  'directives.staleWhileRevalidate': ['honor', 'ignore', 'double'],
  'request.noCache': ['revalidate', 'ignore'],
  'request.maxAge': ['obey', 'ignore'],
  'request.minFresh': ['obey', 'ignore'],
  'request.maxStale': ['honor', 'ignore'],
  'request.freshBoundary': ['strict', 'inclusive'],
  'vary.match': ['all', 'none', 'first-only', 'case-fold', 'opaque'],
  'vary.star': ['never', 'match'],
};

const BOOLS = ['age.responseDelay', 'age.residentTime', 'age.ageHeader'];

// 允许标为 opaque 的 dial：它们的求值行为由策略自己声明为「未声明」。
const OPAQUE_ORDER = ['freshness.precedence', 'freshness.heuristic', 'directives.stale', 'vary.match', 'age.apparentAge'];

const TOP_KEYS = new Set(['schema', 'name', 'cache', 'storage', 'freshness', 'age', 'directives', 'request', 'vary']);
const SECTIONS = ['storage', 'freshness', 'age', 'directives', 'request', 'vary'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateValue(path, value) {
  if (path === 'freshness.heuristicFixedSeconds') {
    if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
      throw new PolicyError(`${path} 必须是非负整数，收到 ${JSON.stringify(value)}`);
    }
    return value;
  }
  if (BOOLS.includes(path)) {
    if (typeof value !== 'boolean') throw new PolicyError(`${path} 必须是布尔值，收到 ${JSON.stringify(value)}`);
    return value;
  }
  const allowed = ENUMS[path];
  if (!allowed) throw new PolicyError(`内部错误：未登记的 dial ${path}`);
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new PolicyError(`${path} 必须是 ${allowed.join(' | ')} 之一，收到 ${JSON.stringify(value)}`);
  }
  return value;
}

export function validatePolicy(raw) {
  if (!isPlainObject(raw)) throw new PolicyError('策略必须是 JSON 对象');
  for (const k of Object.keys(raw)) {
    if (!TOP_KEYS.has(k)) throw new PolicyError(`策略含未知字段：${k}`);
  }
  if (raw.schema !== SCHEMA) {
    throw new PolicyError(`schema 必须是 ${SCHEMA}，收到 ${JSON.stringify(raw.schema)}`);
  }
  let name = 'unnamed';
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.trim() === '') throw new PolicyError('name 必须是非空字符串');
    name = raw.name;
  }
  const policy = { schema: SCHEMA, name };
  policy.cache = validateValue('cache', raw.cache === undefined ? DEFAULTS.cache : raw.cache);

  for (const section of SECTIONS) {
    const incoming = raw[section];
    if (incoming !== undefined && !isPlainObject(incoming)) {
      throw new PolicyError(`${section} 必须是对象`);
    }
    const src = incoming ?? {};
    const known = Object.keys(DEFAULTS[section]);
    for (const k of Object.keys(src)) {
      if (!known.includes(k)) throw new PolicyError(`策略含未知字段：${section}.${k}`);
    }
    policy[section] = {};
    for (const k of known) {
      const path = `${section}.${k}`;
      const value = src[k] === undefined ? DEFAULTS[section][k] : src[k];
      policy[section][k] = validateValue(path, value);
    }
  }
  return policy;
}

// 返回策略里标为 opaque 的 dial 路径（按固定顺序，保证输出确定性）。
export function opaqueDials(policy) {
  const out = [];
  for (const path of OPAQUE_ORDER) {
    const [section, key] = path.split('.');
    if (policy[section][key] === 'opaque') out.push(path);
  }
  return out;
}
