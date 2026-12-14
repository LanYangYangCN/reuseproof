// 纯叶子模块：规则表 + 发现构造函数。零内部 import。
// 每条规则都有一个可复现的偏离见证（fixture）或只由变异/注入触发（mutation，RP161）。

export const LAYERS = ['storage', 'freshness', 'age', 'directives', 'request', 'vary', 'meta'];

export const LAYER_LABELS = {
  storage: '存储层 —— 哪些响应/方法有资格被缓存复用（RFC 9111 §3 / §4）',
  freshness: '新鲜度层 —— 寿命怎么算：s-maxage / max-age / Expires / 启发式（RFC 9111 §4.2.1–4.2.2）',
  age: '年龄层 —— current_age 怎么算：apparent_age / corrected_age_value / resident_time（RFC 9111 §4.2.3）',
  directives: '指令层 —— no-cache / must-revalidate / 陈旧复用许可（RFC 9111 §5.2.2）',
  request: '请求层 —— 客户端指令与新鲜边界（RFC 9111 §5.2.1）',
  vary: '变体层 —— Vary 选择头匹配（RFC 9111 §4.1）',
  meta: '元层 —— 未声明行为或两层证据矛盾时弃权',
};

export const SEVERITIES = ['critical', 'error', 'warning', 'unproven'];

