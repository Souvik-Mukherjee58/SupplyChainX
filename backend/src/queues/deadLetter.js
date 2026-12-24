// Purpose: Dead-lettering a job whose retries are spent: the record for replay, its outbox event settled (COMPLETED when the work had committed, A12), and the DLQ queue entry.
// @ts-check
import { queueRepository } from './repository.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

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
    failedStep: committed ? 'post_commit' : 'work',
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
  }

  return record;
}
