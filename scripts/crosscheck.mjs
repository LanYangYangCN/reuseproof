// 门禁 6：独立重实现交叉验证。
//
// 判据不能由「自己写的规则」当基准（铁律 7）—— 两个实现一起错就永远发现不了。
// 这里的外部事实是一份**不 import src/ 任何求值器 / 解析器**的独立 RFC 9111 重实现：
//   A  年龄计算：独立重实现 vs computeAgeReference（网格逐字段）
//   B  新鲜度寿命：独立重实现 vs computeFreshnessReference（网格逐字段）
//   C  完整复用判定：独立重实现 vs evaluateReference（网格逐格）
//   D  默认 dial 的 evaluatePolicy vs 独立重实现（网格逐格，shared / private 各一份）
//   E  每条 divergence 见证都是真的：重跑两个求值器复核 witness 记录的两侧判定与方向
//   F  三值结论 / 退出码 / 计数 / 证明状态由发现独立重算一致
//   G  见证搜索可复算：51 个固定场景逐条重跑，分歧 / 未决列表与审计结果逐项一致
//   H  sound 策略（sound.json）在扰动网格上没有一处与独立参考不一致
//
// 退出码：0 全一致 / 1 有不一致 / 2 夹具不可用。
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateReference, evaluatePolicy, computeAgeReference, computeFreshnessReference,
  validatePolicy, auditPolicy, normalizeScenario, SCENARIOS, RULES_BY_CODE, SCHEMA, opaqueDials,
} from '../src/index.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FIX_DIR = join(ROOT, 'examples', 'fixtures');

const failures = [];
const fail = (m) => failures.push(m);
const count = (prefix) => failures.filter((f) => f.startsWith(`${prefix} `)).length;

const T0 = 1797206400;
const D = (offset = 0) => new Date((T0 + offset) * 1000).toUTCString();

let FIXTURES;
try {
  FIXTURES = readdirSync(FIX_DIR).filter((n) => n.endsWith('.json') && !n.startsWith('scenario-')).sort()
    .map((name) => ({ name, raw: JSON.parse(readFileSync(join(FIX_DIR, name), 'utf8')) }));
} catch (e) {
  process.stderr.write(`夹具不可用：${e.code ?? e.message}\n`);
  process.exit(2);
}

// ── 独立重实现（不 import 任何 src 求值器 / 解析器）───────────────
const MY_MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const MY_IMF = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

function myParseDate(value) {
  if (typeof value !== 'string') return null;
  const m = MY_IMF.exec(value.trim());
  if (!m) return null;
  const [day, mon, year, hh, mm, ss] = [Number(m[1]), MY_MONTHS[m[2]], Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])];
  if (hh > 23 || mm > 59 || ss > 59) return null;
  const ms = Date.UTC(year, mon, day, hh, mm, ss);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== mon || dt.getUTCDate() !== day) return null;
  return Math.floor(ms / 1000);
}

function myParseCC(value) {
  const map = new Map();
  if (value === undefined || value === null) return map;
  for (const raw of String(value).split(',')) {
    const part = raw.trim();
    if (part === '') continue;
    const eq = part.indexOf('=');
    let name;
    let val;
    if (eq === -1) { name = part; val = true; } else {
      name = part.slice(0, eq).trim();
      let v = part.slice(eq + 1).trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
      val = v;
    }
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) continue;
    const lower = name.toLowerCase();
    if (!map.has(lower)) map.set(lower, val);
  }
  return map;
}

function myDelta(v) {
  if (v === undefined || v === null || v === true) return null;
  const s = String(v).trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return 2147483648;
  return n > 2147483648 ? 2147483648 : n;
}

