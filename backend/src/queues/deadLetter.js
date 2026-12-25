// Purpose: Dead-lettering a job whose retries are spent: the record for replay, its outbox event settled (COMPLETED when the work had committed, A12), and the DLQ queue entry.
// @ts-check
import { queueRepository } from './repository.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * Which step of a dead-lettered job failed: its work (not in the ledger), its publish (committed,
 * publish still PENDING), or neither (committed and published, failed after; review R9).
 * @param {{ postCommit?: string | null } | null} committed
 */
function failedStepFor(committed) {
  if (!committed) return 'work';
  return committed.postCommit === 'PENDING' ? 'post_commit' : 'none';
}

/**
 * The outbox event of a dead-lettered job: COMPLETED if its work committed (only the publish
 * failed, A12), so its aggregate moves on; otherwise DEAD_LETTER, parking the aggregate.
 * @param {{ outboxEventId: IdLike, committed: boolean, errorMessage?: string | undefined }} params
 */
async function settleDeadLetteredOutbox({ outboxEventId, committed, errorMessage }) {
  if (committed) {
    await queueRepository.markOutboxCompleted({ id: outboxEventId });
    return;
  }
  await queueRepository.markOutboxDeadLetter({
    id: outboxEventId,
    errorMessage: errorMessage || 'Unknown error',
  });
}

/**
 * How long the BullMQ dead-letter mirror keeps a job (G8). The DeadLetterRecord in MongoDB is
 * the durable copy that the DLQ API lists and replays.
 */
export const DLQ_MIRROR_RETENTION_MS = 30 * 86400 * 1000;

/**
 * @param {{
 *   orgId?: IdLike | null | undefined,
 *   queueName: string,
 *   jobName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   payload: unknown,
 *   attemptsMade: number,
 *   errorMessage?: string | undefined,
 *   dlqQueue?: WorkflowQueueLike | null | undefined,
 *   outboxEventId?: IdLike | null | undefined
 * }} params
 */
export async function recordDeadLetter({
  orgId = null,
  queueName,
  jobName,
  jobId,
  idempotencyKey,
  payload,
  attemptsMade,
  errorMessage,
  dlqQueue = null,
  outboxEventId = null,
}) {
  // A12: a job in the ledger committed its work; only its after-commit step failed. Its outbox
  // event stays COMPLETED (the aggregate moves on) and the record replays just that step.
  const committed = await queueRepository.findProcessedJobByKey(idempotencyKey);
  const record = await queueRepository.createDeadLetterRecord({
    orgId,
    queueName,
    jobName,
    jobId: String(jobId),
    idempotencyKey,
    payload,
    attemptsMade,
    errorMessage: errorMessage || 'Unknown error',
    failedStep: failedStepFor(committed),
    failedAt: new Date(),
  });

  if (outboxEventId) {
    await settleDeadLetteredOutbox({ outboxEventId, committed: Boolean(committed), errorMessage });
  }

  if (dlqQueue) {
    await dlqQueue.add(
      `dlq:${jobName}`,
      {
        originalQueue: queueName,
        originalJobId: String(jobId),
        idempotencyKey,
        payload,
        errorMessage,
        attemptsMade,
        deadLetterRecordId: record._id.toString(),
      },
      {
        jobId: `dlq-${queueName}-${jobId}`,
      }
    );
    // G8: the mirror is never consumed; keep a bounded window of it (the record is in MongoDB).
    await dlqQueue.clean?.(DLQ_MIRROR_RETENTION_MS, 1000, 'wait');
  }

  return record;
}
