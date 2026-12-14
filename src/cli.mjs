// L7：CLI 层 —— 只做参数解析与输出，不做判定。
// 铁律：不用 process.exit()（管道场景会丢 stdout），一律 process.exitCode + 自然退出；
// 人类可读输出一律经 withExit() 把「退出码 N」追加到最后一行，退出码与屏幕同源；
// --json 输出是纯 JSON（退出码在 JSON 的 exitCode 字段里），不追加文本行。
import { readFileSync } from 'node:fs';
import { auditPolicy, checkRequest } from './audit.mjs';
import { RULES } from './rules.mjs';
import { renderAudit, renderCheckRequest, renderRules, withExit, toJson } from './report.mjs';
import { VERSION } from './version.mjs';
import { UsageError, PolicyError } from './errors.mjs';

const USAGE = `reuseproof ${VERSION} —— 审一份 HTTP 缓存复用判定策略：每个 dial 是否与 RFC 9111 参考一致？不一致就给出可复现的偏离见证。

用法：
  reuseproof audit <policy.json|-> [--json] [--quiet]
  reuseproof check-request <policy.json|-> <scenario.json|-> [--json]
  reuseproof rules [--json]
  reuseproof --help | --version

输入形状（策略；缺省字段取 RFC 9111 标准语义，未知字段/非法枚举 → 退出 2）：
  { "schema": "reuseproof.policy.v1",
    "name": "可选",
    "cache": "shared | private",
    "storage": { "noStore": "obey | ignore", "private": "obey | ignore", "authorization": "obey | ignore",
                 "heuristicStatuses": "rfc | all", "cacheMethods": "rfc | all" },
    "freshness": { "precedence": "s-maxage-max-age-expires | max-age-s-maxage-expires | expires-max-age | opaque",
                   "sMaxAgeForPrivate": "ignore | use", "invalidExpires": "stale | fresh",
                   "heuristic": "last-modified-10pct | last-modified-50pct | fixed | none | opaque",
                   "heuristicFixedSeconds": 3600 },
    "age": { "apparentAge": "clamp-zero | ignore | raw | opaque", "responseDelay": true,
             "residentTime": true, "ageHeader": true, "deltaSeconds": "clamp | wrap32" },
    "directives": { "noCache": "revalidate | ignore", "mustRevalidate": "obey | ignore",
                    "stale": "only-when-allowed | always | opaque",
                    "staleWhileRevalidate": "honor | ignore | double" },
    "request": { "noCache": "revalidate | ignore", "maxAge": "obey | ignore", "minFresh": "obey | ignore",
                 "maxStale": "honor | ignore", "freshBoundary": "strict | inclusive" },
    "vary": { "match": "all | none | first-only | case-fold | opaque", "star": "never | match" } }

输入形状（场景，check-request；时间均为整数秒）：
  { "stored": { "status": 200, "headers": { "date": "Mon, 14 Dec 2026 00:00:00 GMT", "cache-control": "max-age=60" },
                "requestHeaders": { "accept-encoding": "gzip" }, "requestTime": 1797206400, "responseTime": 1797206400 },
    "request": { "method": "GET", "headers": {} },
    "now": 1797206430 }

退出码：
  0  sound     每一条 dial 都与 RFC 9111 参考一致，且证明义务闭环
  1  flawed    至少存在一条可复现的偏离见证（策略更宽松或更保守）
  3  unproven  策略把某个 dial 标为 opaque（RP160），或两层证据矛盾（RP161）—— 弃权，不冒充 sound
  2  用法错误 / 策略或场景文件不合法

check-request 的退出码：0 agree / 1 diverge / 3 unknown（走到 opaque dial）
`;

const FLAGS = {
  audit: new Set(['json', 'quiet']),
  'check-request': new Set(['json']),
  rules: new Set(['json']),
};

const BOOL_FLAGS = new Set(['json', 'quiet', 'help', 'version']);

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h') { out.help = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        out[a.slice(2, eq)] = a.slice(eq + 1);
        continue;
      }
      const key = a.slice(2);
      if (BOOL_FLAGS.has(key)) { out[key] = true; continue; }
      const nxt = argv[i + 1];
      if (nxt !== undefined && !nxt.startsWith('--')) { out[key] = nxt; i += 1; } else out[key] = true;
      continue;
    }
    if (a.startsWith('-') && a !== '-') throw new UsageError(`不认识标志 ${a}`);
    out._.push(a);
  }
  return out;
}

function assertKnownFlags(cmd, args) {
  const allowed = FLAGS[cmd];
  if (!allowed) return;
  for (const k of Object.keys(args)) {
    if (k === '_' || k === 'help' || k === 'version') continue;
    if (!allowed.has(k)) {
      throw new UsageError(`子命令 ${cmd} 不认识标志 --${k}（可用：${[...allowed].map((x) => `--${x}`).join(' ') || '无'}）`);
    }
  }
}

function readJson(p) {
  let text;
  if (p === undefined || p === '-') {
    text = readFileSync(0, 'utf8');
  } else {
    try {
      text = readFileSync(p, 'utf8');
    } catch (e) {
      throw new UsageError(`读不到输入文件：${p}（${e.code ?? e.message}）`);
    }
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new UsageError(`输入不是合法 JSON：${e.message}`);
  }
}

export function main(argv) {
  try {
    const args = parseArgs(argv);
    const cmd = args._[0];

    if (args.version || cmd === 'version') {
      process.stdout.write(`reuseproof ${VERSION}\n`);
      process.exitCode = 0;
      return;
    }
    if (args.help || cmd === undefined || cmd === 'help') {
      process.stdout.write(USAGE);
      process.exitCode = (args.help || cmd === 'help') ? 0 : 2;
      return;
    }

    if (!FLAGS[cmd]) throw new UsageError(`未知子命令：${cmd}`);
    assertKnownFlags(cmd, args);

    if (cmd === 'rules') {
      process.stdout.write(args.json ? toJson({ rules: RULES }) : withExit(renderRules(), 0));
      process.exitCode = 0;
      return;
    }

    if (cmd === 'audit') {
      if (args._[1] === undefined) throw new UsageError('audit 需要第一个参数：策略文件路径（或 - 读 stdin）');
      const r = auditPolicy(readJson(args._[1]));
      process.stdout.write(args.json ? toJson(r) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));
      process.exitCode = r.exitCode;
      return;
    }

    if (cmd === 'check-request') {
      if (args._[1] === undefined) throw new UsageError('check-request 需要第一个参数：策略文件路径（或 - 读 stdin）');
      if (args._[2] === undefined) throw new UsageError('check-request 需要第二个参数：场景文件路径（或 - 读 stdin）');
      const info = checkRequest(readJson(args._[1]), readJson(args._[2]));
      process.stdout.write(args.json ? toJson(info) : withExit(renderCheckRequest(info), info.exitCode));
      process.exitCode = info.exitCode;
      return;
    }
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`用法错误：${e.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    if (e instanceof PolicyError) {
      process.stderr.write(`输入错误：${e.message}\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write(`内部错误：${e.stack ?? e.message}\n`);
    process.exitCode = 2;
  }
}
