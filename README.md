# reuseproof

> 审一份 HTTP 缓存复用判定策略（RFC 9111）：新鲜度、年龄、指令、Vary 每个 dial 与参考一不一致？不一致就给一条可复现的偏离见证。

零运行时依赖 · Node ≥ 20 · 离线可用 · MIT · 公开导出 56 个

## 痛点

`Cache-Control` / `Expires` / `Age` / `Vary` 的复用判定几乎总是以「零散 if 语句」的形式散落在中间件、CDN 配置、反向代理和应用缓存里。结果是一类很隐蔽的 bug：

- **存储资格漏守**：共享缓存复用 `private` 响应、忽略 `no-store`、把带 `Authorization` 的响应直接共享；`POST` 等非缓存方法也复用已存响应；非启发缓存状态码（如 302）也被赋予启发式寿命；
- **寿命算错**：`Expires` 压过 `max-age`、共享缓存忽略 `s-maxage`、私有缓存误用 `s-maxage`、无效 `Expires: 0` 被当成永不过期、启发式取 50% 而不是 10%、固定寿命忽略 `Last-Modified`、启发式干脆关掉（保守但偏离）；
- **年龄算错**：漏掉 `apparent_age` / `response_delay` / `resident_time` / `Age` 头；`Date` 晚于 `response_time` 时负的 `apparent_age` 直接扣减年龄；超大 delta-seconds 按 32 位回绕成 0；
- **指令不兑现**：响应 / 请求 `no-cache` 被忽略、`must-revalidate` 不挡陈旧复用、无许可也复用陈旧响应、`stale-while-revalidate` 窗口被放大成 2 倍、请求 `max-age` / `min-fresh` / `max-stale` 被忽略、`age == lifetime` 被当成新鲜；
- **Vary 匹配错**：忽略 `Vary`、`Vary: *` 被当成匹配、只比较第一个字段、字段值折叠大小写。

这些 bug 用「读代码」很难发现，因为每一条分支单独看都「合理」，单测各自绿，合在一起却与合规缓存的判定分歧。`reuseproof` 把一份被声明的策略变成可审计对象：**结构证明**（不生成场景）与**见证搜索**（构造具体场景、同时问策略求值器与 RFC 9111 参考求值器）两条独立证据交叉核对，给出三值结论。

## 它回答什么

- 输入：一份策略 JSON（`reuseproof.policy.v1`，见下表）与可选的单个场景 JSON（已存响应 + 新请求 + 当前时刻）。
- 输出：`sound`（0）/ `flawed`（1）/ `unproven`（3）三值结论；每条发现带规则码（`RPxxx`）、严重度、说明与具体见证（`divergence` / `unmodeled` / `proof-contradiction`）；`check-request` 给出 `agree`（0）/ `diverge`（1）/ `unknown`（3）。
- 不做什么：不实现缓存、不代理真实请求、不改策略文件、不判断某个缓存实现的内部状态；未声明的 dial（`opaque`）一律弃权（`unproven`），不猜成标准行为。

## 快速上手

`examples/fixtures/` 里有 52 个文件：40 份合法策略夹具（`sound.json` / `defaults.json` / `multi-bug.json`、32 份各触发一类缺陷的策略、5 份含 `opaque` dial 的策略）、2 份非法策略夹具（`invalid-schema.json` / `invalid-enum.json`）与 10 份场景夹具。不需要安装任何依赖：