function myVary(value) {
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

const myNorm = (s) => String(s).trim().replace(/[ \t]+/g, ' ');
const MY_HEURISTIC = new Set([200, 203, 204, 206, 300, 301, 308, 404, 405, 410, 414, 501]);

function myAge(stored, now) {
  const h = stored.headers;
  const parsed = myParseDate(h.date);
  const dateValue = parsed === null ? stored.responseTime : parsed;
  const apparentAge = Math.max(0, stored.responseTime - dateValue);
  const responseDelay = Math.max(0, stored.responseTime - stored.requestTime);
  const ageValue = myDelta(h.age) ?? 0;
  const correctedAgeValue = ageValue + responseDelay;
  const correctedInitialAge = Math.max(apparentAge, correctedAgeValue);
  const residentTime = Math.max(0, now - stored.responseTime);
  return { dateValue, apparentAge, responseDelay, ageValue, correctedAgeValue, correctedInitialAge, residentTime, currentAge: correctedInitialAge + residentTime };
}

function myLifetime(stored, cache) {
  const h = stored.headers;
  const resCC = myParseCC(h['cache-control']);
  const parsed = myParseDate(h.date);
  const dateValue = parsed === null ? stored.responseTime : parsed;
  const smax = myDelta(resCC.get('s-maxage'));
  if (cache === 'shared' && resCC.has('s-maxage') && smax !== null) return { lifetime: smax, source: 's-maxage' };
  const max = myDelta(resCC.get('max-age'));
  if (resCC.has('max-age') && max !== null) return { lifetime: max, source: 'max-age' };
  if (h.expires !== undefined) {
    const exp = myParseDate(h.expires);
    if (exp === null) return { lifetime: 0, source: 'expires-invalid' };
    return { lifetime: Math.max(0, exp - dateValue), source: 'expires' };
  }
  if (MY_HEURISTIC.has(stored.status)) {
    const lm = myParseDate(h['last-modified']);
    if (lm !== null) return { lifetime: Math.max(0, Math.floor((dateValue - lm) * 0.1)), source: 'heuristic' };
  }
  return { lifetime: 0, source: 'none' };
}

function myVaryMatch(stored, request, vary) {
  for (const field of vary.fields) {
    const a = stored.requestHeaders[field];
    const b = request.headers[field];
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined) return false;
    if (myNorm(a) !== myNorm(b)) return false;
  }
  return true;
}

function myReference(scenario, cache) {
  const { stored, request, now } = scenario;
  const resCC = myParseCC(stored.headers['cache-control']);
  const reqCC = myParseCC(request.headers['cache-control']);
  const age = myAge(stored, now);
  const life = myLifetime(stored, cache);
  const fresh = age.currentAge < life.lifetime;
  const done = (outcome, reason) => ({ outcome, reason, currentAge: age.currentAge, freshnessLifetime: life.lifetime, freshnessSource: life.source, fresh });
  if (request.method !== 'GET' && request.method !== 'HEAD') return done('revalidate', 'method');
  if (resCC.has('no-store')) return done('revalidate', 'response-no-store');
  const vary = myVary(stored.headers.vary);
  if (vary.star) return done('revalidate', 'vary-star');
  if (!myVaryMatch(stored, request, vary)) return done('revalidate', 'vary-mismatch');
  if (cache === 'shared') {
    if (resCC.has('private')) return done('revalidate', 'response-private');
    if (stored.requestHeaders.authorization !== undefined
      && !(resCC.has('public') || resCC.has('s-maxage') || resCC.has('must-revalidate'))) {
      return done('revalidate', 'authorization');
    }
  }
  if (resCC.has('no-cache')) return done('revalidate', 'response-no-cache');
  if (reqCC.has('no-cache')) return done('revalidate', 'request-no-cache');
  const rma = myDelta(reqCC.get('max-age'));
  if (reqCC.has('max-age') && rma !== null && age.currentAge > rma) return done('revalidate', 'request-max-age');
  const rmf = myDelta(reqCC.get('min-fresh'));
  if (reqCC.has('min-fresh') && rmf !== null && life.lifetime - age.currentAge < rmf) return done('revalidate', 'request-min-fresh');
  if (fresh) return done('reuse', 'fresh');
  const mustReval = resCC.has('must-revalidate') || (cache === 'shared' && (resCC.has('proxy-revalidate') || resCC.has('s-maxage')));
  if (mustReval) return done('revalidate', 'must-revalidate');
  const staleness = age.currentAge - life.lifetime;
  const swr = myDelta(resCC.get('stale-while-revalidate'));
  if (resCC.has('stale-while-revalidate') && swr !== null && staleness <= swr) return done('reuse', 'stale-while-revalidate');
  if (reqCC.has('max-stale')) {
    const raw = reqCC.get('max-stale');
    if (raw === true) return done('reuse', 'max-stale');
    const ms = myDelta(raw);
    if (ms !== null && staleness <= ms) return done('reuse', 'max-stale');
  }
  return done('revalidate', 'stale');
}

