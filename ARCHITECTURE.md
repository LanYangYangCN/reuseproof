# reuseproof 架构

## 一句话

`reuseproof` 不替你实现 HTTP 缓存、不代理真实请求、不改策略文件。它只回答一个问题：
**这份被声明的 HTTP 缓存复用判定策略（RFC 9111），每个 dial 是否与 RFC 参考一致？不一致，给出一个可复现的偏离见证。**
如果策略把某个 dial 声明为 `opaque`（行为未声明），它弃权（`unproven`），不猜标准行为。

## 判什么 / 不判什么

- **判**：给定一份策略 `reuseproof.policy.v1`（一组 dial：存储资格、新鲜度来源与优先级、年龄计算、响应/请求指令、Vary 匹配），
  输出三值结论之一（`sound` / `flawed` / `unproven`）；给出结构证明义务（32 条）、发现列表与具体见证
  （`divergence` / `unmodeled` / `proof-contradiction`）；支持对单个场景做「策略会怎么判、与 RFC 9111 参考是否一致」的对照（`check-request`）。
- **不判**：不实现缓存存储、不验证真实网络时序、不检查缓存键以外的其它行为；不声称见证搜索覆盖全部输入
  （见证搜索是 51 个固定场景的有限探针集合，`sound` 由结构证明与交叉核对负责）；不把「策略没有声明」的 dial 猜成标准行为 ——
  未声明即 `opaque` → `unproven` 弃权。

## 策略 dial（`src/policy.mjs`）

策略就是审计对象。缺省值即 RFC 9111 的标准语义；每一个非标准取值都是一条「被声明的偏离」：

| 字段 | 取值 | 缺省 | 含义 |
|---|---|---|---|
| `schema` | `reuseproof.policy.v1` | 必填 | 版本标识；不匹配 → `PolicyError`（退出 2） |
| `cache` | `shared` / `private` | `shared` | 缓存类型：`s-maxage`、`private`、`Authorization`、`must-revalidate` 的共享语义都依赖它 |
| `storage.noStore` | `obey` / `ignore` | `obey` | 是否遵守响应 `no-store`（RP101） |
| `storage.private` | `obey` / `ignore` | `obey` | 共享缓存是否拒绝 `private` 响应（RP102） |
| `storage.authorization` | `obey` / `ignore` | `obey` | 共享缓存是否拒绝带 `Authorization` 请求的响应（RP103） |
| `storage.heuristicStatuses` | `rfc` / `all` | `rfc` | 启发式新鲜度是否只用于可启发缓存状态码（RP104） |
| `storage.cacheMethods` | `rfc` / `all` | `rfc` | 是否只对 GET / HEAD 复用（RP105） |
| `freshness.precedence` | `s-maxage-max-age-expires` / `max-age-s-maxage-expires` / `expires-max-age` / `opaque` | `s-maxage-max-age-expires` | 新鲜度来源优先级（RP110 / RP111） |
| `freshness.sMaxAgeForPrivate` | `ignore` / `use` | `ignore` | 私有缓存是否拿 `s-maxage` 当寿命（RP112） |
| `freshness.invalidExpires` | `stale` / `fresh` | `stale` | 无效 `Expires` 视为已过期还是永不过期（RP113） |
| `freshness.heuristic` | `last-modified-10pct` / `last-modified-50pct` / `fixed` / `none` / `opaque` | `last-modified-10pct` | 启发式新鲜度策略（RP114 / RP115 / RP116） |
| `freshness.heuristicFixedSeconds` | 非负整数 | `3600` | `heuristic=fixed` 时的固定寿命（秒） |
| `age.apparentAge` | `clamp-zero` / `ignore` / `raw` / `opaque` | `clamp-zero` | `apparent_age` 的算法（RP120 / RP124） |
| `age.responseDelay` | 布尔 | `true` | `corrected_age_value` 是否叠加 `response_delay`（RP121） |
| `age.residentTime` | 布尔 | `true` | `current_age` 是否计入 `resident_time`（RP122） |
| `age.ageHeader` | 布尔 | `true` | 是否计入响应的 `Age` 头（RP123） |
| `age.deltaSeconds` | `clamp` / `wrap32` | `clamp` | delta-seconds 溢出按 2^31 钳制还是按 32 位回绕（RP125） |
| `directives.noCache` | `revalidate` / `ignore` | `revalidate` | 响应 `no-cache` 是否强制校验（RP130） |
| `directives.mustRevalidate` | `obey` / `ignore` | `obey` | `must-revalidate` / 共享缓存的 `s-maxage` / `proxy-revalidate` 是否禁止陈旧复用（RP131） |
| `directives.stale` | `only-when-allowed` / `always` / `opaque` | `only-when-allowed` | 陈旧复用是否必须有许可指令（RP132） |
| `directives.staleWhileRevalidate` | `honor` / `ignore` / `double` | `honor` | `stale-while-revalidate` 窗口是否兑现、是否放大（RP133 / RP134） |
| `request.noCache` | `revalidate` / `ignore` | `revalidate` | 请求 `no-cache` 是否强制校验（RP140） |
| `request.maxAge` | `obey` / `ignore` | `obey` | 请求 `max-age` 是否限制可接受年龄（RP141） |
| `request.minFresh` | `obey` / `ignore` | `obey` | 请求 `min-fresh` 是否要求剩余新鲜度（RP142） |
| `request.maxStale` | `honor` / `ignore` | `honor` | 请求 `max-stale` 许可是否兑现（RP144） |
| `request.freshBoundary` | `strict` / `inclusive` | `strict` | 新鲜边界是 `age < lifetime` 还是 `age <= lifetime`（RP143） |
| `vary.match` | `all` / `none` / `first-only` / `case-fold` / `opaque` | `all` | Vary 字段比较规则（RP150 / RP152 / RP153） |
| `vary.star` | `never` / `match` | `never` | `Vary: *` 是否永不匹配（RP151） |

