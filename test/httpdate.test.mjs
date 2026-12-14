import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHttpDate, formatHttpDate } from '../src/httpdate.mjs';

test('parseHttpDate 解析 IMF-fixdate 并与 formatHttpDate 往返', () => {
  const t = 1797206400;
  assert.equal(parseHttpDate('Mon, 14 Dec 2026 00:00:00 GMT'), t);
  assert.equal(formatHttpDate(t), 'Mon, 14 Dec 2026 00:00:00 GMT');
  assert.equal(formatHttpDate(t + 3661), 'Mon, 14 Dec 2026 01:01:01 GMT');
  // 闰秒 60 允许并进位到下一分钟；61 拒绝（见下一条用例）
  assert.equal(parseHttpDate('Mon, 14 Dec 2026 00:00:60 GMT'), t + 60);
});

test('parseHttpDate 解析 RFC 850 两位年份（70 规则）', () => {
  assert.equal(parseHttpDate('Monday, 14-Dec-26 00:00:00 GMT'), 1797206400);
  assert.equal(parseHttpDate('Sunday, 06-Nov-94 08:49:37 GMT'), 784111777);
});

test('parseHttpDate 解析 asctime', () => {
  assert.equal(parseHttpDate('Sun Nov  6 08:49:37 1994'), 784111777);
  assert.equal(parseHttpDate('Mon Dec 14 00:00:00 2026'), 1797206400);
});

test('parseHttpDate 拒绝 "0"、垃圾串、非法日期与非字符串', () => {
  for (const bad of ['0', '-1', 'garbage', 'Mon, 30 Feb 2026 00:00:00 GMT', 'Mon, 14 Dec 2026 25:00:00 GMT', 'Mon, 14 Dec 2026 00:00:61 GMT', '', null, 1797206400]) {
    assert.equal(parseHttpDate(bad), null, `应拒绝 ${JSON.stringify(bad)}`);
  }
});

test('formatHttpDate 拒绝非整数与越界时间戳', () => {
  assert.throws(() => formatHttpDate(1.5), RangeError);
  assert.throws(() => formatHttpDate(1e20), RangeError);
});