const storedOf = (parts) => ({
  status: parts.status ?? 200,
  headers: { ...(parts.headers ?? {}) },
  requestHeaders: { ...(parts.storedRequestHeaders ?? {}) },
  requestTime: parts.requestTime ?? T0,
  responseTime: parts.responseTime ?? T0,
});

// ── A  年龄计算网格 ─────────────────────────────────────────────
let aCells = 0;
{
  const dates = [undefined, D(-500), D(0), D(100)];
  const ages = [undefined, '0', '500', '4294967296', 'abc', '999999999999999999999999'];
  const delays = [0, -100, -1000];
  const nows = [T0, T0 + 10, T0 + 500, T0 - 50];
  for (const date of dates) {
    for (const age of ages) {
      for (const delay of delays) {
        for (const now of nows) {
          aCells += 1;
          const headers = {};
          if (date !== undefined) headers.date = date;
          if (age !== undefined) headers.age = age;
          const stored = storedOf({ headers, requestTime: T0 + delay, responseTime: T0 });
          const mine = myAge(stored, now);
          const got = computeAgeReference(stored, now);
          for (const k of Object.keys(mine)) {
            if (mine[k] !== got[k]) {
              fail(`A 年龄字段 ${k} 不一致：date=${date} age=${age} delay=${delay} now=${now} 独立=${mine[k]} 实现=${got[k]}`);
            }
          }
        }
      }
    }
  }
}

// ── B  新鲜度寿命网格 ───────────────────────────────────────────
let bCells = 0;
{
  const variants = [
    {},
    { 'cache-control': 'max-age=60' },
    { 'cache-control': 'max-age=abc' },
    { 'cache-control': 's-maxage=120' },
    { 'cache-control': 's-maxage=120, max-age=60' },
    { 'cache-control': 's-maxage=abc, max-age=60' },
    { 'cache-control': 'max-age=60', expires: D(600) },
    { expires: D(600) },
    { expires: '0' },
    { expires: D(-100) },
    { 'last-modified': D(-1000) },
    { 'cache-control': 'max-age=0', 'last-modified': D(-1000) },
    { 'cache-control': 'no-store, max-age=60' },
    { 'cache-control': 'max-age=60, s-maxage=0' },
    { 'cache-control': 's-maxage=30, max-age=60', expires: D(600) },
    { expires: D(600), 'last-modified': D(-1000) },
  ];
  for (const cache of ['shared', 'private']) {
    for (const status of [200, 302]) {
      for (const withDate of [true, false]) {
        for (const v of variants) {
          bCells += 1;
          const headers = { ...v };
          if (withDate) headers.date = D(0);
          const stored = storedOf({ status, headers });
          const resCC = myParseCC(headers['cache-control']);
          const mine = myLifetime(stored, cache);
          const got = computeFreshnessReference(stored, resCC, cache);
          if (mine.lifetime !== got.lifetime || mine.source !== got.source) {
            fail(`B 寿命不一致：cache=${cache} status=${status} date=${withDate} ${JSON.stringify(v)} 独立=${mine.lifetime}/${mine.source} 实现=${got.lifetime}/${got.source}`);
          }
        }
      }
    }
  }
}

