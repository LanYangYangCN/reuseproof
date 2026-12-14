// 纯叶子模块：HTTP 头的规范化、Cache-Control 与 Vary 解析。零内部 import。
// 约定：头名一律小写；Cache-Control 同名指令取第一次出现；Vary 字段名小写去重保序。

export function normalizeHeaders(obj) {
  const out = {};
  if (obj === undefined || obj === null) return out;
  for (const [k, v] of Object.entries(obj)) {
    out[String(k).toLowerCase()] = String(v);
  }
  return out;
}

export function headerValue(headers, name) {
  return headers[String(name).toLowerCase()];
}

// Vary 字段值比较前的规范化：去首尾空白、内部连续空白折叠成一个空格；不改大小写。
export function normalizeFieldValue(value) {
  return String(value).trim().replace(/[ \t]+/g, ' ');
}

function splitCommas(text) {
  const parts = [];
  let cur = '';
  let inQuote = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) { cur += ch; escaped = false; continue; }
    if (ch === '\\' && inQuote) { cur += ch; escaped = true; continue; }
    if (ch === '"') { inQuote = !inQuote; cur += ch; continue; }
    if (ch === ',' && !inQuote) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

// 返回 Map<name, true | string>。非法片段忽略；同名指令只保留第一次出现。
export function parseCacheControl(value) {
  const map = new Map();
  if (value === undefined || value === null) return map;
  const text = String(value);
  if (text.trim() === '') return map;
  for (const raw of splitCommas(text)) {
    const part = raw.trim();
    if (part === '') continue;
    const eq = part.indexOf('=');
    let name;
    let val;
    if (eq === -1) {
      name = part;
      val = true;
    } else {
      name = part.slice(0, eq).trim();
      let v = part.slice(eq + 1).trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
        v = v.slice(1, -1).replace(/\\(.)/g, '$1');
      }
      val = v;
    }
    if (!TOKEN.test(name)) continue;
    const lower = name.toLowerCase();
    if (!map.has(lower)) map.set(lower, val);
  }
  return map;
}

// Vary: * → star=true；其余逗号分隔字段名小写去重保序。
export function parseVary(value) {
  const fields = [];
  let star = false;
  if (value === undefined || value === null) return { fields, star };
  for (const raw of String(value).split(',')) {
    const name = raw.trim().toLowerCase();
    if (name === '') continue;
    if (name === '*') { star = true; continue; }
    if (!fields.includes(name)) fields.push(name);
  }
  return { fields, star };
}

// delta-seconds 的 RFC 9111 §1.2.2 参考解析：缺失/非法 → null；超过 2^31 钳到 2^31。
export const DELTA_MAX = 2147483648;

export function parseDeltaReference(value) {
  if (value === undefined || value === null || value === true) return null;
  const s = String(value).trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return DELTA_MAX;
  return n > DELTA_MAX ? DELTA_MAX : n;
}

// 策略侧 delta-seconds：clamp = 参考语义；wrap32 = 32 位无符号回绕（被审计的缺陷语义）。
export function parseDeltaPolicy(value, mode) {
  if (value === undefined || value === null || value === true) return null;
  const s = String(value).trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return DELTA_MAX;
  if (mode === 'wrap32') return n >>> 0;
  return n > DELTA_MAX ? DELTA_MAX : n;
}
