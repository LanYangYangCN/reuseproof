import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BIN = join(ROOT, 'bin', 'reuseproof.mjs');
const EX = (name) => join(ROOT, 'examples', 'fixtures', name);
const RAW = (name) => readFileSync(EX(name), 'utf8');

function run(args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8', input: opts.input, env, maxBuffer: 16 * 1024 * 1024 });
}

test('--version 与 version 子命令输出版本号并退出 0', () => {
  for (const args of [['--version'], ['version']]) {
    const r = run(args);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, 'reuseproof 0.1.0\n');
    assert.equal(r.stderr, '');
  }
});

test('--help 退出 0 并打印用法；无参数退出 2 并打印同一用法', () => {
  const h = run(['--help']);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /用法：/);
  assert.match(h.stdout, /check-request <policy\.json\|-> <scenario\.json\|->/);
  const none = run([]);
  assert.equal(none.status, 2);
  assert.match(none.stdout, /用法：/);
});

test('rules 打印 34 条规则 7 层；--json 输出纯 JSON', () => {
  const r = run(['rules']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /规则表（34 条 \/ 7 层）/);
  assert.match(r.stdout, /退出码 0\n$/);
  const j = run(['rules', '--json']);
  assert.equal(j.status, 0);
  const parsed = JSON.parse(j.stdout);
  assert.equal(parsed.version, '0.1.0');
  assert.equal(parsed.rules.length, 34);
});

test('audit sound 退出 0，最后一行是退出码 0', () => {
  const r = run(['audit', EX('sound.json')]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /结论 sound —— /);
  assert.equal(r.stdout.trimEnd().split('\n').pop(), '退出码 0');
  assert.equal(r.stderr, '');
});

test('audit 缺陷策略退出 1，opaque 策略退出 3', () => {
  const bug = run(['audit', EX('freshness-expires-overrides-max-age.json')]);
  assert.equal(bug.status, 1);
  assert.match(bug.stdout, /\[critical\] RP110/);
  assert.equal(bug.stdout.trimEnd().split('\n').pop(), '退出码 1');
  const opaque = run(['audit', EX('opaque-precedence.json')]);
  assert.equal(opaque.status, 3);
  assert.match(opaque.stdout, /\[unproven\] RP160/);
  assert.equal(opaque.stdout.trimEnd().split('\n').pop(), '退出码 3');
});

test('audit --json 输出纯 JSON（退出码在 exitCode 字段，无「退出码」文本）', () => {
  const r = run(['audit', EX('freshness-expires-overrides-max-age.json'), '--json']);
  assert.equal(r.status, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.exitCode, 1);
  assert.equal(parsed.verdict, 'flawed');
  assert.equal(parsed.findings[0].code, 'RP110');
  assert.ok(!r.stdout.includes('退出码'));
});

test('audit --quiet 只输出 verdict 与退出码行', () => {
  const r = run(['audit', EX('freshness-expires-overrides-max-age.json'), '--quiet']);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'flawed\n退出码 1\n');
});

test('audit 非法策略退出 2，stderr 给出输入错误', () => {
  for (const file of ['invalid-schema.json', 'invalid-enum.json']) {
    const r = run(['audit', EX(file)]);
    assert.equal(r.status, 2, file);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^输入错误：/);
  }
});

test('用法错误：未知子命令 / 未知标志 / 缺参数 / 读不到文件 / 非法 JSON 都退出 2', () => {
  const cases = [
    [['frobnicate'], /未知子命令：frobnicate/],
    [['audit', EX('sound.json'), '--bogus'], /不认识标志 --bogus/],
    [['rules', '--quiet'], /不认识标志 --quiet/],
    [['audit'], /audit 需要第一个参数/],
    [['check-request', EX('sound.json')], /check-request 需要第二个参数/],
    [['audit', EX('no-such-file.json')], /读不到输入文件/],
  ];
  for (const [args, re] of cases) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, re, args.join(' '));
    assert.match(r.stderr, /用法错误：/);
  }
  const bad = run(['audit', '-'], { input: '{not json' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /输入不是合法 JSON/);
});

test('stdin（-）可作为策略与场景输入', () => {
  const r = run(['audit', '-'], { input: RAW('sound.json') });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /结论 sound/);
  const c = run(['check-request', '-', EX('scenario-fresh.json')], { input: RAW('sound.json') });
  assert.equal(c.status, 0);
  assert.match(c.stdout, /结论 agree/);
});

test('check-request：agree / diverge / unknown 三种退出码与输出', () => {
  const agree = run(['check-request', EX('sound.json'), EX('scenario-fresh.json')]);
  assert.equal(agree.status, 0);
  assert.match(agree.stdout, /结论 agree —— /);
  assert.equal(agree.stdout.trimEnd().split('\n').pop(), '退出码 0');

  const diverge = run(['check-request', EX('request-max-age-ignored.json'), EX('scenario-request-max-age.json')]);
  assert.equal(diverge.status, 1);
  assert.match(diverge.stdout, /结论 diverge（RP141） —— /);
  assert.equal(diverge.stdout.trimEnd().split('\n').pop(), '退出码 1');

  const unknown = run(['check-request', EX('opaque-vary.json'), EX('scenario-vary-mismatch.json')]);
  assert.equal(unknown.status, 3);
  assert.match(unknown.stdout, /结论 unknown（RP160） —— /);
  assert.equal(unknown.stdout.trimEnd().split('\n').pop(), '退出码 3');
});

test('check-request --json 与非法场景退出 2', () => {
  const j = run(['check-request', EX('request-max-age-ignored.json'), EX('scenario-request-max-age.json'), '--json']);
  assert.equal(j.status, 1);
  const parsed = JSON.parse(j.stdout);
  assert.equal(parsed.decision, 'diverge');
  assert.equal(parsed.code, 'RP141');
  assert.equal(parsed.exitCode, 1);

  const bad = run(['check-request', EX('sound.json'), EX('scenario-invalid.json')]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /输入错误：场景不合法：/);

  const badPolicy = run(['check-request', EX('invalid-schema.json'), EX('scenario-fresh.json')]);
  assert.equal(badPolicy.status, 2);
  assert.match(badPolicy.stderr, /输入错误：schema 必须是/);
});