// ── C / D / H  完整判定网格 ─────────────────────────────────────
const HEADERS_GRID = [
  { date: D(0), 'cache-control': 'max-age=60' },
  { date: D(0), 'cache-control': 's-maxage=120, max-age=60' },
  { date: D(0), 'cache-control': 's-maxage=0, max-age=600' },
  { date: D(0), 'cache-control': 'max-age=0', expires: D(600) },
  { date: D(0), expires: D(600) },
  { date: D(0), expires: '0' },
  { date: D(0), 'last-modified': D(-1000) },
  { date: D(0), 'last-modified': D(-1000), status: 302 },
  { date: D(0), 'cache-control': 'max-age=600, no-store' },
  { date: D(0), 'cache-control': 'private, max-age=600' },
  { date: D(0), 'cache-control': 'public, max-age=600' },
  { date: D(0), 'cache-control': 'max-age=600', authorization: true },
  { date: D(0), 'cache-control': 'max-age=600', vary: 'Accept-Encoding', varyAE: 'gzip' },
  { date: D(0), 'cache-control': 'max-age=600', vary: '*' },
  { date: D(0), 'cache-control': 'max-age=0, must-revalidate, stale-while-revalidate=60' },
  { date: D(0), 'cache-control': 'max-age=0, stale-while-revalidate=60' },
  { date: D(0), 'cache-control': 'max-age=10' },
  { date: D(0), 'cache-control': 'max-age=0, proxy-revalidate' },
  { date: D(0), 'cache-control': 'no-cache, max-age=600' },
  { date: D(0), age: '500', 'cache-control': 'max-age=100' },
  { date: D(-500), 'cache-control': 'max-age=100' },
  { date: D(0), 'cache-control': 'max-age=50', requestTime: T0 - 100 },
  { date: D(100), 'cache-control': 'max-age=0' },
  { date: D(0), 'cache-control': 'max-age=600', vary: 'X-Tenant', varyTenant: 'Acme' },
  { date: D(0), 'cache-control': 'max-age=0, s-maxage=600', vary: 'Accept-Encoding', varyAE: 'gzip' },
  { date: D(0), 'cache-control': 'max-age=600, must-revalidate' },
];
const REQUESTS_GRID = [
  { method: 'GET', headers: {} },
  { method: 'HEAD', headers: {} },
  { method: 'POST', headers: {} },
  { method: 'GET', headers: { 'cache-control': 'no-cache' } },
  { method: 'GET', headers: { 'cache-control': 'max-age=50' } },
  { method: 'GET', headers: { 'cache-control': 'min-fresh=30' } },
  { method: 'GET', headers: { 'cache-control': 'max-stale=60' } },
  { method: 'GET', headers: { 'cache-control': 'max-stale' } },
  { method: 'GET', headers: { 'accept-encoding': 'br' } },
  { method: 'GET', headers: { 'accept-encoding': 'gzip' } },
  { method: 'GET', headers: { 'x-tenant': 'acme' } },
  { method: 'GET', headers: { 'cache-control': 'max-age=1000' } },
];
const NOW_GRID = [T0, T0 + 10, T0 + 30, T0 + 60, T0 + 100, T0 + 200, T0 + 1000];

function gridScenarios() {
  const out = [];
  for (const cache of ['shared', 'private']) {
    for (let hi = 0; hi < HEADERS_GRID.length; hi += 1) {
      for (let ri = 0; ri < REQUESTS_GRID.length; ri += 1) {
        for (const now of NOW_GRID) {
          const h = HEADERS_GRID[hi];
          const headers = {};
          for (const [k, v] of Object.entries(h)) {
            if (['status', 'authorization', 'varyAE', 'varyTenant', 'requestTime'].includes(k)) continue;
            headers[k] = v;
          }
          const storedRequestHeaders = {};
          if (h.authorization) storedRequestHeaders.authorization = 'Bearer s3cret';
          if (h.varyAE) storedRequestHeaders['accept-encoding'] = h.varyAE;
          if (h.varyTenant) storedRequestHeaders['x-tenant'] = h.varyTenant;
          const scenario = {
            stored: storedOf({ status: h.status ?? 200, headers, storedRequestHeaders, requestTime: h.requestTime ?? T0, responseTime: T0 }),
            request: { method: REQUESTS_GRID[ri].method, headers: { ...REQUESTS_GRID[ri].headers } },
            now,
          };
          out.push({ cache, hi, ri, scenario });
        }
      }
    }
  }
  return out;
}

