// 门禁 5：确定性压测。同一条命令跑 3 轮，stdout + stderr + 退出码必须逐字节相同。
//
// 为什么这条门禁值得存在：
//   本工具的输出里没有时间戳、没有临时路径、没有哈希顺序 —— 这是设计出来的，不是碰巧的。
//   一旦有人在报告里加一个 `new Date()`、或者把 Map 的迭代顺序当排序用，
//   逐字节比对会立刻红，而不是等到某天 CI 里「偶发不一致」。
//
// 同时压库级 API：auditPolicy / checkRequest / render* 各跑两遍，投影必须相同。
// CLI 只是外壳，真正的确定性在库里；只测外壳会漏掉 Map 顺序这类问题。

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const BIN = join(ROOT, 'bin', 'reuseproof.mjs');
const ROUNDS = 3;

const EX = (p) => join(ROOT, 'examples', 'fixtures', p);
const ALL = readdirSync(join(ROOT, 'examples', 'fixtures')).filter((n) => n.endsWith('.json')).sort();
const POLICIES = ALL.filter((n) => !n.startsWith('scenario-'));
const VALID = POLICIES.filter((n) => n !== 'invalid-schema.json' && n !== 'invalid-enum.json');
const SCENARIOS = ALL.filter((n) => n.startsWith('scenario-'));

// 每条命令都是一次真实调用；参数里不带任何随机/时间量。
const COMMANDS = [
  { args: ['version'] },
  { args: ['--version'] },
  { args: ['help'] },
  { args: ['--help'] },
  { args: ['rules'] },
  { args: ['rules', '--json'] },
  ...POLICIES.map((f) => ({ args: ['audit', EX(f)] })),
  ...['sound.json', 'defaults.json', 'multi-bug.json', 'opaque-precedence.json', 'opaque-blocks-witness.json', 'vary-ignored.json']
    .map((f) => ({ args: ['audit', EX(f), '--json'] })),
  { args: ['audit', EX('sound.json'), '--quiet'] },
  { args: ['audit', EX('defaults.json'), '--quiet'] },
  { args: ['audit', EX('opaque-precedence.json'), '--quiet'] },
  { args: ['audit', EX('multi-bug.json'), '--quiet'] },
  // check-request：agree / diverge / unknown 三种决策都要走到
  ...SCENARIOS.filter((s) => s !== 'scenario-invalid.json').map((s) => ({ args: ['check-request', EX('sound.json'), EX(s)] })),
  { args: ['check-request', EX('request-max-age-ignored.json'), EX('scenario-request-max-age.json')] },
  { args: ['check-request', EX('request-no-cache-ignored.json'), EX('scenario-request-no-cache.json')] },
  { args: ['check-request', EX('request-max-stale-ignored.json'), EX('scenario-max-stale.json')] },
  { args: ['check-request', EX('directives-stale-always.json'), EX('scenario-max-stale.json')] },
  { args: ['check-request', EX('directives-stale-always.json'), EX('scenario-stale.json')] },
  { args: ['check-request', EX('vary-ignored.json'), EX('scenario-vary-mismatch.json')] },
  { args: ['check-request', EX('multi-bug.json'), EX('scenario-stale.json')] },
  { args: ['check-request', EX('freshness-expires-overrides-max-age.json'), EX('scenario-expires.json')] },
  { args: ['check-request', EX('opaque-vary.json'), EX('scenario-vary-mismatch.json')] },
  { args: ['check-request', EX('opaque-precedence.json'), EX('scenario-fresh.json')] },
  { args: ['check-request', EX('opaque-heuristic.json'), EX('scenario-heuristic.json')] },
  { args: ['check-request', EX('opaque-stale.json'), EX('scenario-stale.json')] },
  { args: ['check-request', EX('sound.json'), EX('scenario-fresh.json'), '--json'] },
  { args: ['check-request', EX('request-max-age-ignored.json'), EX('scenario-request-max-age.json'), '--json'] },
  { args: ['check-request', EX('opaque-vary.json'), EX('scenario-vary-mismatch.json'), '--json'] },
  // 失败路径也要稳定：未知子命令、读不到文件、未知标志、缺参数、非法 JSON、非法策略、非法场景
  { args: ['frobnicate'] },
  { args: ['audit', EX('no-such-file.json')] },
  { args: ['audit', EX('sound.json'), '--bogus'] },
  { args: ['rules', '--quiet'] },
  { args: ['audit'] },
  { args: ['check-request', EX('sound.json')] },
  { args: ['check-request'] },
  { args: ['check-request', EX('sound.json'), EX('no-such-scenario.json')] },
  { args: ['check-request', EX('invalid-schema.json'), EX('scenario-fresh.json')] },
  { args: ['check-request', EX('sound.json'), EX('scenario-invalid.json')] },
  { args: ['audit', '-'], input: '{not json' },
  { args: ['audit', '-'], input: JSON.stringify({ schema: 'nope' }) },
  { args: ['audit', '-'], input: readFileSync(EX('sound.json'), 'utf8') },
  { args: ['check-request', '-', EX('scenario-request-max-age.json')], input: readFileSync(EX('request-max-age-ignored.json'), 'utf8') },
  { args: ['check-request', EX('sound.json'), '-'], input: readFileSync(EX('scenario-fresh.json'), 'utf8') },
];

