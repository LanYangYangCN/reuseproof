// 纯叶子模块：三值结论与退出码。零内部 import。

export const VERDICTS = { SOUND: 'sound', FLAWED: 'flawed', UNPROVEN: 'unproven' };

export const EXIT_CODES = { SOUND: 0, FLAWED: 1, USAGE: 2, UNPROVEN: 3 };

export const VERDICT_LABELS = {
  sound: '策略的每一条 dial 都与 RFC 9111 参考一致，没有发现可复现的偏离见证',
  flawed: '至少存在一条可复现的偏离见证：策略与 RFC 9111 参考在某场景下判定不同',
  unproven: '策略把某个 dial 标为 opaque，或两层证据矛盾 —— 弃权，不冒充 sound',
};

// 严重度 → 结论：critical / error / warning 都说明存在偏离见证；unproven 只弃权。
export function effectOfSeverity(severity) {
  if (severity === 'critical' || severity === 'error' || severity === 'warning') return VERDICTS.FLAWED;
  if (severity === 'unproven') return VERDICTS.UNPROVEN;
  return null;
}

// 结论合成：flawed > unproven > sound（有实证缺陷就不因弃权而掩盖）。
export function verdictFromFindings(findings) {
  let verdict = VERDICTS.SOUND;
  for (const f of findings) {
    const effect = effectOfSeverity(f.severity);
    if (effect === VERDICTS.FLAWED) return VERDICTS.FLAWED;
    if (effect === VERDICTS.UNPROVEN) verdict = VERDICTS.UNPROVEN;
  }
  return verdict;
}

export function exitCodeForVerdict(verdict) {
  if (verdict === VERDICTS.SOUND) return EXIT_CODES.SOUND;
  if (verdict === VERDICTS.FLAWED) return EXIT_CODES.FLAWED;
  if (verdict === VERDICTS.UNPROVEN) return EXIT_CODES.UNPROVEN;
  return EXIT_CODES.USAGE;
}

// 结构证明义务状态的合成：flawed（违反）> unproven（未决）> sound。
export function combineProofStatuses(statuses) {
  if (statuses.includes('violated')) return 'flawed';
  if (statuses.includes('unproven')) return 'unproven';
  return 'sound';
}
