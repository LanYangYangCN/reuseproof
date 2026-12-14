// L4：结构证明 —— 只看策略 dial，不生成场景、不 import 求值器 / 参考实现 / 见证。
// 每条规则对应一条义务：satisfied / violated / unproven / na。
// 输出 { status: 'sound' | 'flawed' | 'unproven', obligations[] }。
// audit.mjs 会用具体见证逐条复核 violated 义务；复核不了的（被 opaque 阻断）降级为 unproven。
import { RULES, RULES_BY_CODE } from './rules.mjs';
import { opaqueDials } from './policy.mjs';
import { combineProofStatuses } from './verdict.mjs';

const AGE_OR_PREC_BLOCK = new Set([
  'RP101', 'RP102', 'RP103', 'RP104', 'RP105',
  'RP110', 'RP111', 'RP112', 'RP113', 'RP114', 'RP115', 'RP116',
  'RP120', 'RP121', 'RP122', 'RP123', 'RP124', 'RP125',
  'RP130', 'RP131', 'RP132', 'RP133', 'RP134',
  'RP140', 'RP141', 'RP142', 'RP143', 'RP144',
  'RP150', 'RP151', 'RP152', 'RP153',
]);
const HEURISTIC_BLOCK = new Set(['RP104', 'RP114', 'RP115', 'RP116']);
const STALE_BLOCK = new Set(['RP132', 'RP133', 'RP144']);

