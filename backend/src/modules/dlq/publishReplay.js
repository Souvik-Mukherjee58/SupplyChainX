// Purpose: Replay of a dead-lettered job whose work had committed (H5 / audit A12): claim the record atomically, publish the stored notification only if its publish is still pending, never run the work twice (review R8, R9).
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { publishOrgNotification } from '../../realtime/socket.js';
import { extractOutcomeNotification } from '../../workflows/eventPayloads.js';
import { queueRepository } from '../../queues/repository.js';
import { auditService } from '../audit/service.js';
import { dlqRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

/**
 * Publish the stored notification if its publish is still pending (review R9: never a second
 * time). Returns whether it was published; throws 503 while the real-time channel is down.
 * @param {{ idempotencyKey: string, orgId: IdLike, redisPublisher: RedisClientLike | null }} params
 */
async function publishIfPending({ idempotencyKey, orgId, redisPublisher }) {
  const ledger = await queueRepository.findProcessedJobByKey(idempotencyKey);
  const target =
    ledger?.postCommit === 'PENDING' ? extractOutcomeNotification(ledger.result) : null;
  if (!target) return false;
  const published = await publishOrgNotification(
    redisPublisher,
    target.orgId,
    'notification:created',
    target.notification
  );
  if (!published) {
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'The real-time channel is unavailable; replay this publish later'
    );
  }
  await queueRepository.markPostCommitDone({ idempotencyKey, orgId: ledger?.orgId ?? orgId });
  return true;
}

/**
 * Claim the record first, in one atomic write (review R8): of concurrent replays only one
 * publishes; the others get 409. If the publish cannot happen now, the claim is released so the
 * record can be replayed later. The publish is an external call, outside any transaction.
 * @param {{
 *   record: { _id: unknown, idempotencyKey: string, jobName: string, jobId: string },
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined,
 *   redisPublisher: RedisClientLike | null
 * }} params
 */
export async function replayPublishStep({
  record,
  orgId,
  actorUserId,
  actorRole,
  requestId,
  redisPublisher,
}) {
  const claimed = await dlqRepository.claimForReplay({
    id: String(record._id),
    orgId,
    actorUserId,
  });
  if (!claimed) {
    throw new AppError(409, 'ALREADY_REPLAYED', 'Dead-letter job has already been replayed');
  }
  /** @type {boolean} */
  let published;
  try {
    published = await publishIfPending({
      idempotencyKey: record.idempotencyKey,
      orgId,
      redisPublisher,
    });
  } catch (err) {
    await dlqRepository.releaseClaim({
      id: String(record._id),
      orgId,
      replayedAt: /** @type {Date} */ (claimed.replayedAt),
    });
    throw err;
  }
  await auditService.record({
    orgId,
    actorUserId,
    actorRole,
    action: 'dlq.replay',
    resource: 'dlq',
    resourceId: claimed._id,
    details: {
      jobName: record.jobName,
      jobId: record.jobId,
      idempotencyKey: record.idempotencyKey,
      replayedStep: 'post_commit',
      published,
    },
    requestId,
  });
  return { record: claimed, outcome: { replayedStep: 'post_commit', published } };
}

/**
 * After a replay's transaction commits, publish the notification its work created (audit-1 F34),
 * as the worker does after a job. A deduplicated outcome created nothing. A failed publish is
 * not an error: the notification is stored, and clients poll.
 * @param {RedisClientLike | null} redisPublisher
 * @param {unknown} outcome
 */
export async function publishReplayedNotification(redisPublisher, outcome) {
  if (!outcome || typeof outcome !== 'object') return false;
  if ('deduplicated' in outcome && outcome.deduplicated) return false;
  const target = extractOutcomeNotification(outcome);
  if (!target) return false;
  try {
    return await publishOrgNotification(
      redisPublisher,
      target.orgId,
      'notification:created',
      target.notification
    );
  } catch {
    return false;
  }
}
