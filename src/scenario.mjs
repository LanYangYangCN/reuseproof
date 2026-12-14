// L1：场景（已存响应 + 新请求 + 当前时刻）的规范化与校验。
// 场景是「缓存里存着什么、现在来了什么请求、现在几点」的三元组，供参考求值器与策略求值器共同消费。
import { PolicyError } from './errors.mjs';
import { normalizeHeaders } from './headers.mjs';

// RFC 9111 §4.2.2 的启发式可缓存状态码（RFC 9111 在旧列表上加入了 308）。
export const HEURISTIC_STATUSES = new Set([200, 203, 204, 206, 300, 301, 308, 404, 405, 410, 414, 501]);

// 本模型只把 GET / HEAD 视为可复用缓存的方法；POST 等其它方法必须回源。
export const CACHEABLE_METHODS = new Set(['GET', 'HEAD']);

const SCENARIO_KEYS = new Set(['id', 'name', 'description', 'note', 'stored', 'request', 'now']);
const STORED_KEYS = new Set(['status', 'headers', 'requestHeaders', 'requestTime', 'responseTime']);
const REQUEST_KEYS = new Set(['method', 'headers']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function checkKeys(obj, allowed, where) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) throw new PolicyError(`${where} 含未知字段：${k}`);
  }
}

function checkHeaders(raw, where) {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) throw new PolicyError(`${where} 必须是对象（头名 → 字符串值）`);
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string') throw new PolicyError(`${where}.${k} 必须是字符串`);
  }
  return normalizeHeaders(raw);
}

function checkTime(v, where, required) {
  if (v === undefined) {
    if (required) throw new PolicyError(`缺少 ${where}（整数秒）`);
    return undefined;
  }
  if (!Number.isInteger(v) || v < 0) throw new PolicyError(`${where} 必须是非负整数秒，收到 ${JSON.stringify(v)}`);
  return v;
}

export function normalizeScenario(raw) {
  if (!isPlainObject(raw)) throw new PolicyError('场景必须是 JSON 对象');
  checkKeys(raw, SCENARIO_KEYS, '场景');
  if (!isPlainObject(raw.stored)) throw new PolicyError('缺少 stored 对象（已存响应）');
  if (!isPlainObject(raw.request)) throw new PolicyError('缺少 request 对象（新请求）');
  if (raw.now === undefined) throw new PolicyError('缺少 now（当前时刻，整数秒）');
  const now = checkTime(raw.now, 'now', true);

  const s = raw.stored;
  checkKeys(s, STORED_KEYS, 'stored');
  if (!Number.isInteger(s.status) || s.status < 100 || s.status > 599) {
    throw new PolicyError(`stored.status 必须是 100–599 的整数，收到 ${JSON.stringify(s.status)}`);
  }
  const responseTime = checkTime(s.responseTime, 'stored.responseTime', true);
  const requestTime = checkTime(s.requestTime, 'stored.requestTime', false) ?? responseTime;
  if (requestTime > responseTime) throw new PolicyError('stored.requestTime 不能晚于 stored.responseTime');

  const r = raw.request;
  checkKeys(r, REQUEST_KEYS, 'request');
  const method = r.method === undefined ? 'GET' : r.method;
  if (typeof method !== 'string' || !/^[A-Za-z]+$/.test(method)) {
    throw new PolicyError(`request.method 必须是方法名，收到 ${JSON.stringify(r.method)}`);
  }

  return {
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    stored: {
      status: s.status,
      headers: checkHeaders(s.headers, 'stored.headers'),
      requestHeaders: checkHeaders(s.requestHeaders, 'stored.requestHeaders'),
      requestTime,
      responseTime,
    },
    request: {
      method: method.toUpperCase(),
      headers: checkHeaders(r.headers, 'request.headers'),
    },
    now,
  };
}