未知字段、非法枚举、类型不符、`heuristicFixedSeconds` 非非负整数一律 `PolicyError`，不静默回落缺省值。

## 两条独立证据 + 交叉核对

| 路径 | 怎么做 | 用途 |
|---|---|---|
| `provePolicy`（结构证明，`src/proof.mjs`） | **不生成场景、不 import 求值器 / 参考实现 / 见证**，只从 dial 推导每条规则义务是否被违反（32 条义务） | 给出 sound 的依据；被 opaque dial 阻断的义务记为 `unproven` |
| `collectWitnesses`（见证搜索，`src/witness.mjs`） | 在 51 个固定场景上**同时**问策略求值器与 RFC 参考求值器；只有两者都给出确定结论且判定不同才记为分歧 | 找到就给出可复现的场景；找不到不代表 sound |
| `crossCheck`（`src/audit.mjs`） | 两层证据必须同向，否则发 `RP161`（`unproven`）弃权 | 防止「证明说 sound 却有分歧见证」这类自相矛盾 |

`auditPolicy` 对每条 `violated` 义务调用 `buildWitness(code, policy)` 生成最小场景，实跑两个求值器核对：
只有真的复现预期分歧才发对应规则的 `divergence` 发现；求值被 opaque dial 阻断（`unknown`）则把该义务降级为 `unproven`；
预期没复现则降级并追加 `RP161 proof:witness-mismatch`。

`crossCheck` 的三条判据：

- 证明说 `sound`，见证搜索却找到了分歧 → `RP161 proof:witness-mismatch`；
- 证明说 `flawed`，却没有任何确认发现（`RP160` / `RP161` 以外） → `RP161 proof:missing-witness`；
- 证明说 `unproven`，却没有任何 `RP160` / `RP161` 说明原因 → `RP161 proof:no-reason`。

