// 纯叶子模块：HTTP-date 解析/格式化（IMF-fixdate、RFC 850、asctime）。零内部 import。
// 只接受 RFC 9110 §5.6.7 的三种日期格式；"0"、垃圾串、不存在的日期一律返回 null。

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const DAY_MS = 86400 * 1000;

function build(year, month, day, hour, minute, second) {
  if (month === undefined || month < 0 || month > 11) return null;
  if (day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 60) return null; // 允许闰秒 60
  const ms = Date.UTC(year, month, day, hour, minute, Math.min(second, 59));
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  return Math.floor(ms / 1000) + (second === 60 ? 1 : 0);
}

export function parseHttpDate(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  // IMF-fixdate: Sun, 06 Nov 1994 08:49:37 GMT
  let m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/.exec(s);
  if (m) return build(Number(m[3]), MONTHS[m[2]], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
  // RFC 850: Sunday, 06-Nov-94 08:49:37 GMT
  m = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/.exec(s);
  if (m) {
    const yy = Number(m[3]);
    const year = yy >= 70 ? 1900 + yy : 2000 + yy;
    return build(year, MONTHS[m[2]], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  // asctime: Sun Nov  6 08:49:37 1994
  m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ([ \d]\d) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/.exec(s);
  if (m) return build(Number(m[6]), MONTHS[m[1]], Number(m[2].trim()), Number(m[3]), Number(m[4]), Number(m[5]));
  return null;
}

export function formatHttpDate(seconds) {
  if (!Number.isInteger(seconds)) throw new RangeError(`formatHttpDate 需要整数秒，收到 ${seconds}`);
  const ms = seconds * 1000;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new RangeError(`时间戳超出可表示范围：${seconds}`);
  return new Date(ms).toUTCString();
}

export { DAY_MS };
