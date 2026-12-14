// 公开入口：只导出稳定 API。导出数量由 scripts/check-rules-sync.mjs 对账。
export { VERSION } from './version.mjs';
export { UsageError, PolicyError } from './errors.mjs';
export { RULES, RULES_BY_CODE, RULE_ORDER, LAYERS, LAYER_LABELS, SEVERITIES, finding } from './rules.mjs';
export {
  VERDICTS, EXIT_CODES, VERDICT_LABELS, effectOfSeverity, verdictFromFindings, exitCodeForVerdict, combineProofStatuses,
} from './verdict.mjs';
export { parseHttpDate, formatHttpDate } from './httpdate.mjs';
export {
  normalizeHeaders, headerValue, normalizeFieldValue, parseCacheControl, parseVary,
  parseDeltaReference, parseDeltaPolicy, DELTA_MAX,
} from './headers.mjs';
export { HEURISTIC_STATUSES, CACHEABLE_METHODS, normalizeScenario } from './scenario.mjs';
export { SCHEMA, DEFAULTS, validatePolicy, opaqueDials } from './policy.mjs';
export { computeAgeReference, computeFreshnessReference, evaluateReference } from './reference.mjs';
export { evaluatePolicy } from './evaluate.mjs';
export { T0, buildWitness, SCENARIOS, collectWitnesses } from './witness.mjs';
export { provePolicy, proofRuleCodes } from './proof.mjs';
export { checkPolicy, crossCheck, auditPolicy, checkRequest } from './audit.mjs';
export {
  screenText, show, withExit, renderAudit, renderCheckRequest, renderRules, toJson,
} from './report.mjs';
export { main } from './cli.mjs';