**口径说明**：`proof.status` 只关于 32 条证明义务。`RP160` 是「策略声明了模型外行为」的弃权说明，
`RP161` 是两层证据矛盾的自检，两者都不是 `divergence` 见证，不计入 `counts.witnesses`。

`proof.mjs` 只依赖 `rules` / `policy` / `verdict`，**不 import `evaluate` / `reference` / `witness`**；这条边界由分层表断言。

## 依赖分层（`scripts/check-rules-sync.mjs` 解析此表并逐条断言 import 方向）

| 层 | 模块 | 允许 import |
|---|---|---|
| L0 | errors, headers, httpdate, rules, verdict, version | （无内部依赖） |
| L1 | policy, scenario | L0 |
| L2 | evaluate, proof, reference | L0–L1 |
| L3 | witness | L0–L2 |
| L4 | audit | L0–L3 |
| L5 | report | L0–L4 |
| L6 | cli | L0–L5 |
| L7 | index | L0–L6 |

规则：**import / re-export 只能向下**（层号严格更小）。新增模块必须同时补这张表，
否则 `npm run sync` 直接红。表里的模块在 `src/` 下不存在也会红（表不能比代码旧）。

## 数据流

```
policy.json
   │
   ├─ validatePolicy ──► 结构不合法 ──► PolicyError（CLI 退出 2）
   │
   ├─ provePolicy(policy)        ──► { status, obligations[32] }      （不生成场景）
   ├─ 逐条 violated 义务：
   │     buildWitness(code) ──► 实跑 evaluatePolicy 与 evaluateReference
   │        ├─ 复现预期分歧 ──► divergence 发现（规则码 RPxxx）
   │        ├─ 策略 unknown ──► 义务降级 unproven（RP160 说明原因）
   │        └─ 未复现 ───────► 义务降级 unproven + RP161 proof:witness-mismatch
   ├─ opaqueDials(policy)        ──► 每个 opaque dial 一条 RP160
   ├─ collectWitnesses(policy)   ──► 51 个固定场景的差分搜索（search.divergences / unknown / checked）
   ├─ crossCheck(proof, merged)  ──► 两层证据矛盾 / 没给理由 ──► RP161
   ├─ sortFindings（规则表顺序 → witness.kind|scenario/source/dial → message）
   ▼
 verdictFromFindings：flawed（critical/error/warning）> unproven（unproven）> sound
```

`check-request` 走另一条路径：同一场景分别交给 `evaluatePolicy`（策略 dial）与 `evaluateReference`（RFC 9111），
结果相同 → `agree`（0）；不同 → `diverge`（1）并归因到对应规则码；走到 opaque dial → `unknown`（3）。

## 三值结论 ↔ 退出码

| 结论 | 含义 | 退出码 |
|---|---|---|
| `sound` | 没有任何偏离见证，32 条证明义务全部 satisfied / na，两层证据同向 | 0 |
| `flawed` | 至少存在一条可复现的偏离见证（策略更宽松或更保守） | 1 |
| `unproven` | 策略声明了模型外（opaque）行为，或两层证据矛盾 —— 弃权，不冒充 sound | 3 |

`check-request` 的退出码：0 `agree` / 1 `diverge` / 3 `unknown`。用法错误 / 策略或场景不合法退出 2。
`rules` 与 `--help` / `--version` 为描述型命令，退出 0。

严重度到结论的映射：`critical / error / warning` → `flawed`；`unproven` → `unproven`。

## 34 条规则（7 层）

