// 门禁 4：变异测试。
//
// 判据不是「跑了几条变异」，而是：**每一条变异都必须被杀，而且红在预期的那条用例上**。
// 存活 → 说明那条断言是空转的；红在别的用例上 → 说明 expect 指错了（铁律 139）。
//
// 两条纪律：
//   · 基线必须先全绿，否则后面的「红」毫无意义（铁律 10）。
//   · 变异在 mkdtemp 副本里做，绝不碰工作区的 src（铁律 126）。
//
// 覆盖口径：
//   · 32 条证明义务 RP101–RP153 各有一条「把该义务的判定分支关掉」的变异 ——
//     每条规则都必须被夹具矩阵真的测到，不是只在规则表里登记过。
//   · 解析层（httpdate / headers）、策略校验（policy）、三值结论（verdict）、
//     RFC 参考求值器（reference）、策略求值器（evaluate）、见证（witness）、
//     审计编排与交叉核对（audit）、渲染（report）、CLI（cli）、版本与错误类型（version / errors）
//     各自的关键分支都有变异。
//   · 对账脚本 check-rules-sync.mjs 自身做受控实验（铁律 136）：故意改错分层表 / 版本号 /
//     规则表 / README 数字，确认 sync 真的会红。
//
// 退出码：0 全杀 / 1 有存活、指错或对账漏检 / 2 基线就不绿（跑不下去）。
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const MUTATIONS = [
  // ── httpdate：HTTP-date 三种格式与字段校验 ──────────────────────
  {
    id: 'M001',
    file: 'src/httpdate.mjs',
    find: '  if (hour > 23 || minute > 59 || second > 60) return null; // 允许闰秒 60',
    replace: '  if (hour > 23 || minute > 59 || second > 61) return null; // 允许闰秒 60',
    why: '秒上限放宽到 61（00:00:61 被钳成 00:00:59 后接受；hour 上限是等价的，日期回验已兜住）',
    expect: 'parseHttpDate 拒绝 "0"、垃圾串、非法日期与非字符串',
  },
  {
    id: 'M002',
    file: 'src/httpdate.mjs',
    find: '  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;',
    replace: '  if (false) return null;',
    why: '去掉日历回验（Feb 30 被 Date 归一成 3 月 2 日仍算合法）',
    expect: 'parseHttpDate 拒绝 "0"、垃圾串、非法日期与非字符串',
  },
  {
    id: 'M003',
    file: 'src/httpdate.mjs',
    find: '    const year = yy >= 70 ? 1900 + yy : 2000 + yy;',
    replace: '    const year = 1900 + yy;',
    why: 'RFC 850 两位年固定按 19xx 展开（26 被展开成 1926）',
    expect: 'parseHttpDate 解析 RFC 850 两位年份（70 规则）',
  },
  {
    id: 'M004',
    file: 'src/httpdate.mjs',
    find: '  let m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\\d{2}) ([A-Z][a-z]{2}) (\\d{4}) (\\d{2}):(\\d{2}):(\\d{2}) GMT$/.exec(s);',
    replace: '  let m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\\d{2}) ([A-Z][a-z]{2}) (\\d{4}) (\\d{2}):(\\d{2}):(\\d{2}) UTC$/.exec(s);',
    why: 'IMF-fixdate 只认 UTC 而不是 GMT',
    expect: 'parseHttpDate 解析 IMF-fixdate 并与 formatHttpDate 往返',
  },
  {
    id: 'M005',
    file: 'src/httpdate.mjs',
    find: '  m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ([ \\d]\\d) (\\d{2}):(\\d{2}):(\\d{2}) (\\d{4})$/.exec(s);',
    replace: '  m = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) (\\d{2}) (\\d{2}):(\\d{2}):(\\d{2}) (\\d{4})$/.exec(s);',
    why: 'asctime 个位日期前的空格不再接受（"Sun Nov  6" 解析失败）',
    expect: 'parseHttpDate 解析 asctime',
  },
  {
    id: 'M006',
    file: 'src/httpdate.mjs',
    find: "  if (typeof value !== 'string') return null;",
    replace: "  if (typeof value !== 'string') return 0;",
    why: '非字符串输入返回 0 而不是 null',
    expect: 'parseHttpDate 拒绝 "0"、垃圾串、非法日期与非字符串',
  },
  {
    id: 'M007',
    file: 'src/httpdate.mjs',
    find: '  if (!Number.isInteger(seconds)) throw new RangeError(`formatHttpDate 需要整数秒，收到 ${seconds}`);',
    replace: '  if (false) throw new RangeError(`formatHttpDate 需要整数秒，收到 ${seconds}`);',
    why: '不再拒绝非整数时间戳（1.5 被静默截断）',
    expect: 'formatHttpDate 拒绝非整数与越界时间戳',
  },
  {
    id: 'M008',
    file: 'src/httpdate.mjs',
    find: '  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new RangeError(`时间戳超出可表示范围：${seconds}`);',
    replace: '  if (!Number.isFinite(ms)) throw new RangeError(`时间戳超出可表示范围：${seconds}`);',
    why: '不再检查 8.64e15 上界（越界时间戳返回 Invalid Date）',
    expect: 'formatHttpDate 拒绝非整数与越界时间戳',
  },

  // ── headers：头规范化、Cache-Control、Vary、delta-seconds ────────
  {
    id: 'M009',
    file: 'src/headers.mjs',
    find: '    out[String(k).toLowerCase()] = String(v);',
    replace: '    out[String(k)] = String(v);',
    why: 'normalizeHeaders 不再把头名转小写',
    expect: 'normalizeHeaders 头名小写且保留字符串值',
  },
  {
    id: 'M010',
    file: 'src/headers.mjs',
    find: '  if (obj === undefined || obj === null) return out;',
    replace: '  if (obj === null) return out;',
    why: 'normalizeHeaders(undefined) 落进 Object.entries 抛 TypeError',
    expect: 'normalizeHeaders 头名小写且保留字符串值',
  },
  {
    id: 'M011',
    file: 'src/headers.mjs',
    find: '  return headers[String(name).toLowerCase()];',
    replace: '  return headers[String(name)];',
    why: 'headerValue 不再把查询名转小写',
    expect: 'normalizeHeaders 头名小写且保留字符串值',
  },
  {
    id: 'M012',
    file: 'src/headers.mjs',
    find: "  return String(value).trim().replace(/[ \\t]+/g, ' ');",
    replace: '  return String(value).trim();',
    why: 'normalizeFieldValue 不再折叠内部连续空白',
    expect: 'normalizeFieldValue 折叠空白但保留大小写',
  },
  {
    id: 'M013',
    file: 'src/headers.mjs',
    find: "  return String(value).trim().replace(/[ \\t]+/g, ' ');",
    replace: "  return String(value).trim().replace(/[ \\t]+/g, ' ').toLowerCase();",
    why: 'normalizeFieldValue 把大小写也折叠了（Vary 值应大小写敏感）',
    expect: 'normalizeFieldValue 折叠空白但保留大小写',
  },
  {
    id: 'M014',
    file: 'src/headers.mjs',
    find: "    if (ch === ',' && !inQuote) { parts.push(cur); cur = ''; continue; }",
    replace: "    if (ch === ',') { parts.push(cur); cur = ''; continue; }",
    why: 'splitCommas 在引号内也按逗号切分（no-cache="a, b" 被切碎）',
    expect: 'parseCacheControl 处理引号内逗号与转义',
  },
  {
    id: 'M015',
    file: 'src/headers.mjs',
    find: '    if (!map.has(lower)) map.set(lower, val);',
    replace: '    map.set(lower, val);',
    why: '同名 Cache-Control 指令取最后一次出现（RFC 要求取第一次）',
    expect: 'parseCacheControl 同名指令取第一次出现、非法片段忽略',
  },
  {
    id: 'M016',
    file: 'src/headers.mjs',
    find: '      if (v.startsWith(\'"\') && v.endsWith(\'"\') && v.length >= 2) {',
    replace: '      if (false) {',
    why: '带引号的指令值不再剥离引号',
    expect: 'parseCacheControl 解析裸指令、带值与引号值',
  },
  {
    id: 'M017',
    file: 'src/headers.mjs',
    find: "        v = v.slice(1, -1).replace(/\\\\(.)/g, '$1');",
    replace: '        v = v.slice(1, -1);',
    why: '引号值里的转义序列不再反转义（q\\"v 保留反斜杠）',
    expect: 'parseCacheControl 处理引号内逗号与转义',
  },
  {
    id: 'M018',
    file: 'src/headers.mjs',
    find: '    if (!fields.includes(name)) fields.push(name);',
    replace: '    fields.push(name);',
    why: 'parseVary 不去重（重复字段名保留两次）',
    expect: 'parseVary 小写去重、识别 * 并保留字段顺序',
  },
  {
    id: 'M019',
    file: 'src/headers.mjs',
    find: "    if (name === '*') { star = true; continue; }",
    replace: "    if (name === '*') { fields.push(name); continue; }",
    why: 'parseVary 把 * 当成普通字段名（star 永远为 false）',
    expect: 'parseVary 小写去重、识别 * 并保留字段顺序',
  },
  {
    id: 'M020',
    file: 'src/headers.mjs',
    find: 'export function parseDeltaReference(value) {\n  if (value === undefined || value === null || value === true) return null;\n  const s = String(value).trim();\n  if (!/^[0-9]+$/.test(s)) return null;',
    replace: 'export function parseDeltaReference(value) {\n  if (value === undefined || value === null || value === true) return null;\n  const s = String(value).trim();\n  if (!/^[0-9]+$/.test(s)) return 0;',
    why: 'parseDeltaReference 对非法输入返回 0 而不是 null',
    expect: 'parseDeltaReference 非法返回 null、超大值钳到 2^31',
  },
  {
    id: 'M021',
    file: 'src/headers.mjs',
    find: '  const n = Number(s);\n  if (!Number.isFinite(n)) return DELTA_MAX;\n  return n > DELTA_MAX ? DELTA_MAX : n;\n}',
    replace: '  const n = Number(s);\n  if (!Number.isFinite(n)) return DELTA_MAX;\n  return n;\n}',
    why: 'parseDeltaReference 不再把超大 delta-seconds 钳到 2^31',
    expect: 'parseDeltaReference 非法返回 null、超大值钳到 2^31',
  },
  {
    id: 'M022',
    file: 'src/headers.mjs',
    find: "  if (mode === 'wrap32') return n >>> 0;",
    replace: "  if (mode === 'wrap32') return n;",
    why: 'parseDeltaPolicy 的 wrap32 模式不回绕（与 clamp 无差别）',
    expect: 'parseDeltaPolicy 的 wrap32 与 clamp 在 2^32 处分歧',
  },
  {
    id: 'M023',
    file: 'src/headers.mjs',
    find: "  if (mode === 'wrap32') return n >>> 0;\n  return n > DELTA_MAX ? DELTA_MAX : n;",
    replace: "  if (mode === 'wrap32') return n >>> 0;\n  return n;",
    why: 'parseDeltaPolicy 的 clamp 模式不再钳制（4294967296 原样返回）',
    expect: 'parseDeltaPolicy 的 wrap32 与 clamp 在 2^32 处分歧',
  },

  // ── policy：策略 dial 校验 ──────────────────────────────────────
  {
    id: 'M024',
    file: 'src/policy.mjs',
    find: '    if (!TOP_KEYS.has(k)) throw new PolicyError(`策略含未知字段：${k}`);',
    replace: '    if (false) throw new PolicyError(`策略含未知字段：${k}`);',
    why: '未知顶层字段不再被拒绝（静默忽略）',
    expect: '未知顶层字段与未知分节字段一律拒绝',
  },
  {
    id: 'M025',
    file: 'src/policy.mjs',
    find: '      if (!known.includes(k)) throw new PolicyError(`策略含未知字段：${section}.${k}`);',
    replace: '      if (false) throw new PolicyError(`策略含未知字段：${section}.${k}`);',
    why: '分节里的未知字段不再被拒绝（静默忽略）',
    expect: '未知顶层字段与未知分节字段一律拒绝',
  },
  {
    id: 'M026',
    file: 'src/policy.mjs',
    find: '  if (raw.schema !== SCHEMA) {',
    replace: '  if (false) {',
    why: 'schema 版本不再校验（v0 策略也被接受）',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M027',
    file: 'src/policy.mjs',
    find: "  let name = 'unnamed';",
    replace: "  let name = 'default';",
    why: '缺省策略名变成 default 而不是 unnamed',
    expect: 'name 缺省为 unnamed，完整 sound 策略逐字段保留',
  },
  {
    id: 'M028',
    file: 'src/policy.mjs',
    find: "    if (typeof raw.name !== 'string' || raw.name.trim() === '') throw new PolicyError('name 必须是非空字符串');",
    replace: "    if (typeof raw.name !== 'string') throw new PolicyError('name 必须是非空字符串');",
    why: '全空白的 name 不再被拒绝',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M029',
    file: 'src/policy.mjs',
    find: '    if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {',
    replace: '    if (!Number.isInteger(value) || value > Number.MAX_SAFE_INTEGER) {',
    why: 'heuristicFixedSeconds 允许负数',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M030',
    file: 'src/policy.mjs',
    find: "    if (typeof value !== 'boolean') throw new PolicyError(`${path} 必须是布尔值，收到 ${JSON.stringify(value)}`);",
    replace: "    if (false) throw new PolicyError(`${path} 必须是布尔值，收到 ${JSON.stringify(value)}`);",
    why: '布尔 dial 不再校验类型（"yes" 被当成 true 用）',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M031',
    file: 'src/policy.mjs',
    find: "  if (typeof value !== 'string' || !allowed.includes(value)) {",
    replace: "  if (typeof value !== 'string') {",
    why: '枚举 dial 不再校验取值是否在允许集合里',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M032',
    file: 'src/policy.mjs',
    find: "const OPAQUE_ORDER = ['freshness.precedence', 'freshness.heuristic', 'directives.stale', 'vary.match', 'age.apparentAge'];",
    replace: "const OPAQUE_ORDER = ['vary.match', 'freshness.precedence', 'freshness.heuristic', 'directives.stale', 'age.apparentAge'];",
    why: 'opaqueDials 的固定输出顺序被打乱（vary.match 排到最前）',
    expect: 'opaqueDials 按固定顺序列出且只认允许的四个 dial',
  },
  {
    id: 'M033',
    file: 'src/policy.mjs',
    find: "    if (policy[section][key] === 'opaque') out.push(path);",
    replace: '    if (false) out.push(path);',
    why: 'opaqueDials 永远返回空数组',
    expect: 'opaqueDials 按固定顺序列出且只认允许的四个 dial',
  },
  {
    id: 'M034',
    file: 'src/policy.mjs',
    find: '    if (incoming !== undefined && !isPlainObject(incoming)) {',
    replace: '    if (false) {',
    why: '分节不是对象时不再给出「必须是对象」的明确报错（落进未知字段报错）',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },
  {
    id: 'M035',
    file: 'src/policy.mjs',
    find: "  return v !== null && typeof v === 'object' && !Array.isArray(v);",
    replace: "  return v !== null && typeof v === 'object';",
    why: '数组被当成普通对象（[] 的策略报错变成 schema 报错）',
    expect: 'schema 不符、非法枚举、类型错误都被拒绝且是 PolicyError',
  },

  // ── verdict：三值结论与退出码 ───────────────────────────────────
  {
    id: 'M036',
    file: 'src/verdict.mjs',
    find: "  if (severity === 'critical' || severity === 'error' || severity === 'warning') return VERDICTS.FLAWED;",
    replace: "  if (severity === 'critical' || severity === 'error') return VERDICTS.FLAWED;",
    why: 'warning 级发现不再判 flawed（保守缺陷被折叠成 sound）',
    expect: '警告级规则（RP116 / RP133 / RP144）仍判 flawed，方向为策略更保守',
  },
  {
    id: 'M037',
    file: 'src/verdict.mjs',
    find: '    if (effect === VERDICTS.FLAWED) return VERDICTS.FLAWED;',
    replace: '    if (effect === VERDICTS.FLAWED) return VERDICTS.UNPROVEN;',
    why: 'flawed 发现被映射成 unproven',
    expect: '每条缺陷夹具审计为 flawed，恰好一条对应规则发现，见证可复现',
  },
  {
    id: 'M038',
    file: 'src/verdict.mjs',
    find: '  if (verdict === VERDICTS.UNPROVEN) return EXIT_CODES.UNPROVEN;',
    replace: '  if (verdict === VERDICTS.UNPROVEN) return EXIT_CODES.FLAWED;',
    why: 'unproven 的退出码从 3 变成 1（弃权被当成确认缺陷）',
    expect: '四个 opaque 策略都判 unproven（退出码 3），只发 RP160',
  },
  {
    id: 'M039',
    file: 'src/verdict.mjs',
    find: "  if (statuses.includes('violated')) return 'flawed';",
    replace: "  if (statuses.includes('violated')) return 'unproven';",
    why: '结构证明的 violated 被合成为 unproven',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M040',
    file: 'src/verdict.mjs',
    find: '  if (verdict === VERDICTS.FLAWED) return EXIT_CODES.FLAWED;',
    replace: '  if (verdict === VERDICTS.FLAWED) return EXIT_CODES.SOUND;',
    why: 'flawed 的退出码从 1 变成 0',
    expect: '每条缺陷夹具审计为 flawed，恰好一条对应规则发现，见证可复现',
  },

  // ── scenario：场景规范化与常量集合 ──────────────────────────────
  {
    id: 'M041',
    file: 'src/scenario.mjs',
    find: 'export const HEURISTIC_STATUSES = new Set([200, 203, 204, 206, 300, 301, 308, 404, 405, 410, 414, 501]);',
    replace: 'export const HEURISTIC_STATUSES = new Set([203, 204, 206, 300, 301, 308, 404, 405, 410, 414, 501]);',
    why: '可启发缓存状态码里漏掉 200（普通 200 响应不再走启发式）',
    expect: '参考：启发式新鲜度取 Last-Modified 至今的 10%，且只用于可启发缓存状态码',
  },
  {
    id: 'M042',
    file: 'src/scenario.mjs',
    find: "export const CACHEABLE_METHODS = new Set(['GET', 'HEAD']);",
    replace: "export const CACHEABLE_METHODS = new Set(['GET']);",
    why: 'HEAD 不再被视为可复用缓存的方法',
    expect: '参考：非 GET / HEAD 方法一律回源',
  },
  {
    id: 'M043',
    file: 'src/scenario.mjs',
    find: '  if (!Number.isInteger(s.status) || s.status < 100 || s.status > 599) {',
    replace: '  if (!Number.isInteger(s.status)) {',
    why: '状态码不再限制在 100–599（status=99 被接受）',
    expect: 'check-request：非法场景抛出带「场景不合法」的 PolicyError',
  },

  // ── reference：RFC 9111 参考求值器 ──────────────────────────────
  {
    id: 'M044',
    file: 'src/reference.mjs',
    find: '  const apparentAge = Math.max(0, stored.responseTime - dateValue);',
    replace: '  const apparentAge = stored.responseTime - dateValue;',
    why: '参考求值器的 apparent_age 不再钳到 0（时钟偏斜产生负年龄）',
    expect: '参考：apparent_age 钳到 0；Age 超过 2^31 钳到 2^31',
  },
  {
    id: 'M045',
    file: 'src/reference.mjs',
    find: '  const correctedInitialAge = Math.max(apparentAge, correctedAgeValue);',
    replace: '  const correctedInitialAge = apparentAge;',
    why: 'corrected_initial_age 丢掉 corrected_age_value（Age 头不再生效）',
    expect: '参考：current_age 由 apparent_age / corrected_age_value / resident_time 合成',
  },
  {
    id: 'M046',
    file: 'src/reference.mjs',
    find: '  const responseDelay = Math.max(0, stored.responseTime - stored.requestTime);',
    replace: '  const responseDelay = 0;',
    why: '参考求值器不叠加 response_delay',
    expect: '参考：current_age 由 apparent_age / corrected_age_value / resident_time 合成',
  },
  {
    id: 'M047',
    file: 'src/reference.mjs',
    find: '  const residentTime = Math.max(0, now - stored.responseTime);',
    replace: '  const residentTime = 0;',
    why: '参考求值器不计入 resident_time',
    expect: '参考：current_age 由 apparent_age / corrected_age_value / resident_time 合成',
  },
  {
    id: 'M048',
    file: 'src/reference.mjs',
    find: '  const ageValue = parseDeltaReference(h.age) ?? 0;',
    replace: '  const ageValue = 0;',
    why: '参考求值器忽略响应的 Age 头',
    expect: '参考：current_age 由 apparent_age / corrected_age_value / resident_time 合成',
  },
  {
    id: 'M049',
    file: 'src/reference.mjs',
    find: "  if (cache === 'shared' && resCC.has('s-maxage') && smax !== null) return { lifetime: smax, source: 's-maxage' };",
    replace: "  if (false) return { lifetime: smax, source: 's-maxage' };",
    why: '共享缓存不再优先使用 s-maxage',
    expect: '参考：s-maxage 只对共享缓存生效且优先于 max-age',
  },
  {
    id: 'M050',
    file: 'src/reference.mjs',
    find: "  if (cache === 'shared' && resCC.has('s-maxage') && smax !== null) return { lifetime: smax, source: 's-maxage' };",
    replace: "  if (resCC.has('s-maxage') && smax !== null) return { lifetime: smax, source: 's-maxage' };",
    why: '私有缓存也拿 s-maxage 当寿命（RFC 只对共享缓存生效）',
    expect: '参考：s-maxage 只对共享缓存生效且优先于 max-age',
  },
  {
    id: 'M051',
    file: 'src/reference.mjs',
    find: "  if (resCC.has('max-age') && max !== null) return { lifetime: max, source: 'max-age' };",
    replace: "  if (false) return { lifetime: max, source: 'max-age' };",
    why: 'max-age 不再优先于 Expires',
    expect: '参考：max-age 优先于 Expires；Expires 相对 Date 计算',
  },
  {
    id: 'M052',
    file: 'src/reference.mjs',
    find: "    return { lifetime: Math.max(0, exp - dateValue), source: 'expires' };",
    replace: "    return { lifetime: Math.max(0, exp - stored.responseTime), source: 'expires' };",
    why: 'Expires 相对 responseTime 而不是 Date 计算',
    expect: '参考：max-age 优先于 Expires；Expires 相对 Date 计算',
  },
  {
    id: 'M053',
    file: 'src/reference.mjs',
    find: "    if (exp === null) return { lifetime: 0, source: 'expires-invalid' };",
    replace: "    if (exp === null) return { lifetime: 600, source: 'expires-invalid' };",
    why: '无效 Expires 被当成还有 600 秒寿命（RFC 视为已过期）',
    expect: '参考：无效 Expires（"0"）视为已过期',
  },
  {
    id: 'M054',
    file: 'src/reference.mjs',
    find: "    if (lm !== null) return { lifetime: Math.max(0, Math.floor((dateValue - lm) * 0.1)), source: 'heuristic' };",
    replace: "    if (lm !== null) return { lifetime: Math.max(0, Math.floor((dateValue - lm) * 0.5)), source: 'heuristic' };",
    why: '启发式比例从 10% 变成 50%',
    expect: '参考：启发式新鲜度取 Last-Modified 至今的 10%，且只用于可启发缓存状态码',
  },
  {
    id: 'M055',
    file: 'src/reference.mjs',
    find: '  if (HEURISTIC_STATUSES.has(stored.status)) {',
    replace: '  if (true) {',
    why: '任何状态码（如 302）都能拿到启发式寿命',
    expect: '参考：启发式新鲜度取 Last-Modified 至今的 10%，且只用于可启发缓存状态码',
  },
  {
    id: 'M056',
    file: 'src/reference.mjs',
    find: '  const fresh = age.currentAge < life.lifetime;',
    replace: '  const fresh = age.currentAge <= life.lifetime;',
    why: '新鲜边界改成 inclusive（age == lifetime 仍判新鲜）',
    expect: '参考：max-age 内新鲜、等于寿命即陈旧（严格小于）',
  },
  {
    id: 'M057',
    file: 'src/reference.mjs',
    find: "  if (!CACHEABLE_METHODS.has(request.method)) return done('revalidate', 'method');",
    replace: "  if (false) return done('revalidate', 'method');",
    why: '非 GET / HEAD 方法不再强制回源',
    expect: '参考：非 GET / HEAD 方法一律回源',
  },
  {
    id: 'M058',
    file: 'src/reference.mjs',
    find: "  if (resCC.has('no-store')) return done('revalidate', 'response-no-store');",
    replace: "  if (false) return done('revalidate', 'response-no-store');",
    why: '参考求值器忽略响应 no-store',
    expect: '参考：no-store / private / Authorization 的存储资格',
  },
  {
    id: 'M059',
    file: 'src/reference.mjs',
    find: "  if (vary.star) return done('revalidate', 'vary-star');",
    replace: "  if (false) return done('revalidate', 'vary-star');",
    why: 'Vary: * 不再强制回源（被当成匹配）',
    expect: '参考：Vary 全字段匹配、* 永不匹配、空白规范化但大小写敏感',
  },
  {
    id: 'M060',
    file: 'src/reference.mjs',
    find: "  if (!varyMatches(stored, request, vary)) return done('revalidate', 'vary-mismatch');",
    replace: "  if (false) return done('revalidate', 'vary-mismatch');",
    why: 'Vary 字段不匹配也不再回源',
    expect: '参考：Vary 全字段匹配、* 永不匹配、空白规范化但大小写敏感',
  },
  {
    id: 'M061',
    file: 'src/reference.mjs',
    find: '    if (normalizeFieldValue(a) !== normalizeFieldValue(b)) return false;',
    replace: '    if (normalizeFieldValue(a).toLowerCase() !== normalizeFieldValue(b).toLowerCase()) return false;',
    why: 'Vary 字段值比较折叠大小写（Acme 与 acme 被当成相同变体）',
    expect: '参考：Vary 全字段匹配、* 永不匹配、空白规范化但大小写敏感',
  },
  {
    id: 'M062',
    file: 'src/reference.mjs',
    find: "  if (cache === 'shared') {\n    if (resCC.has('private')) return done('revalidate', 'response-private');",
    replace: "  if (false) {\n    if (resCC.has('private')) return done('revalidate', 'response-private');",
    why: '共享缓存的 private / Authorization 存储资格检查整段失效',
    expect: '参考：no-store / private / Authorization 的存储资格',
  },
  {
    id: 'M063',
    file: 'src/reference.mjs',
    find: "      && !(resCC.has('public') || resCC.has('s-maxage') || resCC.has('must-revalidate'))) {",
    replace: "      && !(resCC.has('public') || resCC.has('must-revalidate'))) {",
    why: 'Authorization 的例外漏掉 s-maxage',
    expect: '参考：no-store / private / Authorization 的存储资格',
  },
  {
    id: 'M064',
    file: 'src/reference.mjs',
    find: "  if (resCC.has('no-cache')) return done('revalidate', 'response-no-cache');",
    replace: "  if (false) return done('revalidate', 'response-no-cache');",
    why: '响应 no-cache 不再强制回源',
    expect: '参考：响应 no-cache 与请求 no-cache 都强制回源',
  },
  {
    id: 'M065',
    file: 'src/reference.mjs',
    find: "  if (reqCC.has('no-cache')) return done('revalidate', 'request-no-cache');",
    replace: "  if (false) return done('revalidate', 'request-no-cache');",
    why: '请求 no-cache 不再强制回源',
    expect: '参考：响应 no-cache 与请求 no-cache 都强制回源',
  },
  {
    id: 'M066',
    file: 'src/reference.mjs',
    find: "  if (reqCC.has('max-age') && reqMaxAge !== null && age.currentAge > reqMaxAge) {",
    replace: "  if (reqCC.has('max-age') && reqMaxAge !== null && age.currentAge >= reqMaxAge) {",
    why: '请求 max-age 比较改成 >=（边界 age == max-age 被拒）',
    expect: '参考：请求 max-age 用严格大于、min-fresh 比较剩余新鲜度',
  },
  {
    id: 'M067',
    file: 'src/reference.mjs',
    find: "  if (reqCC.has('min-fresh') && reqMinFresh !== null && remaining < reqMinFresh) {",
    replace: "  if (reqCC.has('min-fresh') && reqMinFresh !== null && remaining <= reqMinFresh) {",
    why: 'min-fresh 比较改成 <=（剩余恰好等于 min-fresh 也被拒）',
    expect: '参考：请求 max-age 用严格大于、min-fresh 比较剩余新鲜度',
  },
  {
    id: 'M068',
    file: 'src/reference.mjs',
    find: "  if (mustRevalidate) return done('revalidate', 'must-revalidate');",
    replace: "  if (false) return done('revalidate', 'must-revalidate');",
    why: 'must-revalidate / proxy-revalidate / s-maxage 不再阻断陈旧复用',
    expect: '参考：陈旧复用只在 max-stale / stale-while-revalidate 许可下，且被 must-revalidate 阻断',
  },
  {
    id: 'M069',
    file: 'src/reference.mjs',
    find: "    || (cache === 'shared' && (resCC.has('proxy-revalidate') || resCC.has('s-maxage')));",
    replace: "    || (cache === 'shared' && resCC.has('proxy-revalidate'));",
    why: '共享缓存的 s-maxage 不再阻断陈旧复用',
    expect: '参考：共享缓存下 s-maxage / proxy-revalidate 也阻断陈旧复用；私有缓存不阻断',
  },
  {
    id: 'M070',
    file: 'src/reference.mjs',
    find: "  if (resCC.has('stale-while-revalidate') && swr !== null && staleness <= swr) {",
    replace: "  if (resCC.has('stale-while-revalidate') && swr !== null && staleness < swr) {",
    why: 'SWR 窗口边界改成严格小于（staleness == swr 被拒）',
    expect: '参考：陈旧复用只在 max-stale / stale-while-revalidate 许可下，且被 must-revalidate 阻断',
  },
  {
    id: 'M071',
    file: 'src/reference.mjs',
    find: "    if (raw === true) return done('reuse', 'max-stale');",
    replace: "    if (false) return done('reuse', 'max-stale');",
    why: '裸 max-stale（不限陈旧时长）不再允许复用',
    expect: '参考：陈旧复用只在 max-stale / stale-while-revalidate 许可下，且被 must-revalidate 阻断',
  },

  // ── evaluate：策略求值器 ────────────────────────────────────────
  {
    id: 'M072',
    file: 'src/evaluate.mjs',
    find: "  if (a.apparentAge === 'ignore') apparentAge = 0;",
    replace: "  if (a.apparentAge === 'ignore') apparentAge = rawApparent;",
    why: 'apparentAge=ignore 的缺陷语义反了（变成计入 apparent_age）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M073',
    file: 'src/evaluate.mjs',
    find: "  const correctedInitialAge = a.apparentAge === 'raw'\n    ? apparentAge + correctedAgeValue\n    : Math.max(apparentAge, correctedAgeValue);",
    replace: '  const correctedInitialAge = Math.max(apparentAge, correctedAgeValue);',
    why: 'raw apparentAge 不再把负年龄直接加进 corrected_initial_age',
    expect: '策略求值器：raw apparentAge 让时钟偏斜产生负年龄',
  },
  // 注意：clamp-zero 分支的 `Math.max(0, rawApparent)` 去掉是等价变异（后面的
  // Math.max(apparentAge, correctedAgeValue) 会把负的 apparentAge 吸收掉，currentAge 不变），
  // 所以这里变异 raw 分支本身（它直接决定 corrected_initial_age 与 currentAge）。
  {
    id: 'M074',
    file: 'src/evaluate.mjs',
    find: "  else if (a.apparentAge === 'raw') apparentAge = rawApparent;",
    replace: "  else if (a.apparentAge === 'raw') apparentAge = Math.max(0, rawApparent);",
    why: 'raw apparentAge 被钳到 0（时钟偏斜不再产生负年龄）',
    expect: '策略求值器：raw apparentAge 让时钟偏斜产生负年龄',
  },
  {
    id: 'M075',
    file: 'src/evaluate.mjs',
    find: '  const responseDelay = a.responseDelay ? Math.max(0, stored.responseTime - stored.requestTime) : 0;',
    replace: '  const responseDelay = 0;',
    why: '策略求值器永远不计 response_delay',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M076',
    file: 'src/evaluate.mjs',
    find: '  const residentTime = a.residentTime ? Math.max(0, now - stored.responseTime) : 0;',
    replace: '  const residentTime = 0;',
    why: '策略求值器永远不计 resident_time',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M077',
    file: 'src/evaluate.mjs',
    find: '  const ageValue = a.ageHeader ? (parseDeltaPolicy(h.age, a.deltaSeconds) ?? 0) : 0;',
    replace: '  const ageValue = 0;',
    why: '策略求值器永远忽略 Age 头',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M078',
    file: 'src/evaluate.mjs',
    find: "    return { lifetime: f.invalidExpires === 'fresh' ? Number.MAX_SAFE_INTEGER : 0, source: 'expires-invalid' };",
    replace: "    return { lifetime: f.invalidExpires === 'fresh' ? 0 : Number.MAX_SAFE_INTEGER, source: 'expires-invalid' };",
    why: 'invalidExpires 的两个分支对调（stale 反而永不过期）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M079',
    file: 'src/evaluate.mjs',
    find: "  if (f.heuristic === 'fixed') return { lifetime: f.heuristicFixedSeconds, source: 'heuristic-fixed' };",
    replace: "  if (f.heuristic === 'fixed') return { lifetime: f.heuristicFixedSeconds + 1, source: 'heuristic-fixed' };",
    why: '固定启发式寿命多算 1 秒',
    expect: '策略求值器：heuristic=fixed 用固定秒数；fixed 0 等价关闭',
  },
  {
    id: 'M080',
    file: 'src/evaluate.mjs',
    find: "  const statusAllowed = policy.storage.heuristicStatuses === 'all' || HEURISTIC_STATUSES.has(stored.status);",
    replace: '  const statusAllowed = true;',
    why: '任何状态码都允许启发式（heuristicStatuses=rfc 被架空）',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M081',
    file: 'src/evaluate.mjs',
    find: "  const pct = f.heuristic === 'last-modified-50pct' ? 0.5 : 0.1;",
    replace: '  const pct = 0.1;',
    why: 'last-modified-50pct 被当成 10%',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M082',
    file: 'src/evaluate.mjs',
    find: "  if (f.precedence === 's-maxage-max-age-expires') {\n    if (smaxUsable) return { lifetime: smax, source: 's-maxage' };",
    replace: "  if (f.precedence === 's-maxage-max-age-expires') {\n    if (false) return { lifetime: smax, source: 's-maxage' };",
    why: '标准优先级不再优先用 s-maxage',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M083',
    file: 'src/evaluate.mjs',
    find: "  if (f.precedence === 'max-age-s-maxage-expires') {\n    if (hasMax) return { lifetime: max, source: 'max-age' };\n    if (smaxUsable) return { lifetime: smax, source: 's-maxage' };",
    replace: "  if (f.precedence === 'max-age-s-maxage-expires') {\n    if (smaxUsable) return { lifetime: smax, source: 's-maxage' };\n    if (hasMax) return { lifetime: max, source: 'max-age' };",
    why: 'max-age-s-maxage-expires 优先级内部顺序写反（仍让 s-maxage 优先）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M084',
    file: 'src/evaluate.mjs',
    find: '  if (stored.headers.expires !== undefined) return expiresPolicy(policy, stored, dateValue) ?? heuristic();',
    replace: '  if (false) return expiresPolicy(policy, stored, dateValue) ?? heuristic();',
    why: 'expires-max-age 优先级不再先看 Expires',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M085',
    file: 'src/evaluate.mjs',
    find: "  const smaxUsable = policy.cache === 'shared' ? hasSmax : (hasSmax && f.sMaxAgeForPrivate === 'use');",
    replace: "  const smaxUsable = policy.cache === 'shared' ? hasSmax : (hasSmax && f.sMaxAgeForPrivate === 'ignore');",
    why: '私有缓存的 sMaxAgeForPrivate=use 不生效（判断写反）',
    expect: '策略求值器：私有缓存 + sMaxAgeForPrivate=use 把 s-maxage 当寿命',
  },
  {
    id: 'M086',
    file: 'src/evaluate.mjs',
    find: "  if (policy.storage.cacheMethods === 'rfc' && !CACHEABLE_METHODS.has(request.method)) {",
    replace: '  if (false) {',
    why: '非 GET / HEAD 方法不再被拦截',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M087',
    file: 'src/evaluate.mjs',
    find: "  if (policy.storage.noStore === 'obey' && resCC.has('no-store')) return block('response-no-store', 'response-no-store');",
    replace: "  if (false) return block('response-no-store', 'response-no-store');",
    why: '响应 no-store 不再被拦截',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M088',
    file: 'src/evaluate.mjs',
    find: "  if (policy.vary.match === 'none') {",
    replace: '  if (false) {',
    why: 'vary.match=none 不再忽略 Vary（仍按 Vary 拦截）',
    expect: '策略求值器：vary.match=none 连 Vary: * 也一起忽略',
  },
  {
    id: 'M089',
    file: 'src/evaluate.mjs',
    find: "    if (policy.vary.star === 'never') return block('vary', 'vary-star');",
    replace: "    if (false) return block('vary', 'vary-star');",
    why: 'Vary: * 不再被拦截（当成匹配通过）',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M090',
    file: 'src/evaluate.mjs',
    find: "    if (policy.vary.match === 'opaque') return opaque('vary', 'vary.match');",
    replace: "    if (false) return opaque('vary', 'vary.match');",
    why: 'vary.match=opaque 不再弃权（继续走字段比较）',
    expect: '策略求值器：opaque dial 在走到时返回 unknown 并带 opaqueDial',
  },
  {
    id: 'M091',
    file: 'src/evaluate.mjs',
    find: "    const fields = policy.vary.match === 'first-only' ? vary.fields.slice(0, 1) : vary.fields;",
    replace: '    const fields = vary.fields;',
    why: 'first-only 仍比较全部 Vary 字段',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M092',
    file: 'src/evaluate.mjs',
    find: "    const matched = varyFieldsMatch(stored, request, fields, policy.vary.match === 'case-fold');",
    replace: '    const matched = varyFieldsMatch(stored, request, fields, false);',
    why: 'case-fold 不再折叠大小写（仍大小写敏感）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M093',
    file: 'src/evaluate.mjs',
    find: "    if (policy.storage.private === 'obey' && resCC.has('private')) return block('response-private', 'response-private');",
    replace: "    if (false) return block('response-private', 'response-private');",
    why: '共享缓存不再拦截 private 响应',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M094',
    file: 'src/evaluate.mjs',
    find: "    if (policy.storage.authorization === 'obey' && hasAuth && !explicit) return block('authorization', 'authorization');",
    replace: "    if (false) return block('authorization', 'authorization');",
    why: '共享缓存不再拦截带 Authorization 的响应',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M095',
    file: 'src/evaluate.mjs',
    find: "    const explicit = resCC.has('public') || resCC.has('s-maxage') || resCC.has('must-revalidate');",
    replace: "    const explicit = resCC.has('public') || resCC.has('must-revalidate');",
    why: 'Authorization 的显式放行例外漏掉 s-maxage',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M096',
    file: 'src/evaluate.mjs',
    find: "  if (policy.directives.noCache === 'revalidate' && resCC.has('no-cache')) {",
    replace: '  if (false) {',
    why: '响应 no-cache 不再强制校验',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M097',
    file: 'src/evaluate.mjs',
    find: "  if (policy.request.noCache === 'revalidate' && reqCC.has('no-cache')) {",
    replace: '  if (false) {',
    why: '请求 no-cache 不再强制校验',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M098',
    file: 'src/evaluate.mjs',
    find: "  if (policy.request.maxAge === 'obey' && reqCC.has('max-age') && reqMaxAge !== null\n    && ageInfo.currentAge > reqMaxAge) {",
    replace: "  if (policy.request.maxAge === 'obey' && reqCC.has('max-age') && reqMaxAge !== null\n    && ageInfo.currentAge >= reqMaxAge) {",
    why: '请求 max-age 比较改成 >=（边界 age == max-age 被拒）',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M099',
    file: 'src/evaluate.mjs',
    find: '  const remaining = lifeInfo.lifetime - ageInfo.currentAge;',
    replace: '  const remaining = lifeInfo.lifetime;',
    why: 'min-fresh 的剩余新鲜度没减当前年龄',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M100',
    file: 'src/evaluate.mjs',
    find: "  const fresh = policy.request.freshBoundary === 'inclusive'\n    ? ageInfo.currentAge <= lifeInfo.lifetime\n    : ageInfo.currentAge < lifeInfo.lifetime;",
    replace: "  const fresh = policy.request.freshBoundary === 'inclusive'\n    ? ageInfo.currentAge <= lifeInfo.lifetime\n    : ageInfo.currentAge <= lifeInfo.lifetime;",
    why: 'strict 边界被当成 inclusive（age == lifetime 仍判新鲜）',
    expect: '策略求值器：inclusive 边界在 age == lifetime 时仍复用',
  },
  {
    id: 'M101',
    file: 'src/evaluate.mjs',
    find: "  const mustBlock = policy.directives.mustRevalidate === 'obey'",
    replace: "  const mustBlock = policy.directives.mustRevalidate === 'never'",
    why: 'must-revalidate 永远不阻断陈旧复用',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M102',
    file: 'src/evaluate.mjs',
    find: "    const window = policy.directives.staleWhileRevalidate === 'double' ? swr * 2 : swr;",
    replace: '    const window = swr;',
    why: 'SWR double 不再把窗口放大成 2 倍',
    expect: '策略求值器：SWR double 把窗口放大成两倍',
  },
  {
    id: 'M103',
    file: 'src/evaluate.mjs',
    find: '    if (staleness <= window) {',
    replace: '    if (staleness < window) {',
    why: 'SWR 窗口边界改成严格小于（staleness == window 被拒）',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M104',
    file: 'src/evaluate.mjs',
    find: "  if (policy.directives.staleWhileRevalidate !== 'ignore' && resCC.has('stale-while-revalidate') && swr !== null) {",
    replace: "  if (resCC.has('stale-while-revalidate') && swr !== null) {",
    why: 'staleWhileRevalidate=ignore 不再被忽略（仍按 SWR 复用）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M105',
    file: 'src/evaluate.mjs',
    find: "  if (reqCC.has('max-stale') && policy.request.maxStale === 'honor') {",
    replace: '  if (false) {',
    why: '请求 max-stale 永远不被兑现',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M106',
    file: 'src/evaluate.mjs',
    find: "    if (raw === true) {\n      pass('request-max-stale', 'any');\n      return end('reuse', 'max-stale');\n    }",
    replace: "    if (false) {\n      pass('request-max-stale', 'any');\n      return end('reuse', 'max-stale');\n    }",
    why: '裸 max-stale（不限陈旧时长）不再允许复用',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M107',
    file: 'src/evaluate.mjs',
    find: '    if (ms !== null && staleness <= ms) {',
    replace: '    if (ms !== null && staleness <= ms * 2) {',
    why: 'max-stale 窗口被放大成 2 倍',
    expect: 'sound 与 defaults 策略审计为 sound（退出码 0、零发现、零分歧）',
  },
  {
    id: 'M108',
    file: 'src/evaluate.mjs',
    find: "  if (policy.directives.stale === 'opaque') return opaque('stale', 'directives.stale');",
    replace: "  if (false) return opaque('stale', 'directives.stale');",
    why: 'directives.stale=opaque 不再弃权（落进陈旧拦截）',
    expect: '策略求值器：opaque dial 在走到时返回 unknown 并带 opaqueDial',
  },
  {
    id: 'M109',
    file: 'src/evaluate.mjs',
    find: "  if (policy.directives.stale === 'always') {\n    pass('stale', 'always');\n    return end('reuse', 'stale-always');\n  }",
    replace: "  if (false) {\n    pass('stale', 'always');\n    return end('reuse', 'stale-always');\n  }",
    why: 'stale=always 不再无条件复用陈旧响应',
    expect: '策略求值器：stale=always 跳过许可指令直接复用陈旧响应',
  },
  {
    id: 'M110',
    file: 'src/evaluate.mjs',
    find: "  pass('method');\n",
    replace: '',
    why: '步骤记录里少了 method 一步（steps[0] 错位）',
    expect: '策略求值器记录完整步骤并返回与参考一致的数值',
  },

  // ── proof：结构证明 —— 32 条义务逐条关掉判定分支 ──────────────────
  {
    id: 'M111',
    file: 'src/proof.mjs',
    find: "  if (policy.storage.noStore === 'ignore') {",
    replace: '  if (false) {',
    why: 'RP101：storage.noStore=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M112',
    file: 'src/proof.mjs',
    find: "    verdict('RP102', policy.storage.private === 'ignore',",
    replace: "    verdict('RP102', false,",
    why: 'RP102：共享缓存忽略 private 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M113',
    file: 'src/proof.mjs',
    find: "    verdict('RP103', policy.storage.authorization === 'ignore',",
    replace: "    verdict('RP103', false,",
    why: 'RP103：共享缓存忽略 Authorization 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M114',
    file: 'src/proof.mjs',
    find: "  else verdict('RP104', policy.storage.heuristicStatuses === 'all',",
    replace: "  else verdict('RP104', false,",
    why: 'RP104：heuristicStatuses=all 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M115',
    file: 'src/proof.mjs',
    find: "  verdict('RP105', policy.storage.cacheMethods === 'all',",
    replace: "  verdict('RP105', false,",
    why: 'RP105：cacheMethods=all 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M116',
    file: 'src/proof.mjs',
    find: "    verdict('RP110', f.precedence === 'expires-max-age',",
    replace: "    verdict('RP110', false,",
    why: 'RP110：precedence=expires-max-age 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M117',
    file: 'src/proof.mjs',
    find: "    else verdict('RP111', f.precedence === 'max-age-s-maxage-expires',",
    replace: "    else verdict('RP111', false,",
    why: 'RP111：precedence=max-age-s-maxage-expires 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M118',
    file: 'src/proof.mjs',
    find: "    verdict('RP112', f.sMaxAgeForPrivate === 'use',",
    replace: "    verdict('RP112', false,",
    why: 'RP112：私有缓存 sMaxAgeForPrivate=use 不再被证明为违反',
    expect: '私有缓存：共享专属义务为 na，sMaxAgeForPrivate 缺陷落在 RP112',
  },
  {
    id: 'M119',
    file: 'src/proof.mjs',
    find: "    verdict('RP113', f.invalidExpires === 'fresh',",
    replace: "    verdict('RP113', false,",
    why: 'RP113：invalidExpires=fresh 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M120',
    file: 'src/proof.mjs',
    find: "    verdict('RP114', f.heuristic === 'last-modified-50pct',",
    replace: "    verdict('RP114', false,",
    why: 'RP114：heuristic=last-modified-50pct 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M121',
    file: 'src/proof.mjs',
    find: "    if (f.heuristic === 'fixed' && f.heuristicFixedSeconds > 0) {",
    replace: '    if (false) {',
    why: 'RP115：heuristic=fixed 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M122',
    file: 'src/proof.mjs',
    find: "      verdict('RP116', heuristicOff,",
    replace: "      verdict('RP116', false,",
    why: 'RP116：启发式被关闭不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M123',
    file: 'src/proof.mjs',
    find: "    verdict('RP120', policy.age.apparentAge === 'ignore',",
    replace: "    verdict('RP120', false,",
    why: 'RP120：apparentAge=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M124',
    file: 'src/proof.mjs',
    find: "    verdict('RP121', policy.age.responseDelay === false,",
    replace: "    verdict('RP121', false,",
    why: 'RP121：responseDelay=false 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M125',
    file: 'src/proof.mjs',
    find: "    verdict('RP122', policy.age.residentTime === false,",
    replace: "    verdict('RP122', false,",
    why: 'RP122：residentTime=false 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M126',
    file: 'src/proof.mjs',
    find: "    verdict('RP123', policy.age.ageHeader === false,",
    replace: "    verdict('RP123', false,",
    why: 'RP123：ageHeader=false 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M127',
    file: 'src/proof.mjs',
    find: "    verdict('RP124', policy.age.apparentAge === 'raw',",
    replace: "    verdict('RP124', false,",
    why: 'RP124：apparentAge=raw 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M128',
    file: 'src/proof.mjs',
    find: "    verdict('RP125', policy.age.deltaSeconds === 'wrap32',",
    replace: "    verdict('RP125', false,",
    why: 'RP125：deltaSeconds=wrap32 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M129',
    file: 'src/proof.mjs',
    find: "  verdict('RP130', policy.directives.noCache === 'ignore',",
    replace: "  verdict('RP130', false,",
    why: 'RP130：directives.noCache=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M130',
    file: 'src/proof.mjs',
    find: "  else verdict('RP131', policy.directives.mustRevalidate === 'ignore',",
    replace: "  else verdict('RP131', false,",
    why: 'RP131：directives.mustRevalidate=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M131',
    file: 'src/proof.mjs',
    find: "    verdict('RP132', policy.directives.stale === 'always',",
    replace: "    verdict('RP132', false,",
    why: 'RP132：directives.stale=always 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M132',
    file: 'src/proof.mjs',
    find: "      verdict('RP133', policy.directives.staleWhileRevalidate === 'ignore',",
    replace: "      verdict('RP133', false,",
    why: 'RP133：staleWhileRevalidate=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M133',
    file: 'src/proof.mjs',
    find: "    verdict('RP134', policy.directives.staleWhileRevalidate === 'double',",
    replace: "    verdict('RP134', false,",
    why: 'RP134：staleWhileRevalidate=double 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M134',
    file: 'src/proof.mjs',
    find: "    verdict('RP140', policy.request.noCache === 'ignore',",
    replace: "    verdict('RP140', false,",
    why: 'RP140：request.noCache=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M135',
    file: 'src/proof.mjs',
    find: "    verdict('RP141', policy.request.maxAge === 'ignore',",
    replace: "    verdict('RP141', false,",
    why: 'RP141：request.maxAge=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M136',
    file: 'src/proof.mjs',
    find: "    verdict('RP142', policy.request.minFresh === 'ignore',",
    replace: "    verdict('RP142', false,",
    why: 'RP142：request.minFresh=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M137',
    file: 'src/proof.mjs',
    find: "    verdict('RP143', policy.request.freshBoundary === 'inclusive',",
    replace: "    verdict('RP143', false,",
    why: 'RP143：request.freshBoundary=inclusive 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M138',
    file: 'src/proof.mjs',
    find: "    else verdict('RP144', policy.request.maxStale === 'ignore',",
    replace: "    else verdict('RP144', false,",
    why: 'RP144：request.maxStale=ignore 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M139',
    file: 'src/proof.mjs',
    find: "  } else if (policy.vary.match === 'none') {",
    replace: '  } else if (false) {',
    why: 'RP150：vary.match=none 不再被证明为违反',
    expect: 'vary.match=none：RP151 / RP152 / RP153 记为 na，缺陷只落 RP150',
  },
  {
    id: 'M140',
    file: 'src/proof.mjs',
    find: "    verdict('RP151', policy.vary.star === 'match',",
    replace: "    verdict('RP151', false,",
    why: 'RP151：vary.star=match 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M141',
    file: 'src/proof.mjs',
    find: "    verdict('RP152', policy.vary.match === 'first-only',",
    replace: "    verdict('RP152', false,",
    why: 'RP152：vary.match=first-only 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  {
    id: 'M142',
    file: 'src/proof.mjs',
    find: "    verdict('RP153', policy.vary.match === 'case-fold',",
    replace: "    verdict('RP153', false,",
    why: 'RP153：vary.match=case-fold 不再被证明为违反',
    expect: '每条缺陷夹具恰好使对应义务 violated',
  },
  // ── proof：结构性分支（na / unproven / 降级 / 规则码过滤）────────
  {
    id: 'M143',
    file: 'src/proof.mjs',
    find: "      if (blocked(code)) add(code, 'unproven', `${violatedDetail}；但见证会被 opaque dial 阻断，无法确认`);",
    replace: "      if (false) add(code, 'unproven', `${violatedDetail}；但见证会被 opaque dial 阻断，无法确认`);",
    why: '被其它 opaque dial 阻断的违反义务仍记为 violated（冒充已确认缺陷）',
    expect: '被其它 opaque dial 阻断的违反义务降级为 unproven 而不是 violated',
  },
  {
    id: 'M144',
    file: 'src/proof.mjs',
    find: "  if (policy.cache !== 'shared') {\n    add('RP102', 'na',",
    replace: "  if (false) {\n    add('RP102', 'na',",
    why: '私有缓存下 RP102 不再记为 na（共享专属义务被误判）',
    expect: '私有缓存：共享专属义务为 na，sMaxAgeForPrivate 缺陷落在 RP112',
  },
  {
    id: 'M145',
    file: 'src/proof.mjs',
    find: "  else if (heuristicOff) add('RP104', 'na',",
    replace: "  else if (false) add('RP104', 'na',",
    why: '启发式关闭时 RP104 不再记为 na（误报状态码白名单缺陷）',
    expect: 'heuristic=none 与 fixed 0：RP116 violated、RP115 satisfied',
  },
  {
    id: 'M146',
    file: 'src/proof.mjs',
    find: '  if (heurOpaque || precOpaque) {',
    replace: '  if (heurOpaque) {',
    why: 'precedence=opaque 不再连带把 RP114–RP116 记为 unproven',
    expect: 'opaque 优先级：相关义务 unproven，其余保持 satisfied / na，状态 unproven',
  },
  {
    id: 'M147',
    file: 'src/proof.mjs',
    find: "  } else if (precOpaque) {\n    for (const code of ['RP120', 'RP121', 'RP122', 'RP123', 'RP124', 'RP125']) {",
    replace: "  } else if (false) {\n    for (const code of ['RP120', 'RP121', 'RP122', 'RP123', 'RP124', 'RP125']) {",
    why: 'precedence=opaque 时年龄层义务不再记为 unproven（被误判为 satisfied）',
    expect: 'opaque 优先级：相关义务 unproven，其余保持 satisfied / na，状态 unproven',
  },
  {
    id: 'M148',
    file: 'src/proof.mjs',
    find: "  if (precOpaque) add('RP131', 'unproven', postFreshnessWhy);",
    replace: "  if (false) add('RP131', 'unproven', postFreshnessWhy);",
    why: 'precedence=opaque 之后的 RP131 不再记为 unproven（不可观测却判 satisfied）',
    expect: 'opaque 优先级：相关义务 unproven，其余保持 satisfied / na，状态 unproven',
  },
  {
    id: 'M149',
    file: 'src/proof.mjs',
    find: "  if (staleOpaque) {\n    add('RP132', 'unproven',",
    replace: "  if (false) {\n    add('RP132', 'unproven',",
    why: 'directives.stale=opaque 时 RP132–RP134 不再记为 unproven',
    expect: 'opaque stale：RP132/133/134/144 unproven，RP131 仍可判定',
  },
  {
    id: 'M150',
    file: 'src/proof.mjs',
    find: "    if (policy.directives.stale === 'always') {\n      add('RP133', 'na',",
    replace: "    if (false) {\n      add('RP133', 'na',",
    why: 'stale=always 时 RP133 不再记为 na（SWR 是否被忽略不可观测）',
    expect: 'stale=always：RP133 / RP144 / RP116 记为 na，缺陷只落 RP132',
  },
  {
    id: 'M151',
    file: 'src/proof.mjs',
    find: "    if (policy.directives.stale === 'always') {\n      add('RP116', 'na',",
    replace: "    if (false) {\n      add('RP116', 'na',",
    why: 'stale=always 时 RP116 不再记为 na（被无条件陈旧复用掩盖）',
    expect: 'stale=always：RP133 / RP144 / RP116 记为 na，缺陷只落 RP132',
  },
  {
    id: 'M152',
    file: 'src/proof.mjs',
    find: "    if (staleOpaque) add('RP144', 'unproven', 'directives.stale 标为 opaque：max-stale 回退到未声明的陈旧策略');",
    replace: "    if (false) add('RP144', 'unproven', 'directives.stale 标为 opaque：max-stale 回退到未声明的陈旧策略');",
    why: 'directives.stale=opaque 时 RP144 不再记为 unproven',
    expect: 'opaque stale：RP132/133/134/144 unproven，RP131 仍可判定',
  },
  {
    id: 'M153',
    file: 'src/proof.mjs',
    find: "    else if (policy.directives.stale === 'always') add('RP144', 'na',",
    replace: "    else if (false) add('RP144', 'na',",
    why: 'stale=always 时 RP144 不再记为 na（max-stale 是否被忽略不可观测）',
    expect: 'stale=always：RP133 / RP144 / RP116 记为 na，缺陷只落 RP132',
  },
  {
    id: 'M154',
    file: 'src/proof.mjs',
    find: "  if (varyOpaque) {\n    add('RP150', 'unproven',",
    replace: "  if (false) {\n    add('RP150', 'unproven',",
    why: 'vary.match=opaque 时 RP150 不再记为 unproven（被误判为 satisfied）',
    expect: 'opaque vary：RP150 unproven，RP151–153 na',
  },
  {
    id: 'M155',
    file: 'src/proof.mjs',
    find: "  return RULES.filter((r) => r.code !== 'RP160' && r.code !== 'RP161').map((r) => r.code);",
    replace: "  return RULES.filter((r) => r.code !== 'RP160').map((r) => r.code);",
    why: 'proofRuleCodes 把 RP161 也算进证明义务（33 条）',
    expect: 'proofRuleCodes 返回 32 条（排除 RP160 / RP161）',
  },

  // ── witness：见证工厂与差分搜索 ─────────────────────────────────
  {
    id: 'M156',
    file: 'src/witness.mjs',
    find: 'export const T0 = 1797206400;',
    replace: 'export const T0 = 1797206401;',
    why: '固定基准时间 T0 偏移 1 秒（所有见证时间戳跟着错位）',
    expect: 'RP115 固定寿命为 1 秒时见证改用 5 秒跨度',
  },
  {
    id: 'M157',
    file: 'src/witness.mjs',
    find: '      if (fixed === 1) {',
    replace: '      if (fixed === 2) {',
    why: 'RP115 在固定寿命 1 秒时不再改用 5 秒跨度',
    expect: 'RP115 固定寿命为 1 秒时见证改用 5 秒跨度',
  },
  {
    id: 'M158',
    file: 'src/witness.mjs',
    find: '      throw new Error(`规则 ${code} 没有见证工厂（RP160 / RP161 由 audit.mjs 直接合成）`);',
    replace: "      return mk('witness-unknown', { headers: { date: date(), 'cache-control': 'max-age=600' }, now: T0 + 10, expected: REUSE });",
    why: 'RP160 / RP161 也有见证工厂了（不再抛错）',
    expect: 'RP160 / RP161 没有见证工厂，buildWitness 抛错',
  },
  {
    id: 'M159',
    file: 'src/witness.mjs',
    find: "const CONSERVATIVE = { policy: 'revalidate', reference: 'reuse' };",
    replace: "const CONSERVATIVE = { policy: 'reuse', reference: 'revalidate' };",
    why: '「策略更保守」的期望方向写反（保守见证期望成更宽松）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M160',
    file: 'src/witness.mjs',
    find: "      return mk('witness-RP101', { headers: { date: date(), 'cache-control': 'no-store, max-age=600' }, now: T0 + 10, expected: REUSE });",
    replace: "      return mk('witness-RP101', { headers: { date: date(), 'cache-control': 'max-age=600' }, now: T0 + 10, expected: REUSE });",
    why: 'RP101 的见证不再带 no-store（缺陷策略与参考判定一致）',
    expect: '每条规则的见证都在对应缺陷策略上复现预期分歧',
  },
  {
    id: 'M161',
    file: 'src/witness.mjs',
    find: "    if (pol.outcome === 'unknown') { unknown += 1; continue; }",
    replace: "    if (pol.outcome === 'unknown') { continue; }",
    why: 'opaque 未决场景不再计入 unknown 计数',
    expect: 'collectWitnesses 对 opaque 策略跳过未决场景而不记为分歧',
  },
  {
    id: 'M162',
    file: 'src/witness.mjs',
    find: "      direction: pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive',",
    replace: "      direction: pol.outcome === 'reuse' ? 'over-restrictive' : 'over-permissive',",
    why: '分歧方向标注对调（更宽松被标成更保守）',
    expect: 'collectWitnesses 对 stale=always 找到更宽松分歧并标注方向',
  },
  {
    id: 'M163',
    file: 'src/witness.mjs',
    find: '    if (pol.outcome === ref.outcome) continue;',
    replace: '    if (false) continue;',
    why: '判定一致的场景也被记成分歧',
    expect: '固定语料含 51 个场景，sound 策略零分歧零未决',
  },
  {
    id: 'M164',
    file: 'src/witness.mjs',
    find: "  mk('proxy-revalidate-shared', { headers: { date: date(), 'cache-control': 'max-age=0, proxy-revalidate, stale-while-revalidate=60' }, now: T0 + 10 }),\n",
    replace: '',
    why: '固定语料少了一个场景（50 个而不是 51 个）',
    expect: '固定语料含 51 个场景，sound 策略零分歧零未决',
  },
  {
    id: 'M165',
    file: 'src/witness.mjs',
    find: '  return { divergences, unknown, checked: scenarios.length };',
    replace: '  return { divergences, unknown, checked: SCENARIOS.length };',
    why: 'checked 恒等于全量语料长度（忽略传入的自定义子集）',
    expect: 'collectWitnesses 支持传入自定义场景子集',
  },

  // ── audit：审计编排、交叉核对、单场景对照 ─────────────────────────
  {
    id: 'M166',
    file: 'src/audit.mjs',
    find: '    if (e instanceof PolicyError) return { ok: false, errors: [e.message] };',
    replace: '    if (e instanceof PolicyError) return { ok: true, errors: [] };',
    why: 'checkPolicy 把非法策略报成 ok: true',
    expect: 'checkPolicy 不抛异常并返回 { ok, errors }',
  },
  {
    id: 'M167',
    file: 'src/audit.mjs',
    find: "  if (proof.status === 'sound' && search.divergences.length > 0 && !contradiction) {",
    replace: '  if (false) {',
    why: '证明 sound 但搜索有分歧时不再发 RP161（两层矛盾被吞掉）',
    expect: 'crossCheck：证明 sound 但搜索有分歧 → RP161 proof:witness-mismatch',
  },
  {
    id: 'M168',
    file: 'src/audit.mjs',
    find: "  if (proof.status === 'flawed' && confirmed.length === 0 && !contradiction) {",
    replace: '  if (false) {',
    why: '证明 flawed 却无确认发现时不再发 RP161',
    expect: 'crossCheck：证明 flawed 却无确认发现 → RP161 proof:missing-witness',
  },
  {
    id: 'M169',
    file: 'src/audit.mjs',
    find: "  if (proof.status === 'unproven' && !findings.some((f) => f.code === 'RP160' || f.code === 'RP161')) {",
    replace: '  if (false) {',
    why: '证明 unproven 却没有原因时不再发 RP161',
    expect: 'crossCheck：证明 unproven 却无 RP160/RP161 → RP161 proof:no-reason',
  },
  {
    id: 'M170',
    file: 'src/audit.mjs',
    find: "    if (pol.outcome === 'unknown') {\n      o.status = 'unproven';",
    replace: "    if (false) {\n      o.status = 'unproven';",
    why: '见证被 opaque dial 阻断时不再单独降级说明（落进「未复现」分支多发 RP161）',
    expect: 'opaque 阻断见证：结构违反被降级为 unproven，不冒充已确认缺陷',
  },
  {
    id: 'M171',
    file: 'src/audit.mjs',
    find: '  for (const dial of opaque) {',
    replace: '  for (const dial of []) {',
    why: 'opaque dial 不再发 RP160 说明',
    expect: '四个 opaque 策略都判 unproven（退出码 3），只发 RP160',
  },
  {
    id: 'M172',
    file: 'src/audit.mjs',
    find: '  const verdict = verdictFromFindings(findings);',
    replace: "  const verdict = findings.length > 0 ? 'flawed' : 'sound';",
    why: '审计结论不再按严重度合成（unproven 被折叠成 flawed）',
    expect: '四个 opaque 策略都判 unproven（退出码 3），只发 RP160',
  },
  {
    id: 'M173',
    file: 'src/audit.mjs',
    find: '    exitCode: exitCodeForVerdict(verdict),',
    replace: '    exitCode: 0,',
    why: '审计结果的 exitCode 恒为 0',
    expect: '四个 opaque 策略都判 unproven（退出码 3），只发 RP160',
  },
  {
    id: 'M174',
    file: 'src/audit.mjs',
    find: '    if (ra !== rb) return ra - rb;',
    replace: '    if (ra !== rb) return rb - ra;',
    why: '发现排序按规则表顺序反向（RP150 排到 RP101 前面）',
    expect: 'multi-bug：三条发现按规则顺序排列，计数与搜索一致',
  },
  {
    id: 'M175',
    file: 'src/audit.mjs',
    find: "    direction: pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive',",
    replace: "    direction: pol.outcome === 'reuse' ? 'over-restrictive' : 'over-permissive',",
    why: '见证方向标注对调（更保守被标成更宽松）',
    expect: '警告级规则（RP116 / RP133 / RP144）仍判 flawed，方向为策略更保守',
  },
  {
    id: 'M176',
    file: 'src/audit.mjs',
    find: '  const agrees = pol.outcome === ref.outcome;',
    replace: '  const agrees = true;',
    why: 'checkRequest 永远认为策略与参考一致（分歧被吞掉）',
    expect: 'check-request：一致 → agree / 0，分歧 → diverge / 1 并给出规则码',
  },
  {
    id: 'M177',
    file: 'src/audit.mjs',
    find: "  let message = `策略判定与 RFC 9111 参考一致：${pol.outcome}（${pol.reason} / ${ref.reason}）`;\n  if (pol.outcome === 'unknown') {",
    replace: "  let message = `策略判定与 RFC 9111 参考一致：${pol.outcome}（${pol.reason} / ${ref.reason}）`;\n  if (false) {",
    why: 'checkRequest 走到 opaque dial 不再返回 unknown（落进 diverge）',
    expect: 'check-request：走到 opaque dial → unknown / 3（RP160）',
  },
  {
    id: 'M178',
    file: 'src/audit.mjs',
    find: "    if (e instanceof PolicyError) throw new PolicyError(`场景不合法：${e.message}`);",
    replace: '    if (e instanceof PolicyError) throw e;',
    why: '场景错误不再带「场景不合法」前缀',
    expect: 'check-request：非法场景抛出带「场景不合法」的 PolicyError',
  },
  {
    id: 'M179',
    file: 'src/audit.mjs',
    find: "    const title = code ? RULES_BY_CODE.get(code)?.title ?? 'divergence' : 'divergence';",
    replace: "    const title = 'divergence';",
    why: '分歧消息里丢掉规则标题（只剩规则码）',
    expect: 'check-request：一致 → agree / 0，分歧 → diverge / 1 并给出规则码',
  },

  // ── report：渲染与转义 ──────────────────────────────────────────
  {
    id: 'M180',
    file: 'src/report.mjs',
    find: "    if (c === 0x0D) out += '\\\\r';",
    replace: "    if (c === 0x0D) out += 'X';",
    why: '回车符不再转义成 \\r 而变成字面 X',
    expect: 'screenText 把控制字符转成可见转义',
  },
  {
    id: 'M181',
    file: 'src/report.mjs',
    find: "    else if (c === 0x0A) out += '\\\\n';",
    replace: "    else if (c === 0x0A) out += ' ';",
    why: '换行符不再转义成 \\n 而变成空格',
    expect: 'screenText 把控制字符转成可见转义',
  },
  {
    id: 'M182',
    file: 'src/report.mjs',
    find: '    else if (c < 0x20 || c === 0x7F || (c >= 0x80 && c <= 0x9F)) out += ',
    replace: '    else if (c < 0x20 || c === 0x7F) out += ',
    why: 'C1 控制字符（0x80–0x9F）不再转义就上屏',
    expect: 'screenText 把控制字符转成可见转义',
  },
  {
    id: 'M183',
    file: 'src/report.mjs',
    find: '  return screenText(JSON.stringify(String(s)));',
    replace: '  return JSON.stringify(String(s));',
    why: 'show 不再转义 C1 控制字符',
    expect: 'show 先 JSON 转义再转义 C1 控制字符',
  },
  {
    id: 'M184',
    file: 'src/report.mjs',
    find: '  const body = text.endsWith(\'\\n\') ? text : `${text}\\n`;',
    replace: '  const body = `${text}\\n`;',
    why: 'withExit 对已带换行的文本再加一个换行',
    expect: 'withExit 保证最后一行是退出码 N 且不重复换行',
  },
  {
    id: 'M185',
    file: 'src/report.mjs',
    find: '  return `${body}退出码 ${exitCode}\\n`;',
    replace: '  return `${body}退出码 0\\n`;',
    why: 'withExit 把退出码行写死成 0（与真实退出码脱钩）',
    expect: 'withExit 保证最后一行是退出码 N 且不重复换行',
  },
  {
    id: 'M186',
    file: 'src/report.mjs',
    find: '  if (opts.quiet) return `${result.verdict}\\n`;',
    replace: "  if (opts.quiet) return '';",
    why: 'quiet 模式什么都不输出',
    expect: 'renderAudit：quiet 只输出 verdict；正常输出含版本、策略、结构证明、发现、见证、结论',
  },
  {
    id: 'M187',
    file: 'src/report.mjs',
    find: '`策略 ${screenText(result.name)} · 缓存',
    replace: '`策略 ${result.name} · 缓存',
    why: '策略名不转义直接上屏（换行注入屏幕）',
    expect: 'renderAudit：策略名里的换行被转义上屏',
  },
  {
    id: 'M188',
    file: 'src/report.mjs',
    find: "  const opaque = p.opaqueDials.length ? p.opaqueDials.join('、') : '（无）';",
    replace: "  const opaque = '（无）';",
    why: '渲染里 opaque dial 列表恒为（无）',
    expect: 'renderAudit：unproven 输出包含 RP160 与 opaque 列表',
  },
  {
    id: 'M189',
    file: 'src/report.mjs',
    find: '  lines.push(`结论 ${result.verdict} —— ${VERDICT_LABELS[result.verdict]}`);',
    replace: '  lines.push(`结论 ${result.verdict}`);',
    why: '结论行不再带三值结论的说明文字',
    expect: 'renderAudit：quiet 只输出 verdict；正常输出含版本、策略、结构证明、发现、见证、结论',
  },
  {
    id: 'M190',
    file: 'src/report.mjs',
    find: '  const tag = info.code ? `${info.decision}（${info.code}）` : info.decision;',
    replace: '  const tag = info.decision;',
    why: 'check-request 结论行丢掉规则码',
    expect: 'renderCheckRequest 输出场景、步骤、参考判定与结论',
  },
  {
    id: 'M191',
    file: 'src/report.mjs',
    find: '  lines.push(`结论 ${tag} —— ${screenText(info.message)}`);',
    replace: '  lines.push(`结论 ${info.decision}`);',
    why: 'check-request 结论行不再带规则码与原因说明',
    expect: 'renderCheckRequest 输出场景、步骤、参考判定与结论',
  },
  {
    id: 'M192',
    file: 'src/report.mjs',
    find: '    for (const r of RULES.filter((x) => x.layer === layer)) {',
    replace: '    for (const r of []) {',
    why: 'renderRules 只打印分层标题、不打印任何规则',
    expect: 'renderRules 列出全部规则与分层标题',
  },
  {
    id: 'M193',
    file: 'src/report.mjs',
    find: '  return `${JSON.stringify({ version: VERSION, ...result }, null, 2)}\\n`;',
    replace: '  return `${JSON.stringify({ version: \'0.0.0\', ...result }, null, 2)}\\n`;',
    why: 'toJson 的 version 字段写死成 0.0.0',
    expect: 'toJson 输出纯 JSON，带 version 且退出码在 exitCode 字段',
  },

  // ── cli：子命令、标志、退出码 ───────────────────────────────────
  {
    id: 'M194',
    file: 'src/cli.mjs',
    find: "    if (args.version || cmd === 'version') {",
    replace: "    if (cmd === 'version') {",
    why: '--version 不再被识别（落进用法输出）',
    expect: '--version 与 version 子命令输出版本号并退出 0',
  },
  {
    id: 'M195',
    file: 'src/cli.mjs',
    find: "      process.exitCode = (args.help || cmd === 'help') ? 0 : 2;",
    replace: '      process.exitCode = 0;',
    why: '无参数时也退出 0（用法错误不再用退出码 2 表示）',
    expect: '--help 退出 0 并打印用法；无参数退出 2 并打印同一用法',
  },
  {
    id: 'M196',
    file: 'src/cli.mjs',
    find: '    if (!FLAGS[cmd]) throw new UsageError(`未知子命令：${cmd}`);',
    replace: '    if (false) throw new UsageError(`未知子命令：${cmd}`);',
    why: '未知子命令不再报用法错误（静默退出 0）',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },
  {
    id: 'M197',
    file: 'src/cli.mjs',
    find: '    if (!allowed.has(k)) {',
    replace: '    if (false) {',
    why: '子命令不认识的长标志不再被拒绝',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },
  {
    id: 'M198',
    file: 'src/cli.mjs',
    find: "  if (p === undefined || p === '-') {",
    replace: '  if (p === undefined) {',
    why: '不再把 - 当成 stdin（当成文件名去读）',
    expect: 'stdin（-）可作为策略与场景输入',
  },
  {
    id: 'M199',
    file: 'src/cli.mjs',
    find: '      throw new UsageError(`读不到输入文件：${p}（${e.code ?? e.message}）`);',
    replace: '      throw new PolicyError(`读不到输入文件：${p}（${e.code ?? e.message}）`);',
    why: '读不到文件被归类成输入错误而不是用法错误',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },
  {
    id: 'M200',
    file: 'src/cli.mjs',
    find: '      process.stdout.write(args.json ? toJson(r) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));',
    replace: '      process.stdout.write(args.json ? withExit(toJson(r), r.exitCode) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));',
    why: 'audit --json 也在 JSON 后面追加了「退出码 N」文本行',
    expect: 'audit --json 输出纯 JSON（退出码在 exitCode 字段，无「退出码」文本）',
  },
  {
    id: 'M201',
    file: 'src/cli.mjs',
    find: 'renderAudit(r, { quiet: args.quiet === true })',
    replace: 'renderAudit(r, { quiet: false })',
    why: 'audit --quiet 不再生效（仍打印完整渲染）',
    expect: 'audit --quiet 只输出 verdict 与退出码行',
  },
  {
    id: 'M202',
    file: 'src/cli.mjs',
    find: '      process.exitCode = r.exitCode;',
    replace: '      process.exitCode = 0;',
    why: 'audit 的进程退出码恒为 0（与屏幕上的退出码行脱钩）',
    expect: 'audit 缺陷策略退出 1，opaque 策略退出 3',
  },
  {
    id: 'M203',
    file: 'src/cli.mjs',
    find: '      process.exitCode = info.exitCode;',
    replace: '      process.exitCode = 0;',
    why: 'check-request 的进程退出码恒为 0',
    expect: 'check-request：agree / diverge / unknown 三种退出码与输出',
  },
  {
    id: 'M204',
    file: 'src/cli.mjs',
    find: '      process.stdout.write(args.json ? toJson({ rules: RULES }) : withExit(renderRules(), 0));',
    replace: '      process.stdout.write(args.json ? toJson({ rules: RULES.slice(0, 10) }) : withExit(renderRules(), 0));',
    why: 'rules --json 只输出前 10 条规则',
    expect: 'rules 打印 34 条规则 7 层；--json 输出纯 JSON',
  },
  {
    id: 'M205',
    file: 'src/cli.mjs',
    find: '      process.stderr.write(`用法错误：${e.message}\\n\\n${USAGE}`);\n      process.exitCode = 2;',
    replace: '      process.stderr.write(`用法错误：${e.message}\\n\\n${USAGE}`);\n      process.exitCode = 1;',
    why: '用法错误的退出码从 2 变成 1（与「flawed」混淆）',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },
  {
    id: 'M206',
    file: 'src/cli.mjs',
    find: '      process.stderr.write(`输入错误：${e.message}\\n`);\n      process.exitCode = 2;',
    replace: '      process.stderr.write(`输入错误：${e.message}\\n`);\n      process.exitCode = 1;',
    why: '非法策略 / 场景的退出码从 2 变成 1',
    expect: 'audit 非法策略退出 2，stderr 给出输入错误',
  },
  {
    id: 'M207',
    file: 'src/cli.mjs',
    find: "      if (args._[1] === undefined) throw new UsageError('audit 需要第一个参数：策略文件路径（或 - 读 stdin）');",
    replace: "      if (false) throw new UsageError('audit 需要第一个参数：策略文件路径（或 - 读 stdin）');",
    why: 'audit 缺参数时不再提示缺参数（落进读 stdin / JSON 报错）',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },
  {
    id: 'M208',
    file: 'src/cli.mjs',
    find: "      if (args._[2] === undefined) throw new UsageError('check-request 需要第二个参数：场景文件路径（或 - 读 stdin）');",
    replace: "      if (false) throw new UsageError('check-request 需要第二个参数：场景文件路径（或 - 读 stdin）');",
    why: 'check-request 缺场景参数时不再提示缺参数',
    expect: '用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2',
  },

  // ── version / errors：单点版本与错误类型 ─────────────────────────
  {
    id: 'M209',
    file: 'src/version.mjs',
    find: "export const VERSION = '0.1.0';",
    replace: "export const VERSION = '0.1.1';",
    why: '版本号漂移（--version 输出与 package.json 不一致）',
    expect: '--version 与 version 子命令输出版本号并退出 0',
  },
  {
    id: 'M210',
    file: 'src/errors.mjs',
    find: "    super(message);\n    this.name = 'PolicyError';",
    replace: "    super('');\n    this.name = 'PolicyError';",
    why: 'PolicyError 丢失 message（错误原因不再可见）',
    expect: '非法策略抛出 PolicyError（退出码映射交给 CLI）',
  },
];

function cleanEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function runTests(dir) {
  const r = spawnSync(process.execPath, ['--test'], {
    cwd: dir,
    encoding: 'utf8',
    env: cleanEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const failed = [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].trim());
  const total = Number((/# tests (\d+)/.exec(text) ?? [])[1] ?? -1);
  const pass = Number((/# pass (\d+)/.exec(text) ?? [])[1] ?? -1);
  return { status: r.status, failed, total, pass, text };
}

// ── 基线 ────────────────────────────────────────────────────────
const base = runTests(ROOT);
if (base.status !== 0 || base.failed.length > 0) {
  process.stderr.write(`基线不是全绿（${base.pass}/${base.total}），变异测试无意义：\n${base.failed.join('\n')}\n`);
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'reuseproof-mutate-'));
const rows = [];
let survived = 0;
let misdirected = 0;

try {
  for (const m of MUTATIONS) {
    const dir = join(work, m.id);
    mkdirSync(dir, { recursive: true });
    for (const sub of ['src', 'test', 'examples', 'bin']) {
      cpSync(join(ROOT, sub), join(dir, sub), { recursive: true });
    }
    cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'));

    const target = join(dir, m.file);
    const before = readFileSync(target, 'utf8');
    if (!before.includes(m.find)) {
      rows.push({ id: m.id, state: '无效', detail: `找不到变异点：${m.find.slice(0, 48)}` });
      misdirected += 1;
      continue;
    }
    writeFileSync(target, before.replace(m.find, () => m.replace));
    const r = runTests(dir);
    writeFileSync(target, before);

    if (r.status === 0) {
      rows.push({ id: m.id, state: '存活', detail: `${m.why}（${r.pass}/${r.total} 仍全绿）` });
      survived += 1;
      continue;
    }
    const hit = r.failed.some((n) => n === m.expect);
    if (!hit) {
      rows.push({ id: m.id, state: '指错', detail: `${m.why} → 红在：${r.failed.slice(0, 2).join(' / ') || '（未捕获）'}` });
      misdirected += 1;
      continue;
    }
    rows.push({ id: m.id, state: '被杀', detail: `${m.why} → ${r.failed.length} 条红，含预期用例` });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

// ── 对账脚本自身的受控实验（铁律 136）─────────────────────────────
// 分层表只是散文的话，它错了也没人知道。这里故意把表改错，确认 sync 真的会红。
const SYNC_EXPERIMENTS = [
  {
    id: 'S01',
    why: '把 headers 从分层表里挪走（表与代码脱节）',
    file: 'ARCHITECTURE.md',
    find: '| L0 | errors, headers, httpdate, rules, verdict, version | （无内部依赖） |',
    replace: '| L0 | errors, httpdate, rules, verdict, version | （无内部依赖） |',
  },
  {
    id: 'S02',
    why: '把版本号改成与 package.json 不一致',
    file: 'src/version.mjs',
    find: "export const VERSION = '0.1.0';",
    replace: "export const VERSION = '9.9.9';",
  },
  {
    id: 'S03',
    why: '给 L0 的 errors 加一条内部依赖（errors → version）',
    file: 'src/errors.mjs',
    find: 'export class UsageError extends Error {',
    replace: "import { VERSION } from './version.mjs';\nexport class UsageError extends Error {",
  },
  {
    id: 'S04',
    why: '在 src 里塞一个未登记的规则码 RP999',
    file: 'src/audit.mjs',
    find: 'export { PolicyError };',
    replace: "export { PolicyError };\nconst _UNREGISTERED = 'RP999';",
  },
  {
    id: 'S05',
    why: 'ARCHITECTURE.md 的规则表把 RP101 写成 RP109（表与代码脱节）',
    file: 'ARCHITECTURE.md',
    find: '| storage | RP101 | critical | storage-no-store-ignored |',
    replace: '| storage | RP109 | critical | storage-no-store-ignored |',
  },
  {
    id: 'S06',
    why: '把 RP102 的标题改成与 RP101 重复',
    file: 'src/rules.mjs',
    find: "title: 'storage-private-shared-ignored'",
    replace: "title: 'storage-no-store-ignored'",
  },
  {
    id: 'S07',
    why: 'README 把公开导出数写成 55（实测 56）',
    file: 'README.md',
    find: '零运行时依赖 · Node ≥ 20 · 离线可用 · MIT · 公开导出 56 个',
    replace: '零运行时依赖 · Node ≥ 20 · 离线可用 · MIT · 公开导出 55 个',
  },
  {
    id: 'S08',
    why: 'README 把模块数写成 15（实测 16）',
    file: 'README.md',
    find: '16 个模块 / 47 条内部依赖',
    replace: '15 个模块 / 47 条内部依赖',
  },
  {
    id: 'S09',
    why: '把 scenario 挪进 L0 却仍声称「无内部依赖」（scenario 依赖 errors / headers）',
    file: 'ARCHITECTURE.md',
    find: '| L0 | errors, headers, httpdate, rules, verdict, version | （无内部依赖） |\n| L1 | policy, scenario | L0 |',
    replace: '| L0 | errors, headers, httpdate, rules, scenario, verdict, version | （无内部依赖） |\n| L1 | policy | L0 |',
  },
  {
    id: 'S10',
    why: '规则表把 RP160 改名成 RP169（发射点 RP160 变成未登记码，RP169 没有发射点）',
    file: 'src/rules.mjs',
    find: "  { code: 'RP160', layer: 'meta',",
    replace: "  { code: 'RP169', layer: 'meta',",
  },
  {
    id: 'S11',
    why: 'README 的规则数写成 33 条（实测 34 条）',
    file: 'README.md',
    find: '## 34 条规则（7 层）',
    replace: '## 33 条规则（7 层）',
  },
];

function runSync(dir) {
  const r = spawnSync(process.execPath, ['scripts/check-rules-sync.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: cleanEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const syncRows = [];
let syncMissed = 0;
const work2 = mkdtempSync(join(tmpdir(), 'reuseproof-sync-'));
try {
  for (const e of SYNC_EXPERIMENTS) {
    const dir = join(work2, e.id);
    mkdirSync(dir, { recursive: true });
    for (const sub of ['src', 'scripts', 'test', 'examples', 'bin']) {
      cpSync(join(ROOT, sub), join(dir, sub), { recursive: true });
    }
    for (const f of ['package.json', 'ARCHITECTURE.md', 'README.md']) {
      cpSync(join(ROOT, f), join(dir, f));
    }
    const target = join(dir, e.file);
    const before = readFileSync(target, 'utf8');
    if (!before.includes(e.find)) {
      syncRows.push({ id: e.id, state: '无效', detail: `找不到实验点：${e.find.slice(0, 40)}` });
      syncMissed += 1;
      continue;
    }
    writeFileSync(target, before.replace(e.find, () => e.replace));
    const r = runSync(dir);
    writeFileSync(target, before);
    if (r.status === 0) {
      syncRows.push({ id: e.id, state: '漏检', detail: `${e.why}（sync 仍然退出 0）` });
      syncMissed += 1;
    } else {
      const firstFail = (r.out.match(/FAIL (.+)/) ?? [])[1] ?? '（有失败但没印原因）';
      syncRows.push({ id: e.id, state: '被抓', detail: `${e.why} → ${firstFail}` });
    }
  }
} finally {
  rmSync(work2, { recursive: true, force: true });
}

const out = [];
out.push('reuseproof · 变异测试');
out.push('');
out.push(`基线 ${base.pass}/${base.total} 全绿，变异 ${MUTATIONS.length} 条，对账受控实验 ${SYNC_EXPERIMENTS.length} 条`);
out.push('');
out.push('【源码变异】');
for (const row of rows) {
  out.push(`  ${row.id}  ${row.state.padEnd(2, '　')}  ${row.detail}`);
}
out.push('');
out.push('【对账脚本受控实验】');
for (const row of syncRows) {
  out.push(`  ${row.id}  ${row.state.padEnd(2, '　')}  ${row.detail}`);
}
out.push('');
out.push(`被杀 ${rows.filter((r) => r.state === '被杀').length} / 存活 ${survived} / 指错 ${misdirected}`
  + ` / 对账漏检 ${syncMissed}`);
const ok = survived === 0 && misdirected === 0 && syncMissed === 0;
out.push(ok ? '结论 全部变异被杀，对账脚本的每条断言都能被证伪' : '结论 有变异存活、expect 指错或对账漏检');
out.push(`退出码 ${ok ? 0 : 1}`);
process.stdout.write(`${out.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