const GRID = gridScenarios();
const STD_POLICY = {
  shared: validatePolicy({ schema: SCHEMA, cache: 'shared' }),
  private: validatePolicy({ schema: SCHEMA, cache: 'private' }),
};
const SOUND_POLICY = validatePolicy(FIXTURES.find((f) => f.name === 'sound.json').raw);

let cChecked = 0;
let dChecked = 0;
let hChecked = 0;
for (const cell of GRID) {
  const { cache, hi, ri, scenario } = cell;
  const mine = myReference(scenario, cache);

  // C：独立重实现 vs evaluateReference
  cChecked += 1;
  const ref = evaluateReference(scenario, cache);
  if (mine.outcome !== ref.outcome || mine.reason !== ref.reason || mine.currentAge !== ref.currentAge
    || mine.freshnessLifetime !== ref.freshnessLifetime || mine.freshnessSource !== ref.freshnessSource) {
    fail(`C 参考不一致：cache=${cache} h=${hi} r=${ri} now=${scenario.now} 独立=${mine.outcome}/${mine.reason}/${mine.currentAge}/${mine.freshnessLifetime}/${mine.freshnessSource} 实现=${ref.outcome}/${ref.reason}/${ref.currentAge}/${ref.freshnessLifetime}/${ref.freshnessSource}`);
  }

  // D：默认 dial 的 evaluatePolicy vs 独立重实现
  dChecked += 1;
  const pol = evaluatePolicy(STD_POLICY[cache], scenario);
  if (pol.outcome !== mine.outcome) {
    fail(`D 默认 dial 与独立参考不一致：cache=${cache} h=${hi} r=${ri} now=${scenario.now} 策略=${pol.outcome}/${pol.reason} 独立=${mine.outcome}/${mine.reason}`);
  }

  // H：sound 策略在扰动网格上（shared 口径）
  if (cache === 'shared') {
    hChecked += 1;
    const snd = evaluatePolicy(SOUND_POLICY, scenario);
    if (snd.outcome === 'unknown' || snd.outcome !== mine.outcome) {
      fail(`H sound 策略与独立参考不一致：h=${hi} r=${ri} now=${scenario.now} 策略=${snd.outcome}/${snd.reason} 独立=${mine.outcome}/${mine.reason}`);
    }
  }
}

// ── E / F / G  夹具级复核 ───────────────────────────────────────
let eChecked = 0;
let eWitnesses = 0;
let fChecked = 0;
let gChecked = 0;
let validCount = 0;

const EXPECT_EXIT = { sound: 0, flawed: 1, unproven: 3 };
const SEV_ORDER = ['critical', 'error', 'warning', 'unproven'];
const KINDS = ['divergence', 'unmodeled', 'proof-contradiction'];