| 层 | 规则码 | 严重度 | 标题 | 说明 |
|---|---|---|---|---|
| storage | RP101 | critical | storage-no-store-ignored | 响应声明 no-store，策略仍可能复用：no-store 的存储/复用禁令被忽略 |
| storage | RP102 | critical | storage-private-shared-ignored | 共享缓存忽略 private：带 private 的新鲜响应被共享缓存复用 |
| storage | RP103 | critical | storage-authorization-shared-ignored | 共享缓存忽略 Authorization 限制：未带 public / s-maxage / must-revalidate 仍复用 |
| storage | RP104 | error | storage-heuristic-status-not-allowed | heuristicStatuses=all：非启发缓存状态码（如 302）也被赋予启发式寿命 |
| storage | RP105 | error | storage-method-not-cacheable | cacheMethods=all：POST 等非缓存方法也直接复用已存响应 |
| freshness | RP110 | critical | freshness-expires-overrides-max-age | precedence=expires-max-age：响应带 max-age 时仍用 Expires 算寿命（RFC：max-age 优先） |
| freshness | RP111 | error | freshness-s-maxage-ignored-shared | precedence=max-age-s-maxage-expires：共享缓存忽略 s-maxage（RFC：共享缓存 s-maxage 优先） |
| freshness | RP112 | error | freshness-private-uses-s-maxage | sMaxAgeForPrivate=use：私有缓存拿 s-maxage 当寿命（RFC：s-maxage 只对共享缓存生效） |
| freshness | RP113 | error | freshness-invalid-expires-fresh | invalidExpires=fresh：无效 Expires（如 "0"）被当成永不过期（RFC：视为过去时间） |
| freshness | RP114 | error | freshness-heuristic-wrong-fraction | heuristic=last-modified-50pct：启发式寿命取 50% 而非 10%，比参考更宽松 |
| freshness | RP115 | error | freshness-heuristic-fixed-ignores-last-modified | heuristic=fixed：固定寿命忽略 Last-Modified，与参考的 10% 启发式分歧 |
| freshness | RP116 | warning | freshness-heuristic-disabled | heuristic=none（或 fixed 0）：有 Last-Modified 也不用启发式，总在参考允许复用时回源（保守） |
| age | RP120 | critical | age-apparent-age-ignored | apparentAge=ignore：忽略 response_time 与 Date 的差值（apparent_age），响应被算年轻 |
| age | RP121 | error | age-response-delay-missing | responseDelay=false：Age 不叠加 response_delay，请求往返耗时被抹掉 |
| age | RP122 | error | age-resident-time-missing | residentTime=false：缓存驻留时间不计入当前年龄，存得越久越显年轻 |
| age | RP123 | error | age-header-ignored | ageHeader=false：忽略响应的 Age 头，上游已宣告的年龄被丢弃 |
| age | RP124 | error | age-negative-apparent-not-clamped | apparentAge=raw：Date 晚于 response_time 时负的 apparent_age 直接扣减年龄，时钟偏斜让陈旧响应变新鲜 |
| age | RP125 | error | age-delta-seconds-wrap32 | deltaSeconds=wrap32：超大 delta-seconds（如 2^32）按 32 位回绕成 0（RFC：超过上限按 2^31 处理） |
| directives | RP130 | critical | directives-no-cache-ignored | noCache=ignore：带 no-cache 的响应未经校验即被复用 |
| directives | RP131 | critical | directives-must-revalidate-ignored | mustRevalidate=ignore：带 must-revalidate（或共享缓存的 s-maxage / proxy-revalidate）的响应过期后仍被复用 |
| directives | RP132 | error | directives-stale-always | stale=always：没有任何许可指令（max-stale / stale-while-revalidate）也复用陈旧响应 |
| directives | RP133 | warning | directives-stale-while-revalidate-ignored | staleWhileRevalidate=ignore：窗口内本可复用却回源（保守，但与参考判定分歧） |
| directives | RP134 | error | directives-stale-while-revalidate-window-wrong | staleWhileRevalidate=double：窗口被放大成 2 倍，窗口外的陈旧响应被复用 |
| request | RP140 | error | request-no-cache-ignored | request.noCache=ignore：客户端 no-cache 被忽略，新鲜响应被直接复用 |
| request | RP141 | error | request-max-age-ignored | request.maxAge=ignore：当前年龄超过请求 max-age 仍复用 |
| request | RP142 | error | request-min-fresh-ignored | request.minFresh=ignore：剩余新鲜度不足 min-fresh 仍复用 |
| request | RP143 | error | request-fresh-boundary-inclusive | request.freshBoundary=inclusive：age 恰好等于寿命时仍判新鲜（RFC：age >= lifetime 即陈旧） |
| request | RP144 | warning | request-max-stale-ignored | request.maxStale=ignore：客户端 max-stale 许可被忽略而回源（保守，但与参考判定分歧） |
| vary | RP150 | critical | vary-ignored | vary.match=none：忽略 Vary，选中头不同的变体被复用 |
| vary | RP151 | error | vary-star-matches | vary.star=match：Vary: * 被当成匹配，响应被复用（RFC：* 永远不匹配） |
| vary | RP152 | error | vary-first-only | vary.match=first-only：只比较第一个 Vary 字段，后续字段不同也被复用 |
| vary | RP153 | error | vary-value-case-folded | vary.match=case-fold：Vary 字段值折叠大小写，值仅大小写不同的变体被复用 |
| meta | RP160 | unproven | unmodeled-dial | 策略把某个 dial 标为 opaque：该 dial 的求值行为未声明，无法判定（弃权） |
| meta | RP161 | unproven | proof-witness-contradiction | 结构证明与见证搜索互相矛盾，或未决义务没有说明原因 |