```console
$ node bin/reuseproof.mjs audit examples/fixtures/sound.json
reuseproof 0.1.0 · HTTP 缓存复用判定策略审计（RFC 9111）
策略 rfc-baseline · 缓存 shared · 新鲜度优先级 s-maxage-max-age-expires · 启发式 last-modified-10pct · opaque （无）
结构证明 sound（32 条义务：违反 0 · 满足 31 · 未决 0 · 不适用 1）：
  [satisfied] RP101  带 no-store 的响应不被复用 —— storage.noStore=obey：no-store 响应不复用
  [satisfied] RP102  共享缓存不复用 private 响应 —— storage.private=obey：共享缓存不复用 private 响应
  [satisfied] RP103  共享缓存不复用 Authorization 请求的响应 —— storage.authorization=obey：共享缓存遵守 Authorization 限制
  [satisfied] RP104  启发式新鲜度只用于可启发缓存的状态码 —— storage.heuristicStatuses=rfc：只有可启发缓存状态码使用启发式
  [satisfied] RP105  只对 GET / HEAD 复用缓存 —— storage.cacheMethods=rfc：只对 GET / HEAD 复用
  [satisfied] RP110  max-age 优先于 Expires —— freshness.precedence 不把 Expires 置于 max-age 之前
  [satisfied] RP111  共享缓存优先用 s-maxage —— freshness.precedence 让共享缓存优先用 s-maxage
  [satisfied] RP113  无效 Expires 视为已过期 —— freshness.invalidExpires=stale：无效 Expires 视为已过期
  [na       ] RP112  私有缓存不用 s-maxage —— cache=shared：sMaxAgeForPrivate 不适用
  [satisfied] RP114  启发式新鲜度取 Last-Modified 至今的 10% —— 启发式比例不是 50%
  [satisfied] RP115  启发式寿命随 Last-Modified 变化 —— 启发式策略不忽略 Last-Modified
  [satisfied] RP116  存在启发式新鲜度可用 —— 启发式可用
  [satisfied] RP120  apparent_age 计入当前年龄 —— age.apparentAge 计入 apparent_age
  [satisfied] RP121  corrected_age_value 加上 response_delay —— age.responseDelay=true：叠加 response_delay
  [satisfied] RP122  current_age 加上 resident_time —— age.residentTime=true：计入 resident_time
  [satisfied] RP123  Age 头计入当前年龄 —— age.ageHeader=true：计入 Age 头
  [satisfied] RP124  apparent_age 不为负（时钟偏斜钳到 0） —— apparent_age 不会为负
  [satisfied] RP125  delta-seconds 溢出按 2^31 钳制 —— age.deltaSeconds=clamp：超大 delta-seconds 按 2^31 钳制
  [satisfied] RP130  响应 no-cache 复用前必须校验 —— directives.noCache=revalidate：no-cache 复用前必须校验
  [satisfied] RP131  must-revalidate 禁止陈旧复用 —— directives.mustRevalidate=obey：must-revalidate 禁止陈旧复用
  [satisfied] RP132  陈旧复用必须有指令许可 —— directives.stale=only-when-allowed：陈旧复用必须有许可指令
  [satisfied] RP133  stale-while-revalidate 窗口内允许复用 —— directives.staleWhileRevalidate 在 SWR 窗口内允许复用
  [satisfied] RP134  stale-while-revalidate 窗口不放大 —— SWR 窗口不放大
  [satisfied] RP140  请求 no-cache 强制校验 —— request.noCache=revalidate：请求 no-cache 强制校验
  [satisfied] RP141  请求 max-age 限制可接受年龄 —— request.maxAge=obey：遵守请求 max-age
  [satisfied] RP142  请求 min-fresh 要求剩余新鲜度 —— request.minFresh=obey：遵守请求 min-fresh
  [satisfied] RP143  新鲜边界为严格小于（age < lifetime） —— request.freshBoundary=strict：age < lifetime 才新鲜
  [satisfied] RP144  请求 max-stale 允许陈旧复用 —— request.maxStale=honor：遵守请求 max-stale
  [satisfied] RP150  Vary 选中的请求头必须匹配 —— vary.match 比较 Vary 字段
  [satisfied] RP151  Vary: * 永不匹配 —— vary.star=never：Vary: * 永不匹配
  [satisfied] RP152  Vary 的每个字段都参与匹配 —— Vary 的每个字段都参与匹配
  [satisfied] RP153  Vary 字段值大小写敏感 —— Vary 字段值大小写敏感
发现（0）：无
见证 0 条（divergence 0 · unmodeled 0 · proof-contradiction 0）· 严重度 critical 0 / error 0 / warning 0 / unproven 0
见证搜索 51 个场景：分歧 0 个（策略更宽松 0 · 策略更保守 0）· opaque 未决 0 个

结论 sound —— 策略的每一条 dial 都与 RFC 9111 参考一致，没有发现可复现的偏离见证
退出码 0
```

缺省 dial 即 RFC 9111 标准语义（`defaults.json` 与 `sound.json` 只差策略名，审计结果同为 `sound`）。`precedence=expires-max-age` 是最典型的一条偏离——响应同时带 `max-age` 与更晚的 `Expires` 时，策略比 RFC 更宽松：