for (const { name, raw } of FIXTURES) {
  let result;
  try {
    result = auditPolicy(raw);
  } catch (e) {
    // 非法夹具必须抛 PolicyError 语义（name 为 PolicyError）
    if (name !== 'invalid-schema.json' && name !== 'invalid-enum.json') fail(`F 夹具 ${name} 审计抛错：${e.message}`);
    if (e.name !== 'PolicyError') fail(`F 夹具 ${name} 抛的不是 PolicyError 而是 ${e.name}`);
    continue;
  }
  if (name === 'invalid-schema.json' || name === 'invalid-enum.json') {
    fail(`F 非法夹具 ${name} 居然审计通过了`);
    continue;
  }
  validCount += 1;
  const policy = validatePolicy(raw);

  // E：每条 divergence 见证都是真的
  for (const f of result.findings) {
    if (f.witness?.kind !== 'divergence') continue;
    eWitnesses += 1;
    eChecked += 1;
    const w = f.witness;
    let scn;
    try {
      scn = normalizeScenario({ stored: w.stored, request: w.request, now: w.now });
    } catch (err) {
      fail(`E ${name} ${f.code} 见证场景不合法：${err.message}`);
      continue;
    }
    const pol = evaluatePolicy(policy, scn);
    const ref = evaluateReference(scn, policy.cache);
    if (pol.outcome !== w.policy) fail(`E ${name} ${f.code} 见证策略侧不实：记录 ${w.policy} 实得 ${pol.outcome}`);
    if (ref.outcome !== w.reference) fail(`E ${name} ${f.code} 见证参考侧不实：记录 ${w.reference} 实得 ${ref.outcome}`);
    if (pol.outcome === ref.outcome) fail(`E ${name} ${f.code} 见证两侧判定相同（${pol.outcome}），不是分歧`);
    const dir = pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive';
    if (w.direction !== dir) fail(`E ${name} ${f.code} 方向标注错：记录 ${w.direction} 应为 ${dir}`);
    if (w.rule !== f.code) fail(`E ${name} 见证 rule=${w.rule} 与发现码 ${f.code} 不一致`);
    if (f.severity !== RULES_BY_CODE.get(f.code).severity) fail(`E ${name} ${f.code} 严重度与规则表不一致`);
    if (typeof w.scenario !== 'string' || !w.scenario.startsWith('witness-')) fail(`E ${name} ${f.code} 见证场景 id 异常：${w.scenario}`);
  }
  for (const f of result.findings) {
    if (f.witness?.kind !== 'unmodeled') continue;
    if (!opaqueDials(policy).includes(f.witness.dial)) fail(`F ${name} RP160 指向的 ${f.witness.dial} 不是 opaque dial`);
  }

  // F：结论 / 退出码 / 计数 / 证明状态独立重算
  fChecked += 1;
  const sevs = result.findings.map((f) => f.severity);
  let wantVerdict = 'sound';
  if (sevs.some((s) => s === 'critical' || s === 'error' || s === 'warning')) wantVerdict = 'flawed';
  else if (sevs.some((s) => s === 'unproven')) wantVerdict = 'unproven';
  if (result.verdict !== wantVerdict) fail(`F ${name} 结论 ${result.verdict} 与发现重算 ${wantVerdict} 不一致`);
  if (result.exitCode !== EXPECT_EXIT[wantVerdict]) fail(`F ${name} 退出码 ${result.exitCode} 应为 ${EXPECT_EXIT[wantVerdict]}`);
  const bySeverity = {};
  for (const s of SEV_ORDER) bySeverity[s] = result.findings.filter((f) => f.severity === s).length;
  const byKind = {};
  for (const k of KINDS) byKind[k] = result.findings.filter((f) => f.witness?.kind === k).length;
  const wantCounts = { findings: result.findings.length, witnesses: byKind.divergence, bySeverity, byKind };
  if (JSON.stringify(result.counts) !== JSON.stringify(wantCounts)) {
    fail(`F ${name} 计数不一致：${JSON.stringify(result.counts)} vs ${JSON.stringify(wantCounts)}`);
  }
  for (const f of result.findings) {
    if (!RULES_BY_CODE.has(f.code)) fail(`F ${name} 发现码 ${f.code} 未登记`);
    if (f.layer !== RULES_BY_CODE.get(f.code).layer) fail(`F ${name} ${f.code} layer 与规则表不一致`);
  }
  const obs = result.proof.obligations;
  let wantProof = 'sound';
  if (obs.some((o) => o.status === 'violated')) wantProof = 'flawed';
  else if (obs.some((o) => o.status === 'unproven')) wantProof = 'unproven';
  if (result.proof.status !== wantProof) fail(`F ${name} 证明状态 ${result.proof.status} 与义务重算 ${wantProof} 不一致`);
  if (obs.length !== 32) fail(`F ${name} 义务数 ${obs.length} 应为 32`);
  if (result.policy.opaqueDials.join(',') !== opaqueDials(policy).join(',')) fail(`F ${name} 策略摘要里的 opaqueDials 不一致`);

  // G：见证搜索可复算（51 个固定场景逐条重跑）
  gChecked += 1;
  const wantDiv = [];
  let wantUnknown = 0;
  for (const scn of SCENARIOS) {
    const pol = evaluatePolicy(policy, scn);
    const ref = evaluateReference(scn, policy.cache);
    if (pol.outcome === 'unknown') { wantUnknown += 1; continue; }
    if (pol.outcome === ref.outcome) continue;
    wantDiv.push({ id: scn.id, policy: pol.outcome, reference: ref.outcome, direction: pol.outcome === 'reuse' ? 'over-permissive' : 'over-restrictive', policyReason: pol.reason, referenceReason: ref.reason });
  }
  if (result.search.checked !== SCENARIOS.length) fail(`G ${name} search.checked=${result.search.checked} 应为 ${SCENARIOS.length}`);
  if (result.search.unknown !== wantUnknown) fail(`G ${name} search.unknown=${result.search.unknown} 重算 ${wantUnknown}`);
  if (JSON.stringify(result.search.divergences) !== JSON.stringify(wantDiv)) {
    fail(`G ${name} search.divergences 与重算不一致：${JSON.stringify(result.search.divergences)} vs ${JSON.stringify(wantDiv)}`);
  }
  if (result.verdict === 'sound') {
    if (result.findings.length !== 0) fail(`G ${name} sound 却有 ${result.findings.length} 条发现`);
    if (wantDiv.length !== 0 || wantUnknown !== 0) fail(`G ${name} sound 却有分歧 ${wantDiv.length} / 未决 ${wantUnknown}`);
  }
  if (result.verdict === 'flawed' && result.findings.filter((f) => f.witness?.kind === 'divergence').length === 0) {
    fail(`G ${name} flawed 却没有任何 divergence 见证`);
  }
}