每条规则在 `src/` 里都有发射点，`npm run sync` 逐条核对（34 条 / 7 层 / 4 种严重度：critical 8 · error 21 · warning 3 · unproven 2）。
`witness: 'fixture'` 的 33 条必须被夹具矩阵真实触发（32 条缺陷策略 + 4 个纯 opaque 策略 + 1 个 opaque 阻断见证策略）；`RP161` 是防御性分支，只在注入证明或变异测试里触发。

## 屏幕渲染的三条纪律（`src/report.mjs`）

1. **机器可读的字符串不能原样印到屏幕上**：策略名、头值里可能有控制字符，屏幕上一律走 `show()` / `screenText()`。
2. **退出码行由 CLI 层 `withExit()` 统一追加到最后一行**：渲染函数只把「结论 …」写在倒数第二行，
   报告体无论多长、分几段，最后一行永远是 `退出码 N`，且与真实 `process.exitCode` 同源。
3. **`--json` 输出不追加退出码文本行**：退出码在 JSON 的 `exitCode` 字段里，同时带 `version`。

## 归因的边界

- **`sound` 只对这份策略成立**：策略 dial 的语义就是 `src/evaluate.mjs` 实现的那一组；真实缓存若在策略之外还有别的行为，结论不适用。
- **见证搜索是有限的**：51 个探针是固定时间戳（`T0 = 2026-12-14T00:00:00Z`）下的确定性构造；「没找到见证」不构成 sound，sound 只来自结构证明与两层同向。
- **RFC 参考求值器是 `reference.mjs` 的独立实现**（不读策略 dial），其正确性由 `npm run crosscheck` 里一份不 import `src/` 求值器的独立重实现逐格对账负责 —— 不靠自证。
- **opaque 的传播边界**：`freshness.precedence=opaque` 时策略在新鲜度一步弃权，第 8 步之后的请求指令与第 10 步的陈旧路径都不可观测，
  相关义务（RP131–RP134、RP140–RP144）一律记为 `unproven`；`age.apparentAge=opaque` 阻断全部依赖年龄/新鲜度的义务。
  被其它 opaque dial 阻断见证的 `violated` 义务降级为 `unproven`，不把「没确认」冒充成「已确认缺陷」。
- **`RP161` 是自检不是证明**：两层证据共享 `policy.mjs` 的 dial 归一与 `verdict.mjs` 的结论合成；
  它们各自的正确性由单元测试、独立重实现与受控实验负责。
