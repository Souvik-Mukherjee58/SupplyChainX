// Purpose: Replay of a dead-lettered job whose work had committed but whose after-commit publish failed (H5 / audit A12): publish the stored notification again and mark the step done, never run the work twice.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { publishOrgNotification } from '../../realtime/socket.js';
import { extractOutcomeNotification } from '../../workflows/eventPayloads.js';
import { queueRepository } from '../../queues/repository.js';
import { auditService } from '../audit/service.js';
import { dlqRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

/**
 * Publish first (an external call, outside the transaction), then record the replay. If the
 * real-time channel is down the record stays PENDING (503) so it can be replayed later; a
 * replay that fails after publishing may publish twice, which clients tolerate (same id).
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
  const ledger = await queueRepository.findProcessedJobByKey(record.idempotencyKey);
  const target = extractOutcomeNotification(ledger?.result);
  const published = target
    ? await publishOrgNotification(
        redisPublisher,
        target.orgId,
        'notification:created',
        target.notification
      )
    : false;
  if (target && !published) {
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'The real-time channel is unavailable; replay this publish later'
    );
  }
  await queueRepository.markPostCommitDone({
    idempotencyKey: record.idempotencyKey,
    orgId: ledger?.orgId ?? orgId,
  });
  return withTransaction(async (session) => {
    const updated = await dlqRepository.markReplayed(
      { id: String(record._id), orgId, actorUserId },
      session
    );
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
    await auditService.record(
      {
        orgId,
        actorUserId,
        actorRole,
        action: 'dlq.replay',
        resource: 'dlq',
        resourceId: updated._id,
        details: {
          jobName: record.jobName,
          jobId: record.jobId,
          idempotencyKey: record.idempotencyKey,
          replayedStep: 'post_commit',
          published,
        },
        requestId,
      },
      session
    );
    return { record: updated, outcome: { replayedStep: 'post_commit', published } };
  });
}