```console
$ node bin/reuseproof.mjs audit examples/fixtures/freshness-expires-overrides-max-age.json
reuseproof 0.1.0 · HTTP 缓存复用判定策略审计（RFC 9111）
策略 freshness.precedence=expires-max-age · 缓存 shared · 新鲜度优先级 expires-max-age · 启发式 last-modified-10pct · opaque （无）
结构证明 flawed（32 条义务：违反 1 · 满足 30 · 未决 0 · 不适用 1）：
  [satisfied] RP101  带 no-store 的响应不被复用 —— storage.noStore=obey：no-store 响应不复用
  [satisfied] RP102  共享缓存不复用 private 响应 —— storage.private=obey：共享缓存不复用 private 响应
  [satisfied] RP103  共享缓存不复用 Authorization 请求的响应 —— storage.authorization=obey：共享缓存遵守 Authorization 限制
  [satisfied] RP104  启发式新鲜度只用于可启发缓存的状态码 —— storage.heuristicStatuses=rfc：只有可启发缓存状态码使用启发式
  [satisfied] RP105  只对 GET / HEAD 复用缓存 —— storage.cacheMethods=rfc：只对 GET / HEAD 复用
  [violated ] RP110  max-age 优先于 Expires —— freshness.precedence=expires-max-age：max-age 存在时仍用 Expires
  [satisfied] RP111  共享缓存优先用 s-maxage —— freshness.precedence 让共享缓存优先用 s-maxage
  [satisfied] RP113  无效 Expires 视为已过期 —— freshness.invalidExpires=stale：无效 Expires 视为已过期
  [na       ] RP112  私有缓存不用 s-maxage —— cache=shared：sMaxAgeForPrivate 不适用
  [satisfied] RP114  启发式新鲜度取 Last-Modified 至今的 10% —— 启发式比例不是 50%
  [satisfied] RP115  启发式寿命随 Last-Modified 变化 —— 启发式策略不忽略 Last-Modified
  [satisfied] RP116  存在启发式新鲜度可用 —— 启发式可用
  [satisfied] RP120  apparent_age 计入当前年龄 —— age.apparentAge 计入 apparent_age
  [satisfied] RP121  corrected_age_value 加上 response_delay —— age.responseDelay=true：叠加 response_delay
  [satisfied] RP122  current_age 加上 resident_time —— age.residentTime=true：计入 resident_time
  [satisfied] RP123  Age 头计入当前年龄 —— age.ageHeader=true：计入 Age 头
  [satisfied] RP124  apparent_age 不为负（时钟偏斜钳到 0） —— apparent_age 不会为负
  [satisfied] RP125  delta-seconds 溢出按 2^31 钳制 —— age.deltaSeconds=clamp：超大 delta-seconds 按 2^31 钳制
  [satisfied] RP130  响应 no-cache 复用前必须校验 —— directives.noCache=revalidate：no-cache 复用前必须校验
  [satisfied] RP131  must-revalidate 禁止陈旧复用 —— directives.mustRevalidate=obey：must-revalidate 禁止陈旧复用
  [satisfied] RP132  陈旧复用必须有指令许可 —— directives.stale=only-when-allowed：陈旧复用必须有许可指令
  [satisfied] RP133  stale-while-revalidate 窗口内允许复用 —— directives.staleWhileRevalidate 在 SWR 窗口内允许复用
  [satisfied] RP134  stale-while-revalidate 窗口不放大 —— SWR 窗口不放大
  [satisfied] RP140  请求 no-cache 强制校验 —— request.noCache=revalidate：请求 no-cache 强制校验
  [satisfied] RP141  请求 max-age 限制可接受年龄 —— request.maxAge=obey：遵守请求 max-age
  [satisfied] RP142  请求 min-fresh 要求剩余新鲜度 —— request.minFresh=obey：遵守请求 min-fresh
  [satisfied] RP143  新鲜边界为严格小于（age < lifetime） —— request.freshBoundary=strict：age < lifetime 才新鲜
  [satisfied] RP144  请求 max-stale 允许陈旧复用 —— request.maxStale=honor：遵守请求 max-stale
  [satisfied] RP150  Vary 选中的请求头必须匹配 —— vary.match 比较 Vary 字段
  [satisfied] RP151  Vary: * 永不匹配 —— vary.star=never：Vary: * 永不匹配
  [satisfied] RP152  Vary 的每个字段都参与匹配 —— Vary 的每个字段都参与匹配
  [satisfied] RP153  Vary 字段值大小写敏感 —— Vary 字段值大小写敏感
发现（1）：
  [critical] RP110  freshness-expires-overrides-max-age             precedence=expires-max-age：响应带 max-age 时仍用 Expires 算寿命（RFC：max-age 优先）；见证 witness-RP110：策略 reuse（fresh） vs 参考 revalidate（stale），策略更宽松（RFC 参考会回源）
见证 1 条（divergence 1 · unmodeled 0 · proof-contradiction 0）· 严重度 critical 1 / error 0 / warning 0 / unproven 0
见证搜索 51 个场景：分歧 3 个（策略更宽松 2 · 策略更保守 1）· opaque 未决 0 个

结论 flawed —— 至少存在一条可复现的偏离见证：策略与 RFC 9111 参考在某场景下判定不同
退出码 1
```

策略把 `freshness.precedence` 标为 `opaque`：策略在新鲜度一步弃权，结论是 `unproven`（退出码 3），其后的请求指令与陈旧路径义务一并记为 `unproven`，不冒充 `sound`：