function once(args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: opts.cwd || ROOT,
    encoding: 'utf8',
    env,
    input: opts.input,
    maxBuffer: 32 * 1024 * 1024,
  });
  // 退出码单独编码，避免「输出相同但退出码不同」被判成一致
  return `exit=${r.status}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`;
}

function firstDiff(a, b) {
  const la = a.split('\n');
  const lb = b.split('\n');
  for (let i = 0; i < Math.max(la.length, lb.length); i += 1) {
    if (la[i] !== lb[i]) {
      return { line: i + 1, a: la[i] ?? '(缺行)', b: lb[i] ?? '(缺行)' };
    }
  }
  return null;
}

function main() {
  const problems = [];
  let compared = 0;

  for (const { args, input } of COMMANDS) {
    const label = `reuseproof ${args.join(' ')}`;
    const runs = [];
    for (let i = 0; i < ROUNDS; i += 1) runs.push(once(args, { input }));
    for (let i = 1; i < ROUNDS; i += 1) {
      compared += 1;
      if (runs[i] !== runs[0]) {
        const d = firstDiff(runs[0], runs[i]);
        problems.push(
          `${label}\n    第 1 轮与第 ${i + 1} 轮不同（第 ${d ? d.line : '?'} 行）\n    第 1 轮：${JSON.stringify(d ? d.a : '')}\n    第 ${i + 1} 轮：${JSON.stringify(d ? d.b : '')}`,
        );
      }
    }
    if (runs[0].startsWith('exit=null')) problems.push(`${label} 没有正常退出（进程被信号终止）`);
  }

  return { problems, compared, commands: COMMANDS.length };
}