// ── 输出 ─────────────────────────────────────────────────────────
const out = [];
out.push('reuseproof · 独立重实现交叉验证');
out.push('');
out.push('外部事实：一份不 import src/ 任何求值器 / 解析器的独立 RFC 9111 重实现（IMF-fixdate 解析、Cache-Control / Vary 解析、年龄 / 寿命 / 复用判定）');
out.push('');
out.push(`A  年龄计算：独立重实现 vs computeAgeReference（${aCells} 格逐字段）一致：${aCells - count('A')} / ${aCells}`);
out.push(`B  新鲜度寿命：独立重实现 vs computeFreshnessReference（${bCells} 格）一致：${bCells - count('B')} / ${bCells}`);
out.push(`C  完整复用判定：独立重实现 vs evaluateReference（${cChecked} 格）一致：${cChecked - count('C')} / ${cChecked}`);
out.push(`D  默认 dial 的 evaluatePolicy vs 独立重实现（${dChecked} 格）一致：${dChecked - count('D')} / ${dChecked}`);
out.push(`E  见证真实性（${validCount} 份合法夹具的 ${eWitnesses} 条 divergence 见证由两个求值器复核）通过：${eChecked - count('E')} / ${eChecked}`);
out.push(`F  结论 / 退出码 / 计数 / 证明状态独立重算（${fChecked} 份夹具）通过：${fChecked - count('F')} / ${fChecked}`);
out.push(`G  见证搜索可复算（${gChecked} 份夹具 × ${SCENARIOS.length} 个场景）通过：${gChecked - count('G')} / ${gChecked}`);
out.push(`H  sound 策略（sound.json）在扰动网格（${hChecked} 格）上与独立参考一致：${hChecked - count('H')} / ${hChecked}`);
out.push('');
if (failures.length === 0) {
  out.push('结论 独立重实现与全部审计结果完全一致');
} else {
  out.push(`不一致 ${failures.length} 项：`);
  for (const f of failures.slice(0, 20)) out.push(`  - ${f}`);
  if (failures.length > 20) out.push(`  ...（还有 ${failures.length - 20} 项）`);
  out.push('');
  out.push('结论 交叉验证发现不一致');
}
out.push(`退出码 ${failures.length === 0 ? 0 : 1}`);
process.stdout.write(`${out.join('\n')}\n`);
process.exitCode = failures.length === 0 ? 0 : 1;