```console
$ node bin/reuseproof.mjs audit examples/fixtures/opaque-precedence.json
reuseproof 0.1.0 · HTTP 缓存复用判定策略审计（RFC 9111）
策略 opaque-precedence · 缓存 shared · 新鲜度优先级 opaque · 启发式 last-modified-10pct · opaque freshness.precedence
结构证明 unproven（32 条义务：违反 0 · 满足 10 · 未决 21 · 不适用 1）：
  [satisfied] RP101  带 no-store 的响应不被复用 —— storage.noStore=obey：no-store 响应不复用
  [satisfied] RP102  共享缓存不复用 private 响应 —— storage.private=obey：共享缓存不复用 private 响应
  [satisfied] RP103  共享缓存不复用 Authorization 请求的响应 —— storage.authorization=obey：共享缓存遵守 Authorization 限制
  [satisfied] RP104  启发式新鲜度只用于可启发缓存的状态码 —— storage.heuristicStatuses=rfc：只有可启发缓存状态码使用启发式
  [satisfied] RP105  只对 GET / HEAD 复用缓存 —— storage.cacheMethods=rfc：只对 GET / HEAD 复用
  [unproven ] RP110  max-age 优先于 Expires —— freshness.precedence 标为 opaque：优先级未声明
  [unproven ] RP111  共享缓存优先用 s-maxage —— freshness.precedence 标为 opaque：共享缓存是否优先用 s-maxage 未声明
  [unproven ] RP113  无效 Expires 视为已过期 —— freshness.precedence 标为 opaque：Expires 与其它来源的优先级未声明
  [na       ] RP112  私有缓存不用 s-maxage —— cache=shared：sMaxAgeForPrivate 不适用
  [unproven ] RP114  启发式新鲜度取 Last-Modified 至今的 10% —— freshness.precedence 标为 opaque：新鲜度寿命未声明
  [unproven ] RP115  启发式寿命随 Last-Modified 变化 —— freshness.precedence 标为 opaque：新鲜度寿命未声明
  [unproven ] RP116  存在启发式新鲜度可用 —— freshness.precedence 标为 opaque：新鲜度寿命未声明
  [unproven ] RP120  apparent_age 计入当前年龄 —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [unproven ] RP121  corrected_age_value 加上 response_delay —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [unproven ] RP122  current_age 加上 resident_time —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [unproven ] RP123  Age 头计入当前年龄 —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [unproven ] RP124  apparent_age 不为负（时钟偏斜钳到 0） —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [unproven ] RP125  delta-seconds 溢出按 2^31 钳制 —— freshness.precedence 标为 opaque：年龄见证无法走到确定结论
  [satisfied] RP130  响应 no-cache 复用前必须校验 —— directives.noCache=revalidate：no-cache 复用前必须校验
  [unproven ] RP131  must-revalidate 禁止陈旧复用 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP132  陈旧复用必须有指令许可 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP133  stale-while-revalidate 窗口内允许复用 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP134  stale-while-revalidate 窗口不放大 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP140  请求 no-cache 强制校验 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP141  请求 max-age 限制可接受年龄 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP142  请求 min-fresh 要求剩余新鲜度 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP143  新鲜边界为严格小于（age < lifetime） —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [unproven ] RP144  请求 max-stale 允许陈旧复用 —— freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测
  [satisfied] RP150  Vary 选中的请求头必须匹配 —— vary.match 比较 Vary 字段
  [satisfied] RP151  Vary: * 永不匹配 —— vary.star=never：Vary: * 永不匹配
  [satisfied] RP152  Vary 的每个字段都参与匹配 —— Vary 的每个字段都参与匹配
  [satisfied] RP153  Vary 字段值大小写敏感 —— Vary 字段值大小写敏感
发现（1）：
  [unproven] RP160  unmodeled-dial                                  策略把 freshness.precedence 标为 opaque：该 dial 的求值行为未声明，无法判定（弃权）
见证 0 条（divergence 0 · unmodeled 1 · proof-contradiction 0）· 严重度 critical 0 / error 0 / warning 0 / unproven 1
见证搜索 51 个场景：分歧 0 个（策略更宽松 0 · 策略更保守 0）· opaque 未决 42 个

结论 unproven —— 策略把某个 dial 标为 opaque，或两层证据矛盾 —— 弃权，不冒充 sound
退出码 3
```

`--quiet` 只输出结论词（脚本里接 `$?` 用）：

```console
$ node bin/reuseproof.mjs audit examples/fixtures/defaults.json --quiet
sound
退出码 0
```

`check-request` 对同一个场景分别问策略求值器与 RFC 9111 参考求值器：

```console
$ node bin/reuseproof.mjs check-request examples/fixtures/sound.json examples/fixtures/scenario-fresh.json
reuseproof 0.1.0 · 单个场景的复用判定对照
策略 rfc-baseline · 缓存类型见策略
已存响应 200 · 头 cache-control: max-age=60、date: Mon, 14 Dec 2026 00:00:00 GMT · 原请求头 （无） · requestTime=1797206400 responseTime=1797206400
新请求 GET · 头 （无） · now=1797206430
策略判定 reuse（fresh）· currentAge=30 freshnessLifetime=60 source=max-age · 12 步：
  [pass  ] method
  [pass  ] response-no-store
  [pass  ] vary
  [pass  ] response-private
  [pass  ] authorization
  [pass  ] response-no-cache
  [pass  ] age（currentAge=30）
  [pass  ] freshness（lifetime=60 source=max-age）
  [pass  ] request-no-cache
  [pass  ] request-max-age
  [pass  ] request-min-fresh
  [pass  ] freshness-check（fresh）
RFC 9111 参考 reuse（fresh）· currentAge=30 freshnessLifetime=60 source=max-age
结论 agree —— 策略判定与 RFC 9111 参考一致：reuse（fresh / fresh）
退出码 0
```