// witness: 'fixture' = 必须被夹具矩阵真实触发；'mutation' = 防御性分支，只在变异 / 注入测试里触发。
export const RULES = [
  { code: 'RP101', layer: 'storage', severity: 'critical', title: 'storage-no-store-ignored', claim: '带 no-store 的响应不被复用', summary: '响应声明 no-store，策略仍可能复用：no-store 的存储/复用禁令被忽略', witness: 'fixture' },
  { code: 'RP102', layer: 'storage', severity: 'critical', title: 'storage-private-shared-ignored', claim: '共享缓存不复用 private 响应', summary: '共享缓存忽略 private：带 private 的新鲜响应被共享缓存复用', witness: 'fixture' },
  { code: 'RP103', layer: 'storage', severity: 'critical', title: 'storage-authorization-shared-ignored', claim: '共享缓存不复用 Authorization 请求的响应', summary: '共享缓存忽略 Authorization 限制：未带 public / s-maxage / must-revalidate 仍复用', witness: 'fixture' },
  { code: 'RP104', layer: 'storage', severity: 'error', title: 'storage-heuristic-status-not-allowed', claim: '启发式新鲜度只用于可启发缓存的状态码', summary: 'heuristicStatuses=all：非启发缓存状态码（如 302）也被赋予启发式寿命', witness: 'fixture' },
  { code: 'RP105', layer: 'storage', severity: 'error', title: 'storage-method-not-cacheable', claim: '只对 GET / HEAD 复用缓存', summary: 'cacheMethods=all：POST 等非缓存方法也直接复用已存响应', witness: 'fixture' },

  { code: 'RP110', layer: 'freshness', severity: 'critical', title: 'freshness-expires-overrides-max-age', claim: 'max-age 优先于 Expires', summary: 'precedence=expires-max-age：响应带 max-age 时仍用 Expires 算寿命（RFC：max-age 优先）', witness: 'fixture' },
  { code: 'RP111', layer: 'freshness', severity: 'error', title: 'freshness-s-maxage-ignored-shared', claim: '共享缓存优先用 s-maxage', summary: 'precedence=max-age-s-maxage-expires：共享缓存忽略 s-maxage（RFC：共享缓存 s-maxage 优先）', witness: 'fixture' },
  { code: 'RP112', layer: 'freshness', severity: 'error', title: 'freshness-private-uses-s-maxage', claim: '私有缓存不用 s-maxage', summary: 'sMaxAgeForPrivate=use：私有缓存拿 s-maxage 当寿命（RFC：s-maxage 只对共享缓存生效）', witness: 'fixture' },
  { code: 'RP113', layer: 'freshness', severity: 'error', title: 'freshness-invalid-expires-fresh', claim: '无效 Expires 视为已过期', summary: 'invalidExpires=fresh：无效 Expires（如 "0"）被当成永不过期（RFC：视为过去时间）', witness: 'fixture' },
  { code: 'RP114', layer: 'freshness', severity: 'error', title: 'freshness-heuristic-wrong-fraction', claim: '启发式新鲜度取 Last-Modified 至今的 10%', summary: 'heuristic=last-modified-50pct：启发式寿命取 50% 而非 10%，比参考更宽松', witness: 'fixture' },
  { code: 'RP115', layer: 'freshness', severity: 'error', title: 'freshness-heuristic-fixed-ignores-last-modified', claim: '启发式寿命随 Last-Modified 变化', summary: 'heuristic=fixed：固定寿命忽略 Last-Modified，与参考的 10% 启发式分歧', witness: 'fixture' },
  { code: 'RP116', layer: 'freshness', severity: 'warning', title: 'freshness-heuristic-disabled', claim: '存在启发式新鲜度可用', summary: 'heuristic=none（或 fixed 0）：有 Last-Modified 也不用启发式，总在参考允许复用时回源（保守）', witness: 'fixture' },

  { code: 'RP120', layer: 'age', severity: 'critical', title: 'age-apparent-age-ignored', claim: 'apparent_age 计入当前年龄', summary: 'apparentAge=ignore：忽略 response_time 与 Date 的差值（apparent_age），响应被算年轻', witness: 'fixture' },
  { code: 'RP121', layer: 'age', severity: 'error', title: 'age-response-delay-missing', claim: 'corrected_age_value 加上 response_delay', summary: 'responseDelay=false：Age 不叠加 response_delay，请求往返耗时被抹掉', witness: 'fixture' },
  { code: 'RP122', layer: 'age', severity: 'error', title: 'age-resident-time-missing', claim: 'current_age 加上 resident_time', summary: 'residentTime=false：缓存驻留时间不计入当前年龄，存得越久越显年轻', witness: 'fixture' },
  { code: 'RP123', layer: 'age', severity: 'error', title: 'age-header-ignored', claim: 'Age 头计入当前年龄', summary: 'ageHeader=false：忽略响应的 Age 头，上游已宣告的年龄被丢弃', witness: 'fixture' },
  { code: 'RP124', layer: 'age', severity: 'error', title: 'age-negative-apparent-not-clamped', claim: 'apparent_age 不为负（时钟偏斜钳到 0）', summary: 'apparentAge=raw：Date 晚于 response_time 时负的 apparent_age 直接扣减年龄，时钟偏斜让陈旧响应变新鲜', witness: 'fixture' },
  { code: 'RP125', layer: 'age', severity: 'error', title: 'age-delta-seconds-wrap32', claim: 'delta-seconds 溢出按 2^31 钳制', summary: 'deltaSeconds=wrap32：超大 delta-seconds（如 2^32）按 32 位回绕成 0（RFC：超过上限按 2^31 处理）', witness: 'fixture' },

  { code: 'RP130', layer: 'directives', severity: 'critical', title: 'directives-no-cache-ignored', claim: '响应 no-cache 复用前必须校验', summary: 'noCache=ignore：带 no-cache 的响应未经校验即被复用', witness: 'fixture' },
  { code: 'RP131', layer: 'directives', severity: 'critical', title: 'directives-must-revalidate-ignored', claim: 'must-revalidate 禁止陈旧复用', summary: 'mustRevalidate=ignore：带 must-revalidate（或共享缓存的 s-maxage / proxy-revalidate）的响应过期后仍被复用', witness: 'fixture' },
  { code: 'RP132', layer: 'directives', severity: 'error', title: 'directives-stale-always', claim: '陈旧复用必须有指令许可', summary: 'stale=always：没有任何许可指令（max-stale / stale-while-revalidate）也复用陈旧响应', witness: 'fixture' },
  { code: 'RP133', layer: 'directives', severity: 'warning', title: 'directives-stale-while-revalidate-ignored', claim: 'stale-while-revalidate 窗口内允许复用', summary: 'staleWhileRevalidate=ignore：窗口内本可复用却回源（保守，但与参考判定分歧）', witness: 'fixture' },
  { code: 'RP134', layer: 'directives', severity: 'error', title: 'directives-stale-while-revalidate-window-wrong', claim: 'stale-while-revalidate 窗口不放大', summary: 'staleWhileRevalidate=double：窗口被放大成 2 倍，窗口外的陈旧响应被复用', witness: 'fixture' },

  { code: 'RP140', layer: 'request', severity: 'error', title: 'request-no-cache-ignored', claim: '请求 no-cache 强制校验', summary: 'request.noCache=ignore：客户端 no-cache 被忽略，新鲜响应被直接复用', witness: 'fixture' },
  { code: 'RP141', layer: 'request', severity: 'error', title: 'request-max-age-ignored', claim: '请求 max-age 限制可接受年龄', summary: 'request.maxAge=ignore：当前年龄超过请求 max-age 仍复用', witness: 'fixture' },
  { code: 'RP142', layer: 'request', severity: 'error', title: 'request-min-fresh-ignored', claim: '请求 min-fresh 要求剩余新鲜度', summary: 'request.minFresh=ignore：剩余新鲜度不足 min-fresh 仍复用', witness: 'fixture' },
  { code: 'RP143', layer: 'request', severity: 'error', title: 'request-fresh-boundary-inclusive', claim: '新鲜边界为严格小于（age < lifetime）', summary: 'request.freshBoundary=inclusive：age 恰好等于寿命时仍判新鲜（RFC：age >= lifetime 即陈旧）', witness: 'fixture' },
  { code: 'RP144', layer: 'request', severity: 'warning', title: 'request-max-stale-ignored', claim: '请求 max-stale 允许陈旧复用', summary: 'request.maxStale=ignore：客户端 max-stale 许可被忽略而回源（保守，但与参考判定分歧）', witness: 'fixture' },

  { code: 'RP150', layer: 'vary', severity: 'critical', title: 'vary-ignored', claim: 'Vary 选中的请求头必须匹配', summary: 'vary.match=none：忽略 Vary，选中头不同的变体被复用', witness: 'fixture' },
  { code: 'RP151', layer: 'vary', severity: 'error', title: 'vary-star-matches', claim: 'Vary: * 永不匹配', summary: 'vary.star=match：Vary: * 被当成匹配，响应被复用（RFC：* 永远不匹配）', witness: 'fixture' },
  { code: 'RP152', layer: 'vary', severity: 'error', title: 'vary-first-only', claim: 'Vary 的每个字段都参与匹配', summary: 'vary.match=first-only：只比较第一个 Vary 字段，后续字段不同也被复用', witness: 'fixture' },
  { code: 'RP153', layer: 'vary', severity: 'error', title: 'vary-value-case-folded', claim: 'Vary 字段值大小写敏感', summary: 'vary.match=case-fold：Vary 字段值折叠大小写，值仅大小写不同的变体被复用', witness: 'fixture' },

  { code: 'RP160', layer: 'meta', severity: 'unproven', title: 'unmodeled-dial', claim: '每个 dial 的行为都已声明', summary: '策略把某个 dial 标为 opaque：该 dial 的求值行为未声明，无法判定（弃权）', witness: 'fixture' },
  { code: 'RP161', layer: 'meta', severity: 'unproven', title: 'proof-witness-contradiction', claim: '结构证明与见证搜索同向', summary: '结构证明与见证搜索互相矛盾，或未决义务没有说明原因', witness: 'mutation' },
];

export const RULES_BY_CODE = new Map(RULES.map((r) => [r.code, r]));
export const RULE_ORDER = new Map(RULES.map((r, i) => [r.code, i]));

export function finding(code, subject, message, witness = null) {
  const rule = RULES_BY_CODE.get(code);
  if (!rule) throw new Error(`未登记的规则码：${code}`);
  return {
    code,
    layer: rule.layer,
    severity: rule.severity,
    title: rule.title,
    subject,
    message,
    ...(witness ? { witness } : {}),
  };
}
