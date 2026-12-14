// 演示：一条命令看完 reuseproof 能回答的问题。node examples/demo.mjs
//   1. sound 策略：每个 dial 都取 RFC 9111 标准语义（audit sound）
//   2. RFC 缺省 dial（不写任何字段）：同样 sound
//   3. precedence=expires-max-age：max-age 存在时仍用 Expires 算寿命（RP110 divergence）
//   4. noStore=ignore：带 no-store 的响应仍被复用（RP101 divergence，策略更宽松）
//   5. vary.match=none：忽略 Vary，变体错配（RP150 divergence）
//   6. precedence=opaque：行为未声明，弃权不冒充 sound（RP160 unproven）
//   7. 三处偏离叠加：三条发现按规则顺序排列（RP101 / RP110 / RP150）
//   8. 单个场景：策略判定 vs RFC 9111 参考（check-request：diverge）
//   9. 单个场景：一致（agree）
//  10. 单个场景：走到 opaque dial（unknown）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  auditPolicy, checkRequest, renderAudit, renderCheckRequest, withExit,
} from '../src/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = (name) => JSON.parse(readFileSync(join(HERE, 'fixtures', name), 'utf8'));

const out = [];
const push = (text, code) => out.push(withExit(text, code));

const sound = auditPolicy(FIX('sound.json'));
push(renderAudit(sound), sound.exitCode);

const defaults = auditPolicy(FIX('defaults.json'));
push(renderAudit(defaults), defaults.exitCode);

const expires = auditPolicy(FIX('freshness-expires-overrides-max-age.json'));
push(renderAudit(expires), expires.exitCode);

const noStore = auditPolicy(FIX('storage-no-store-ignored.json'));
push(renderAudit(noStore), noStore.exitCode);

const vary = auditPolicy(FIX('vary-ignored.json'));
push(renderAudit(vary), vary.exitCode);

const opaque = auditPolicy(FIX('opaque-precedence.json'));
push(renderAudit(opaque), opaque.exitCode);

const multi = auditPolicy(FIX('multi-bug.json'));
push(renderAudit(multi), multi.exitCode);

const diverge = checkRequest(FIX('request-max-age-ignored.json'), FIX('scenario-request-max-age.json'));
push(renderCheckRequest(diverge), diverge.exitCode);

const agree = checkRequest(FIX('sound.json'), FIX('scenario-fresh.json'));
push(renderCheckRequest(agree), agree.exitCode);

const unknown = checkRequest(FIX('opaque-vary.json'), FIX('scenario-vary-mismatch.json'));
push(renderCheckRequest(unknown), unknown.exitCode);

process.stdout.write(out.join('\n'));
process.exitCode = 0;