```console
$ node bin/reuseproof.mjs check-request examples/fixtures/request-max-age-ignored.json examples/fixtures/scenario-request-max-age.json
reuseproof 0.1.0 · 单个场景的复用判定对照
策略 request.maxAge=ignore · 缓存类型见策略
已存响应 200 · 头 cache-control: max-age=600、date: Mon, 14 Dec 2026 00:00:00 GMT · 原请求头 （无） · requestTime=1797206400 responseTime=1797206400
新请求 GET · 头 cache-control: max-age=50 · now=1797206500
策略判定 reuse（fresh）· currentAge=100 freshnessLifetime=600 source=max-age · 12 步：
  [pass  ] method
  [pass  ] response-no-store
  [pass  ] vary
  [pass  ] response-private
  [pass  ] authorization
  [pass  ] response-no-cache
  [pass  ] age（currentAge=100）
  [pass  ] freshness（lifetime=600 source=max-age）
  [pass  ] request-no-cache
  [pass  ] request-max-age
  [pass  ] request-min-fresh
  [pass  ] freshness-check（fresh）
RFC 9111 参考 revalidate（request-max-age）· currentAge=100 freshnessLifetime=600 source=max-age
结论 diverge（RP141） —— 策略判为 reuse（fresh），RFC 9111 参考为 revalidate（request-max-age）（RP141 request-max-age-ignored）
退出码 1
```

```console
$ node bin/reuseproof.mjs check-request examples/fixtures/opaque-vary.json examples/fixtures/scenario-vary-mismatch.json
reuseproof 0.1.0 · 单个场景的复用判定对照
策略 opaque-vary · 缓存类型见策略
已存响应 200 · 头 cache-control: max-age=600、date: Mon, 14 Dec 2026 00:00:00 GMT、vary: Accept-Encoding · 原请求头 accept-encoding: gzip · requestTime=1797206400 responseTime=1797206400
新请求 GET · 头 accept-encoding: br · now=1797206410
策略判定 unknown（opaque:vary.match）· currentAge=（未算） freshnessLifetime=（未算） · 3 步：
  [pass  ] method
  [pass  ] response-no-store
  [opaque] vary（vary.match）
RFC 9111 参考 revalidate（vary-mismatch）· currentAge=10 freshnessLifetime=600 source=max-age
结论 unknown（RP160） —— 策略把 vary.match 标为 opaque：该 dial 的求值行为未声明，判定不可得（弃权）
退出码 3
```

`rules` 列出全部规则：

