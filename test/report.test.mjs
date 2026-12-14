import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  screenText, show, withExit, renderAudit, renderCheckRequest, renderRules, toJson,
  auditPolicy, checkRequest, RULES, LAYERS, VERSION,
} from '../src/index.mjs';

const FIX = (name) => JSON.parse(readFileSync(new URL(`../examples/fixtures/${name}`, import.meta.url), 'utf8'));

test('screenText 把控制字符转成可见转义', () => {
  assert.equal(screenText('a\rb\nc\td'), 'a\\rb\\nc\\td');
  assert.equal(screenText('x\u0000y\u007fz\u0085'), 'x\\u0000y\\u007Fz\\u0085');
  assert.equal(screenText('中文 · 正常'), '中文 · 正常');
});

test('show 先 JSON 转义再转义 C1 控制字符', () => {
  assert.equal(show('a"b'), '"a\\"b"');
  assert.equal(show('a\u0085b'), '"a\\u0085b"');
});

test('withExit 保证最后一行是退出码 N 且不重复换行', () => {
  assert.equal(withExit('结论 sound', 0), '结论 sound\n退出码 0\n');
  assert.equal(withExit('结论 sound\n', 3), '结论 sound\n退出码 3\n');
});

test('renderAudit：quiet 只输出 verdict；正常输出含版本、策略、结构证明、发现、见证、结论', () => {
  const r = auditPolicy(FIX('freshness-expires-overrides-max-age.json'));
  assert.equal(renderAudit(r, { quiet: true }), 'flawed\n');
  const text = renderAudit(r);
  assert.match(text, new RegExp(`^reuseproof ${VERSION.replace(/\./g, '\\.')} · HTTP 缓存复用判定策略审计`));
  assert.match(text, /策略 freshness\.precedence=expires-max-age/);
  assert.match(text, /结构证明 flawed（32 条义务：违反 1 · 满足/);
  assert.match(text, /\[critical\] RP110/);
  assert.match(text, /见证 1 条（divergence 1/);
  assert.match(text, /见证搜索 51 个场景：分歧 3 个（策略更宽松 2 · 策略更保守 1）/);
  assert.match(text, /结论 flawed —— /);
  assert.ok(!text.includes('退出码'), '渲染函数不追加退出码行（由 CLI 统一追加）');
});

test('renderAudit：策略名里的换行被转义上屏', () => {
  const r = auditPolicy({ schema: 'reuseproof.policy.v1', name: 'evil\nname' });
  const text = renderAudit(r);
  assert.match(text, /策略 evil\\nname/);
  assert.ok(!text.includes('evil\nname'));
});

test('renderAudit：unproven 输出包含 RP160 与 opaque 列表', () => {
  const r = auditPolicy(FIX('opaque-vary.json'));
  const text = renderAudit(r);
  assert.match(text, /opaque vary\.match/);
  assert.match(text, /\[unproven\] RP160/);
  assert.match(text, /结论 unproven —— /);
});

test('renderCheckRequest 输出场景、步骤、参考判定与结论', () => {
  const info = checkRequest(FIX('request-max-age-ignored.json'), FIX('scenario-request-max-age.json'));
  const text = renderCheckRequest(info);
  assert.match(text, /单个场景的复用判定对照/);
  assert.match(text, /策略 request\.maxAge=ignore/);
  assert.match(text, /已存响应 200 · 头 cache-control: max-age=600/);
  assert.match(text, /策略判定 reuse（fresh）· currentAge=100 freshnessLifetime=600 source=max-age/);
  assert.match(text, /\[pass  \] request-max-age/);
  assert.match(text, /RFC 9111 参考 revalidate（request-max-age）/);
  assert.match(text, /结论 diverge（RP141）/);
});

test('renderRules 列出全部规则与分层标题', () => {
  const text = renderRules();
  assert.match(text, new RegExp(`规则表（${RULES.length} 条 / ${LAYERS.length} 层）`));
  for (const layer of LAYERS) assert.ok(text.includes(`[${layer}]`), layer);
  for (const code of ['RP101', 'RP110', 'RP125', 'RP161']) assert.ok(text.includes(code), code);
});

test('toJson 输出纯 JSON，带 version 且退出码在 exitCode 字段', () => {
  const r = auditPolicy(FIX('sound.json'));
  const text = toJson(r);
  assert.ok(text.endsWith('\n'));
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, VERSION);
  assert.equal(parsed.exitCode, 0);
  assert.equal(parsed.verdict, 'sound');
  assert.ok(!text.includes('退出码'));
});
