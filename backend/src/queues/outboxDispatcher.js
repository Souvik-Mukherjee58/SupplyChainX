// Purpose: Outbox relay: moves committed outbox events onto the queue, one in flight per aggregate, so related work runs in order.
// @ts-check
import { outboxRecoveryRepository } from './outboxRecovery.repository.js';
import { queueRepository } from './repository.js';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * The BullMQ job id of an outbox event: one job per event, so a re-add is deduplicated.
 * @param {{ orgId: { toString(): string }, eventKey: string }} event
 */
function outboxJobId(event) {
  return `${event.orgId.toString()}_${event.eventKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Enqueue one outbox event; on failure record the error and leave it PENDING for the next poll.
 * @param {any} event
 * @param {WorkflowQueueLike} queue
 * @param {LoggerLike | null | undefined} logger
 * @returns {Promise<boolean>} whether it was dispatched
 */
async function dispatchOne(event, queue, logger) {
  const safeJobId = outboxJobId(event);
  const eventPayload = /** @type {{ requestId?: string | null }} */ (event.payload ?? {});
  try {
    await queue.add(
      event.eventType,
      {
        outboxEventId: event._id.toString(),
        orgId: event.orgId.toString(),
        eventType: event.eventType,
        eventKey: event.eventKey,
        requestId: event.requestId || eventPayload.requestId || null,
        payload: event.payload,
      },
      { jobId: safeJobId }
    );
    await queueRepository.markOutboxDispatched(event._id);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await queueRepository.recordOutboxDispatchFailure({ id: event._id, errorMessage: msg });
    logger?.warn({ err: msg, outboxEventId: event._id }, 'Outbox dispatch failed');
    return false;
  }
}

/**
 * @param {{ queue: WorkflowQueueLike, limit?: number, logger?: LoggerLike | null | undefined }} params
 * @returns {Promise<number>}
 */
export async function dispatchOutboxEvents({ queue, limit = 25, logger = null }) {
  // At most one event per aggregate, none for aggregates with work in flight or dead-lettered
  // (queueRepository.findDispatchableOutbox), so a parked backlog cannot starve anyone else.
  const dispatchable = await queueRepository.findDispatchableOutbox(limit);
  let dispatched = 0;
  for (const event of dispatchable) {
    if (await dispatchOne(event, queue, logger)) dispatched += 1;
  }
  return dispatched;
}

/** BullMQ states in which a job will still run: its event is in flight, not stuck. */
const LIVE_JOB_STATES = new Set([
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'waiting-children',
]);

/**
 * @typedef {{ getJob: (id: string) => Promise<{ getState: () => Promise<string>, remove: () => Promise<unknown> } | null | undefined> }} JobLookup
 */

/**
 * Return outbox events stuck as DISPATCHED to PENDING (audit A3). An event is stuck when it was
 * dispatched more than `staleMs` ago and its job will not run again: the job is gone (lost by
 * Redis, or removed), or finished without completing the event (a crash before dead-lettering).
 * A finished job is removed first, so dispatching the event again adds a fresh job; the
 * idempotency ledger keeps the work from running twice.
 * @param {{ queue: JobLookup, staleMs?: number, limit?: number, logger?: LoggerLike | null | undefined }} params
 * @returns {Promise<number>} how many events were returned to PENDING
 */
export async function reclaimStuckDispatched({
  queue,
  staleMs = 10 * 60 * 1000,
  limit = 100,
  logger = null,
}) {
  const stale = await outboxRecoveryRepository.findStaleDispatched({
    olderThan: new Date(Date.now() - staleMs),
    limit,
  });
  let reclaimed = 0;
  for (const event of stale) {
    const job = await queue.getJob(outboxJobId(event));
    if (job && LIVE_JOB_STATES.has(await job.getState())) continue;
    if (job) await job.remove();
    if (await outboxRecoveryRepository.resetToPending({ id: event._id, orgId: event.orgId })) {
      reclaimed += 1;
      logger?.warn({ outboxEventId: event._id }, 'Reclaimed an outbox event stuck as DISPATCHED');
    }
  }
  return reclaimed;
}