```console
$ node bin/reuseproof.mjs rules
reuseproof 0.1.0 · 规则表（34 条 / 7 层）

[storage] 存储层 —— 哪些响应/方法有资格被缓存复用（RFC 9111 §3 / §4）
  RP101  critical  storage-no-store-ignored                        响应声明 no-store，策略仍可能复用：no-store 的存储/复用禁令被忽略
  RP102  critical  storage-private-shared-ignored                  共享缓存忽略 private：带 private 的新鲜响应被共享缓存复用
  RP103  critical  storage-authorization-shared-ignored            共享缓存忽略 Authorization 限制：未带 public / s-maxage / must-revalidate 仍复用
  RP104  error     storage-heuristic-status-not-allowed            heuristicStatuses=all：非启发缓存状态码（如 302）也被赋予启发式寿命
  RP105  error     storage-method-not-cacheable                    cacheMethods=all：POST 等非缓存方法也直接复用已存响应

[freshness] 新鲜度层 —— 寿命怎么算：s-maxage / max-age / Expires / 启发式（RFC 9111 §4.2.1–4.2.2）
  RP110  critical  freshness-expires-overrides-max-age             precedence=expires-max-age：响应带 max-age 时仍用 Expires 算寿命（RFC：max-age 优先）
  RP111  error     freshness-s-maxage-ignored-shared               precedence=max-age-s-maxage-expires：共享缓存忽略 s-maxage（RFC：共享缓存 s-maxage 优先）
  RP112  error     freshness-private-uses-s-maxage                 sMaxAgeForPrivate=use：私有缓存拿 s-maxage 当寿命（RFC：s-maxage 只对共享缓存生效）
  RP113  error     freshness-invalid-expires-fresh                 invalidExpires=fresh：无效 Expires（如 "0"）被当成永不过期（RFC：视为过去时间）
  RP114  error     freshness-heuristic-wrong-fraction              heuristic=last-modified-50pct：启发式寿命取 50% 而非 10%，比参考更宽松
  RP115  error     freshness-heuristic-fixed-ignores-last-modified  heuristic=fixed：固定寿命忽略 Last-Modified，与参考的 10% 启发式分歧
  RP116  warning   freshness-heuristic-disabled                    heuristic=none（或 fixed 0）：有 Last-Modified 也不用启发式，总在参考允许复用时回源（保守）

[age] 年龄层 —— current_age 怎么算：apparent_age / corrected_age_value / resident_time（RFC 9111 §4.2.3）
  RP120  critical  age-apparent-age-ignored                        apparentAge=ignore：忽略 response_time 与 Date 的差值（apparent_age），响应被算年轻
  RP121  error     age-response-delay-missing                      responseDelay=false：Age 不叠加 response_delay，请求往返耗时被抹掉
  RP122  error     age-resident-time-missing                       residentTime=false：缓存驻留时间不计入当前年龄，存得越久越显年轻
  RP123  error     age-header-ignored                              ageHeader=false：忽略响应的 Age 头，上游已宣告的年龄被丢弃
  RP124  error     age-negative-apparent-not-clamped               apparentAge=raw：Date 晚于 response_time 时负的 apparent_age 直接扣减年龄，时钟偏斜让陈旧响应变新鲜
  RP125  error     age-delta-seconds-wrap32                        deltaSeconds=wrap32：超大 delta-seconds（如 2^32）按 32 位回绕成 0（RFC：超过上限按 2^31 处理）

[directives] 指令层 —— no-cache / must-revalidate / 陈旧复用许可（RFC 9111 §5.2.2）
  RP130  critical  directives-no-cache-ignored                     noCache=ignore：带 no-cache 的响应未经校验即被复用
  RP131  critical  directives-must-revalidate-ignored              mustRevalidate=ignore：带 must-revalidate（或共享缓存的 s-maxage / proxy-revalidate）的响应过期后仍被复用
  RP132  error     directives-stale-always                         stale=always：没有任何许可指令（max-stale / stale-while-revalidate）也复用陈旧响应
  RP133  warning   directives-stale-while-revalidate-ignored       staleWhileRevalidate=ignore：窗口内本可复用却回源（保守，但与参考判定分歧）
  RP134  error     directives-stale-while-revalidate-window-wrong  staleWhileRevalidate=double：窗口被放大成 2 倍，窗口外的陈旧响应被复用

[request] 请求层 —— 客户端指令与新鲜边界（RFC 9111 §5.2.1）
  RP140  error     request-no-cache-ignored                        request.noCache=ignore：客户端 no-cache 被忽略，新鲜响应被直接复用
  RP141  error     request-max-age-ignored                         request.maxAge=ignore：当前年龄超过请求 max-age 仍复用
  RP142  error     request-min-fresh-ignored                       request.minFresh=ignore：剩余新鲜度不足 min-fresh 仍复用
  RP143  error     request-fresh-boundary-inclusive                request.freshBoundary=inclusive：age 恰好等于寿命时仍判新鲜（RFC：age >= lifetime 即陈旧）
  RP144  warning   request-max-stale-ignored                       request.maxStale=ignore：客户端 max-stale 许可被忽略而回源（保守，但与参考判定分歧）

[vary] 变体层 —— Vary 选择头匹配（RFC 9111 §4.1）
  RP150  critical  vary-ignored                                    vary.match=none：忽略 Vary，选中头不同的变体被复用
  RP151  error     vary-star-matches                               vary.star=match：Vary: * 被当成匹配，响应被复用（RFC：* 永远不匹配）
  RP152  error     vary-first-only                                 vary.match=first-only：只比较第一个 Vary 字段，后续字段不同也被复用
  RP153  error     vary-value-case-folded                          vary.match=case-fold：Vary 字段值折叠大小写，值仅大小写不同的变体被复用

[meta] 元层 —— 未声明行为或两层证据矛盾时弃权
  RP160  unproven  unmodeled-dial                                  策略把某个 dial 标为 opaque：该 dial 的求值行为未声明，无法判定（弃权）
  RP161  unproven  proof-witness-contradiction                     结构证明与见证搜索互相矛盾，或未决义务没有说明原因
退出码 0
```

## 策略 dial（审计对象）

缺省值即 RFC 9111 的标准语义；每一个非标准取值都是一条「被声明的偏离」。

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

场景 JSON（`check-request` 的第二个参数；时间均为整数秒，固定基准 `T0 = 1797206400` = `Mon, 14 Dec 2026 00:00:00 GMT`）：

```json
{
  "stored": {
    "status": 200,
    "headers": { "date": "Mon, 14 Dec 2026 00:00:00 GMT", "cache-control": "max-age=60" },
    "requestHeaders": { "accept-encoding": "gzip" },
    "requestTime": 1797206400,
    "responseTime": 1797206400
  },
  "request": { "method": "GET", "headers": {} },
  "now": 1797206430
}
```

## 两条独立证据 + 交叉核对