async function libraryChecks() {
  const problems = [];
  const {
    auditPolicy, checkRequest, renderAudit, renderCheckRequest, renderRules, toJson, withExit,
  } = await import(join(ROOT, 'src', 'index.mjs'));

  const load = (name) => JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));

  const projectAudit = (r) => JSON.stringify({
    schema: r.schema,
    name: r.name,
    verdict: r.verdict,
    exitCode: r.exitCode,
    policy: r.policy,
    proof: r.proof,
    findings: r.findings.map((f) => [f.code, f.severity, f.subject, f.witness ?? null, f.message]),
    counts: r.counts,
    search: r.search,
    text: withExit(renderAudit(r), r.exitCode),
    quiet: withExit(renderAudit(r, { quiet: true }), r.exitCode),
    json: toJson(r),
  });
  for (const name of VALID) {
    const raw = load(name);
    if (projectAudit(auditPolicy(raw)) !== projectAudit(auditPolicy(raw))) {
      problems.push(`auditPolicy(${name}) 两次调用给出不同的投影`);
    }
  }

  const projectCheck = (info) => JSON.stringify({
    ...info, text: withExit(renderCheckRequest(info), info.exitCode),
  });
  for (const [fx, sc] of [
    ['sound.json', 'scenario-fresh.json'],
    ['sound.json', 'scenario-stale.json'],
    ['request-max-age-ignored.json', 'scenario-request-max-age.json'],
    ['request-no-cache-ignored.json', 'scenario-request-no-cache.json'],
    ['request-max-stale-ignored.json', 'scenario-max-stale.json'],
    ['vary-ignored.json', 'scenario-vary-mismatch.json'],
    ['freshness-expires-overrides-max-age.json', 'scenario-expires.json'],
    ['opaque-vary.json', 'scenario-vary-mismatch.json'],
    ['opaque-precedence.json', 'scenario-fresh.json'],
  ]) {
    const raw = load(fx);
    const scn = load(sc);
    if (projectCheck(checkRequest(raw, scn)) !== projectCheck(checkRequest(raw, scn))) {
      problems.push(`checkRequest(${fx}, ${sc}) 两次调用给出不同的投影`);
    }
  }

  if (renderRules() !== renderRules()) problems.push('renderRules() 两次调用给出不同的文本');
  const r = auditPolicy(load('defaults.json'));
  if (renderAudit(r) !== renderAudit(r)) problems.push('renderAudit() 两次调用给出不同的文本');
  if (renderAudit(r, { quiet: true }) !== renderAudit(r, { quiet: true })) problems.push('renderAudit(quiet) 两次调用给出不同的文本');
  if (toJson(r) !== toJson(r)) problems.push('toJson() 两次调用给出不同的文本');
  if (withExit('x', 3) !== withExit('x', 3)) problems.push('withExit() 两次调用给出不同的文本');

  return { problems, checks: 8 };
}

// 受控实验：证明这道门禁不是「只会亮绿灯的机器」。
//   1) 比对器自测 —— 只差 stdout 一行 / 只差退出码 / 完全相同，三种合成对必须给出正确判决；
//   2) 环境扰动 —— 同一条命令换 cwd 与 TMPDIR，输出必须一字不差
//      （否则说明报告里混进了临时路径，而那正是「换台机器就不一样」的根源）。
function controlledExperiment() {
  const problems = [];
  const base = 'exit=0\n--- stdout ---\nA\n--- stderr ---\n';
  const synthetic = [
    { name: '只差 stdout 一行', text: 'exit=0\n--- stdout ---\nB\n--- stderr ---\n', differ: true },
    { name: '只差退出码', text: 'exit=1\n--- stdout ---\nA\n--- stderr ---\n', differ: true },
    { name: '完全相同', text: base, differ: false },
  ];
  for (const c of synthetic) {
    const differ = c.text !== base;
    if (differ !== c.differ) problems.push(`比对器自测失败（${c.name}）：期望判为不同=${c.differ}，实得 ${differ}`);
    if (differ && firstDiff(base, c.text) === null) problems.push(`比对器自测失败（${c.name}）：判为不同却说不出第一个不同行`);
  }

  const args = ['audit', EX('defaults.json')];
  const tmp = mkdtempSync(join(tmpdir(), 'reuseproof-stress-'));
  try {
    const here = once(args);
    const elsewhere = once(args, { cwd: tmp, env: { TMPDIR: tmp } });
    if (here !== elsewhere) {
      const d = firstDiff(here, elsewhere);
      problems.push(`换 cwd/TMPDIR 后输出变了（第 ${d ? d.line : '?'} 行）：${JSON.stringify(d ? d.a : '')} → ${JSON.stringify(d ? d.b : '')}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return { problems, checks: synthetic.length + 1 };
}

const cli = main();
const lib = await libraryChecks();
const ctrl = controlledExperiment();
const problems = [...cli.problems, ...lib.problems, ...ctrl.problems];

if (problems.length === 0) {
  console.log(
    `${cli.commands} 条命令 × ${ROUNDS} 轮逐字节相同（比对 ${cli.compared} 次）· 库级重跑 ${lib.checks} 项一致 · 受控实验 ${ctrl.checks} 项通过（比对器会红，换 cwd/TMPDIR 不变）`,
  );
  console.log('退出码 0');
  process.exitCode = 0;
} else {
  for (const p of problems) console.log(`问题 ${p}`);
  console.log(`问题 ${problems.length} 条`);
  console.log('退出码 1');
  process.exitCode = 1;
}