export function provePolicy(policy) {
  const dials = new Set(opaqueDials(policy));
  const ageOpaque = dials.has('age.apparentAge');
  const precOpaque = dials.has('freshness.precedence');
  const heurOpaque = dials.has('freshness.heuristic');
  const staleOpaque = dials.has('directives.stale');
  const varyOpaque = dials.has('vary.match');
  const f = policy.freshness;
  const heuristicOff = f.heuristic === 'none' || (f.heuristic === 'fixed' && f.heuristicFixedSeconds === 0);

  const blocked = (code) => {
    if ((ageOpaque || precOpaque) && AGE_OR_PREC_BLOCK.has(code)) return true;
    if (heurOpaque && HEURISTIC_BLOCK.has(code)) return true;
    if (staleOpaque && STALE_BLOCK.has(code)) return true;
    return false;
  };

  const obligations = [];
  const add = (code, status, detail) => {
    const rule = RULES_BY_CODE.get(code);
    obligations.push({ id: code, code, rule: code, claim: rule.claim, status, detail });
  };
  // 违反但被其它 opaque dial 阻断见证的，降级为 unproven（不能冒充已确认缺陷）。
  const verdict = (code, violated, violatedDetail, satisfiedDetail, naDetail = null) => {
    if (violated) {
      if (blocked(code)) add(code, 'unproven', `${violatedDetail}；但见证会被 opaque dial 阻断，无法确认`);
      else add(code, 'violated', violatedDetail);
    } else if (naDetail !== null) add(code, 'na', naDetail);
    else add(code, 'satisfied', satisfiedDetail);
  };

  // ── storage ───────────────────────────────────────────────────
  if (policy.storage.noStore === 'ignore') {
    verdict('RP101', true, 'storage.noStore=ignore：响应带 no-store 仍会被复用', '');
  } else add('RP101', 'satisfied', 'storage.noStore=obey：no-store 响应不复用');

  if (policy.cache !== 'shared') {
    add('RP102', 'na', 'cache=private：私有缓存可以复用带 private 的响应');
    add('RP103', 'na', 'cache=private：私有缓存不受 Authorization 共享限制');
  } else {
    verdict('RP102', policy.storage.private === 'ignore', 'storage.private=ignore：共享缓存会复用 private 响应', 'storage.private=obey：共享缓存不复用 private 响应');
    verdict('RP103', policy.storage.authorization === 'ignore', 'storage.authorization=ignore：共享缓存会复用 Authorization 请求的响应', 'storage.authorization=obey：共享缓存遵守 Authorization 限制');
  }

  if (heurOpaque) add('RP104', 'unproven', 'freshness.heuristic 标为 opaque：启发式是否作用于该状态码未声明');
  else if (heuristicOff) add('RP104', 'na', '启发式已关闭（RP116）：状态码白名单不起作用');
  else verdict('RP104', policy.storage.heuristicStatuses === 'all', 'storage.heuristicStatuses=all：非启发缓存状态码（如 302）也会得到启发式寿命', 'storage.heuristicStatuses=rfc：只有可启发缓存状态码使用启发式');

  verdict('RP105', policy.storage.cacheMethods === 'all', 'storage.cacheMethods=all：POST 等非缓存方法也会复用', 'storage.cacheMethods=rfc：只对 GET / HEAD 复用');

  // ── freshness ─────────────────────────────────────────────────
  if (precOpaque) {
    add('RP110', 'unproven', 'freshness.precedence 标为 opaque：优先级未声明');
    if (policy.cache !== 'shared') add('RP111', 'na', 'cache=private：s-maxage 本来就不生效');
    else add('RP111', 'unproven', 'freshness.precedence 标为 opaque：共享缓存是否优先用 s-maxage 未声明');
    add('RP113', 'unproven', 'freshness.precedence 标为 opaque：Expires 与其它来源的优先级未声明');
  } else {
    verdict('RP110', f.precedence === 'expires-max-age', 'freshness.precedence=expires-max-age：max-age 存在时仍用 Expires', 'freshness.precedence 不把 Expires 置于 max-age 之前');
    if (policy.cache !== 'shared') add('RP111', 'na', 'cache=private：s-maxage 本来就不生效');
    else verdict('RP111', f.precedence === 'max-age-s-maxage-expires', 'freshness.precedence=max-age-s-maxage-expires：共享缓存忽略 s-maxage', 'freshness.precedence 让共享缓存优先用 s-maxage');
    verdict('RP113', f.invalidExpires === 'fresh', 'freshness.invalidExpires=fresh：无效 Expires 被当成永不过期', 'freshness.invalidExpires=stale：无效 Expires 视为已过期');
  }
  if (policy.cache !== 'private') {
    add('RP112', 'na', 'cache=shared：sMaxAgeForPrivate 不适用');
  } else if (precOpaque) {
    add('RP112', 'unproven', 'freshness.precedence 标为 opaque：s-maxage 在私有缓存是否生效未声明');
  } else {
    verdict('RP112', f.sMaxAgeForPrivate === 'use', 'freshness.sMaxAgeForPrivate=use：私有缓存拿 s-maxage 当寿命', 'freshness.sMaxAgeForPrivate=ignore：私有缓存不用 s-maxage');
  }
  if (heurOpaque || precOpaque) {
    const why = heurOpaque
      ? 'freshness.heuristic 标为 opaque：启发式策略未声明'
      : 'freshness.precedence 标为 opaque：新鲜度寿命未声明';
    add('RP114', 'unproven', why);
    add('RP115', 'unproven', why);
    add('RP116', 'unproven', why);
  } else {
    verdict('RP114', f.heuristic === 'last-modified-50pct', 'freshness.heuristic=last-modified-50pct：启发式寿命取 50%', '启发式比例不是 50%');
    if (f.heuristic === 'fixed' && f.heuristicFixedSeconds > 0) {
      // 与 verdict() 同一条纪律：见证会被其它 opaque dial 阻断的违反义务只能记 unproven
      // （age.apparentAge=opaque 时策略走到年龄一步就弃权，RP115 的见证根本到不了启发式那一步）。
      if (blocked('RP115')) add('RP115', 'unproven', `freshness.heuristic=fixed（${f.heuristicFixedSeconds}s）：固定寿命忽略 Last-Modified；但见证会被 opaque dial 阻断，无法确认`);
      else add('RP115', 'violated', `freshness.heuristic=fixed（${f.heuristicFixedSeconds}s）：固定寿命忽略 Last-Modified`);
    } else if (f.heuristic === 'fixed') {
      add('RP115', 'satisfied', 'fixed 0 秒等价于关闭启发式（缺陷记在 RP116）');
    } else {
      add('RP115', 'satisfied', '启发式策略不忽略 Last-Modified');
    }
    if (policy.directives.stale === 'always') {
      add('RP116', 'na', 'directives.stale=always：启发式关闭的保守性被无条件陈旧复用掩盖（RP132）');
    } else {
      verdict('RP116', heuristicOff, '启发式被关闭（none 或 fixed 0）：参考允许启发式复用时策略仍回源（保守）', '启发式可用');
    }
  }

  // ── age ───────────────────────────────────────────────────────
  if (ageOpaque) {
    for (const code of ['RP120', 'RP121', 'RP122', 'RP123', 'RP124', 'RP125']) {
      add(code, 'unproven', 'age.apparentAge 标为 opaque：年龄计算未声明');
    }
  } else if (precOpaque) {
    for (const code of ['RP120', 'RP121', 'RP122', 'RP123', 'RP124', 'RP125']) {
      add(code, 'unproven', 'freshness.precedence 标为 opaque：年龄见证无法走到确定结论');
    }
  } else {
    verdict('RP120', policy.age.apparentAge === 'ignore', 'age.apparentAge=ignore：忽略 apparent_age', 'age.apparentAge 计入 apparent_age');
    verdict('RP121', policy.age.responseDelay === false, 'age.responseDelay=false：不叠加 response_delay', 'age.responseDelay=true：叠加 response_delay');
    verdict('RP122', policy.age.residentTime === false, 'age.residentTime=false：不计入 resident_time', 'age.residentTime=true：计入 resident_time');
    verdict('RP123', policy.age.ageHeader === false, 'age.ageHeader=false：忽略 Age 头', 'age.ageHeader=true：计入 Age 头');
    verdict('RP124', policy.age.apparentAge === 'raw', 'age.apparentAge=raw：负 apparent_age 不钳到 0，直接扣减年龄', 'apparent_age 不会为负');
    verdict('RP125', policy.age.deltaSeconds === 'wrap32', 'age.deltaSeconds=wrap32：超大 delta-seconds 按 32 位回绕', 'age.deltaSeconds=clamp：超大 delta-seconds 按 2^31 钳制');
  }

  // ── directives ────────────────────────────────────────────────
  verdict('RP130', policy.directives.noCache === 'ignore', 'directives.noCache=ignore：响应 no-cache 被忽略', 'directives.noCache=revalidate：no-cache 复用前必须校验');
  // freshness.precedence=opaque 时策略在新鲜度一步弃权：请求指令与陈旧路径都在其后，不可观测，不能记为 satisfied。
  const postFreshnessWhy = 'freshness.precedence 标为 opaque：策略在新鲜度一步弃权，该义务不可观测';
  if (precOpaque) add('RP131', 'unproven', postFreshnessWhy);
  else verdict('RP131', policy.directives.mustRevalidate === 'ignore', 'directives.mustRevalidate=ignore：must-revalidate 不禁止陈旧复用', 'directives.mustRevalidate=obey：must-revalidate 禁止陈旧复用');

  if (staleOpaque) {
    add('RP132', 'unproven', 'directives.stale 标为 opaque：陈旧复用策略未声明');
    add('RP133', 'unproven', 'directives.stale 标为 opaque：SWR 窗口内是否复用未声明');
    add('RP134', 'unproven', 'directives.stale 标为 opaque：陈旧复用策略未声明');
  } else if (precOpaque) {
    add('RP132', 'unproven', postFreshnessWhy);
    add('RP133', 'unproven', postFreshnessWhy);
    add('RP134', 'unproven', postFreshnessWhy);
  } else {
    verdict('RP132', policy.directives.stale === 'always', 'directives.stale=always：无许可指令也复用陈旧响应', 'directives.stale=only-when-allowed：陈旧复用必须有许可指令');
    if (policy.directives.stale === 'always') {
      add('RP133', 'na', 'directives.stale=always：策略无条件复用陈旧响应，SWR 是否被忽略不可观测（RP132）');
    } else {
      verdict('RP133', policy.directives.staleWhileRevalidate === 'ignore', 'directives.staleWhileRevalidate=ignore：SWR 窗口内本可复用却回源（保守）', 'directives.staleWhileRevalidate 在 SWR 窗口内允许复用');
    }
    verdict('RP134', policy.directives.staleWhileRevalidate === 'double', 'directives.staleWhileRevalidate=double：SWR 窗口放大成 2 倍', 'SWR 窗口不放大');
  }

  // ── request ───────────────────────────────────────────────────
  if (precOpaque) {
    for (const code of ['RP140', 'RP141', 'RP142', 'RP143', 'RP144']) add(code, 'unproven', postFreshnessWhy);
  } else {
    verdict('RP140', policy.request.noCache === 'ignore', 'request.noCache=ignore：请求 no-cache 被忽略', 'request.noCache=revalidate：请求 no-cache 强制校验');
    verdict('RP141', policy.request.maxAge === 'ignore', 'request.maxAge=ignore：请求 max-age 被忽略', 'request.maxAge=obey：遵守请求 max-age');
    verdict('RP142', policy.request.minFresh === 'ignore', 'request.minFresh=ignore：请求 min-fresh 被忽略', 'request.minFresh=obey：遵守请求 min-fresh');
    verdict('RP143', policy.request.freshBoundary === 'inclusive', 'request.freshBoundary=inclusive：age == lifetime 仍判新鲜', 'request.freshBoundary=strict：age < lifetime 才新鲜');
    if (staleOpaque) add('RP144', 'unproven', 'directives.stale 标为 opaque：max-stale 回退到未声明的陈旧策略');
    else if (policy.directives.stale === 'always') add('RP144', 'na', 'directives.stale=always：策略无条件复用陈旧响应，max-stale 是否被忽略不可观测（RP132）');
    else verdict('RP144', policy.request.maxStale === 'ignore', 'request.maxStale=ignore：请求 max-stale 许可被忽略（保守）', 'request.maxStale=honor：遵守请求 max-stale');
  }

  // ── vary ──────────────────────────────────────────────────────
  if (varyOpaque) {
    add('RP150', 'unproven', 'vary.match 标为 opaque：Vary 匹配规则未声明');
    add('RP151', 'na', 'vary.match 标为 opaque：Vary: * 的处理未声明');
    add('RP152', 'na', 'vary.match 标为 opaque：Vary 字段比较范围未声明');
    add('RP153', 'na', 'vary.match 标为 opaque：Vary 字段值比较规则未声明');
  } else if (policy.vary.match === 'none') {
    add('RP150', blocked('RP150') ? 'unproven' : 'violated', blocked('RP150')
      ? 'vary.match=none：忽略 Vary；但见证会被 opaque dial 阻断，无法确认'
      : 'vary.match=none：忽略 Vary，选中头不同的变体被复用');
    add('RP151', 'na', 'vary.match=none：Vary 整体被忽略，* 的处理不可观测（RP150）');
    add('RP152', 'na', 'vary.match=none：Vary 整体被忽略（RP150）');
    add('RP153', 'na', 'vary.match=none：Vary 整体被忽略（RP150）');
  } else {
    add('RP150', 'satisfied', 'vary.match 比较 Vary 字段');
    verdict('RP151', policy.vary.star === 'match', 'vary.star=match：Vary: * 被当成匹配', 'vary.star=never：Vary: * 永不匹配');
    verdict('RP152', policy.vary.match === 'first-only', 'vary.match=first-only：只比较第一个 Vary 字段', 'Vary 的每个字段都参与匹配');
    verdict('RP153', policy.vary.match === 'case-fold', 'vary.match=case-fold：Vary 字段值折叠大小写', 'Vary 字段值大小写敏感');
  }

  const status = combineProofStatuses(obligations.map((o) => o.status));
  return { status, obligations };
}

export function proofRuleCodes() {
  return RULES.filter((r) => r.code !== 'RP160' && r.code !== 'RP161').map((r) => r.code);
}