| 路径 | 怎么做 | 用途 |
|---|---|---|
| `provePolicy`（结构证明，`src/proof.mjs`） | **不生成场景、不 import 求值器 / 参考实现 / 见证**，只从 dial 推导 32 条规则义务是否被违反 | 给出 sound 的依据；被 opaque dial 阻断的义务记为 `unproven` |
| `collectWitnesses`（见证搜索，`src/witness.mjs`） | 在 51 个固定场景上**同时**问策略求值器与 RFC 参考求值器；只有两者都给出确定结论且判定不同才记为分歧 | 找到就给出可复现的场景；找不到不代表 sound |
| `crossCheck`（`src/audit.mjs`） | 两层证据必须同向，否则发 `RP161`（`unproven`）弃权 | 防止「证明说 sound 却有分歧见证」这类自相矛盾 |

`auditPolicy` 对每条 `violated` 义务调用 `buildWitness(code, policy)` 生成最小场景，实跑两个求值器核对：只有真的复现预期分歧才发对应规则的 `divergence` 发现；求值被 opaque dial 阻断（`unknown`）则把该义务降级为 `unproven`；预期没复现则降级并追加 `RP161 proof:witness-mismatch`。

`crossCheck` 的三条判据：

- 证明说 `sound`，见证搜索却找到了分歧 → `RP161 proof:witness-mismatch`；
- 证明说 `flawed`，却没有任何确认发现（`RP160` / `RP161` 以外） → `RP161 proof:missing-witness`；
- 证明说 `unproven`，却没有任何 `RP160` / `RP161` 说明原因 → `RP161 proof:no-reason`。

**口径说明**：`proof.status` 只关于 32 条证明义务。`RP160` 是「策略声明了模型外行为」的弃权说明，`RP161` 是两层证据矛盾的自检，两者都不是 `divergence` 见证，不计入 `counts.witnesses`。

**opaque 的传播边界**：`freshness.precedence=opaque` 时策略在新鲜度一步弃权，其后的请求指令与陈旧路径义务（RP131–RP134、RP140–RP144）都不可观测，结构证明一律记为 `unproven` 而不是 `satisfied`；`age.apparentAge=opaque` 阻断全部依赖年龄/新鲜度的义务。被其它 opaque dial 阻断见证的 `violated` 义务降级为 `unproven`，不把「没确认」冒充成「已确认缺陷」。

## 子命令

| 命令 | 说明 | 退出码 |
|---|---|---|
| `reuseproof audit <policy.json\|-> [--json] [--quiet]` | 审计一份策略 | 0 sound / 1 flawed / 3 unproven |
| `reuseproof check-request <policy.json\|-> <scenario.json\|-> [--json]` | 单个场景的判定对照 | 0 agree / 1 diverge / 3 unknown |
| `reuseproof rules [--json]` | 列出全部规则 | 0 |
| `reuseproof --help \| --version` | 用法 / 版本 | 0 |

`-` 表示从 stdin 读。用法错误、策略或场景文件不合法退出 2；`--json` 输出是纯 JSON（带 `version` 与 `exitCode`），不追加退出码文本行；人类可读输出的最后一行永远是 `退出码 N`。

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

每条规则在 `src/` 里都有发射点，`npm run sync` 逐条核对（34 条 / 7 层 / 严重度 critical 8 · error 21 · warning 3 · unproven 2）。`witness: 'fixture'` 的 33 条被夹具矩阵真实触发（32 份缺陷策略 + 5 份含 opaque dial 的策略）；`RP161` 是防御性分支，只在注入证明或变异测试里触发。

## 库 API

`import * as reuseproof from 'reuseproof'`（或 `./src/index.mjs`）——公开导出 56 个，16 个模块 / 47 条内部依赖，分层表见 `ARCHITECTURE.md` 并由 `npm run sync` 断言只向下：

```js
import { auditPolicy, checkRequest, renderAudit, withExit, provePolicy, evaluateReference } from './src/index.mjs';

const result = auditPolicy(policy);
// result.verdict / result.exitCode / result.proof / result.findings / result.counts / result.search
process.stdout.write(withExit(renderAudit(result), result.exitCode));
```

常用入口：`auditPolicy(raw, { prove? })`、`checkRequest(rawPolicy, rawScenario)`、`checkPolicy(raw)`、`provePolicy(policy)`、`collectWitnesses(policy, scenarios?)`、`buildWitness(code, policy)`、`evaluatePolicy(policy, scenario)`、`evaluateReference(scenario, cache?)`、`computeAgeReference(stored, now)`、`computeFreshnessReference(stored, resCC, cache)`、`normalizeScenario(raw)`、`validatePolicy(raw)`、`opaqueDials(policy)`、`parseCacheControl(value)`、`parseVary(value)`、`parseDeltaReference(value)`、`parseDeltaPolicy(value, mode)`、`parseHttpDate(value)`、`formatHttpDate(seconds)`、`normalizeFieldValue(value)`、`normalizeHeaders(obj)`、`renderAudit(result, { quiet? })`、`renderCheckRequest(info)`、`renderRules()`、`toJson(result)`、`withExit(text, exitCode)`、`main(argv)`。

## 测试与门禁

- **104 条用例 / 10 个测试文件**（`node --test`，零依赖）：头解析与 delta-seconds、HTTP-date 三种格式与 70 规则、策略 dial 校验、RFC 参考求值器、策略求值器、结构证明、见证搜索、审计编排与交叉核对、渲染、CLI。
- `npm run sync`：规则表 / 依赖分层 / 版本号 / 导出计数 / README 数字九项对账。
- `npm run check:readme`：README 里每段 `console` 块在原树逐字节复跑，末行必须是 `退出码 N` 且与真实退出码一致；跑前跑后项目树 sha256 一致；用例数三向对齐（文档 = 静态 `test(` 计数 = 实跑 `# tests`）。
- `npm run mutate`：源码变异测试（每条变异必须红在 `expect` 指定的用例上）+ 对账脚本受控实验（故意改错 ARCHITECTURE / README / 规则表，确认 `sync` 真的会红）。
- `npm run stress`：每条命令跑 3 轮逐字节相同 + 库级 API 重跑投影一致 + 受控实验（比对器会红、换 cwd/TMPDIR 不变）。
- `npm run crosscheck`：一份不 import `src/` 求值器 / 解析器的独立 RFC 9111 重实现，与 `evaluateReference` / `evaluatePolicy` / 全部审计结果在网格与夹具上逐项对账（A–H 八组：日期 288 格、变体 128 格、共享缓存网格 4368 格、私有缓存网格 4368 格、35 条 divergence 见证、40 份合法策略的结论、40 份策略的见证搜索、sound 策略共享网格 2184 格）。
- `npm run demo`：`examples/demo.mjs` 依次跑 10 段审计 / 对照并打印渲染结果。

## 依赖清单与运行 / 部署

- **运行时依赖**：无（只用 Node 内置模块：`node:fs`、`node:path`、`node:url`、`node:test`、`node:child_process`、`node:crypto`）。
- **环境**：Node.js ≥ 20（当前在 22.x 上验证），macOS / Linux / Windows 均可；全程离线，不访问网络、不读系统时钟。
- **运行**：`node bin/reuseproof.mjs <子命令> ...`；或 `npm link` 后直接用 `reuseproof ...`（`bin/reuseproof.mjs` 带可执行位）。
- **部署**：单仓库零构建，拷走即可用；也可作为库 `import` 进你的网关 / 缓存中间件测试套件，把策略 JSON 放进 CI 做门禁（退出码 0/1/3 直接当 CI 状态）。
- **npm 脚本**：`test` / `sync` / `check:readme` / `mutate` / `stress` / `crosscheck` / `demo`。

## 近邻与差异化

- `http-cache-freshness-calculator` / `http-freshness-core` / `http-age-explain` / `cachefresh`（0★ 级别的小工具 / 库）：给定一组响应头算一条新鲜度或年龄，是**计算器 / 解释器**，不做策略审计、不输出三值结论与见证。
- `CacheScope`（被动安全扫描）：从外部探测真实缓存行为，是**黑盒扫描器**，不审一份被声明的 dial 策略。
- `varyproof`（动态黑盒 Vary 审计）：只关于 Vary 选择头匹配，本仓库的 `RP150–RP153` 只审策略里 `vary.*` dial 的声明偏离，不是同一对象。
- `condcheck`（录制交换一致性检查）：比对真实录制的请求 / 响应是否符合条件请求语义，不是缓存复用判定。
- `http-cache-semantics`（265★）、`httpcache`、`best-before`：**运行时库**——实现缓存判定，不审计「你的判定策略哪里偏离 RFC 9111」。
- `cacheproof`（本家族）：证明「缓存键是否健全」（键函数与请求属性的等价关系），审计对象是**键函数**；`reuseproof` 的审计对象是**复用判定策略**（新鲜度、年龄、指令、Vary 的 dial 集合），两者互补而不重叠。
- **reuseproof 的差异**：不实现缓存、不做黑盒探测、不替代运行时库；它审「**一份被声明的策略（dial 集合）**」是否与 RFC 9111 参考一致，并给出**可复现见证**（`divergence` 三类：策略更宽松 / 更保守）+ 两条独立证据（结构证明 vs 见证搜索）+ 两层矛盾时 `RP161` 弃权 + 三值退出码（0/1/3）。

## 局限

- `sound` 只对这份策略成立：策略 dial 的语义就是 `src/evaluate.mjs` 实现的那一组；真实缓存若在策略之外还有别的行为，结论不适用。
- 见证搜索是固定时间戳（`T0 = 2026-12-14T00:00:00Z`）下的 51 个确定性探针；「没找到见证」不构成 sound，sound 只来自结构证明与两层同向。
- 不实现缓存存储、不检查 `Cache-Control` 之外的认证授权、不验证真实网络时序；`Vary` 只按 RFC 9111 §4.1 的字段值比较建模（空白折叠、大小写敏感）。
- `opaque` dial 一律 `unproven` 弃权，不猜标准行为；`freshness.precedence=opaque` 之后的请求指令与陈旧路径义务同样记为 `unproven`。

## License

MIT（见 `LICENSE`）。
