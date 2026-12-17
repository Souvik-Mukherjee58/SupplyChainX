// Purpose: Outbox relay: moves committed outbox events onto the queue, one in flight per aggregate, so related work runs in order.
// @ts-check
import { queueRepository } from './repository.js';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * The events of one poll that may be dispatched: at most one per aggregate, and none for an
 * aggregate that already has an event in flight or dead-lettered. Unkeyed events always pass.
 * @template {{ aggregateKey?: string | null }} E
 * @param {E[]} pending oldest first
 * @returns {Promise<E[]>}
 */
async function selectDispatchable(pending) {
  const keys = [...new Set(pending.flatMap((e) => (e.aggregateKey ? [e.aggregateKey] : [])))];
  const busy = new Set(await queueRepository.findBusyAggregateKeys(keys));
  return pending.filter((event) => {
    if (!event.aggregateKey) return true;
    if (busy.has(event.aggregateKey)) return false;
    busy.add(event.aggregateKey);
    return true;
  });
}

/**
 * Enqueue one outbox event; on failure record the error and leave it PENDING for the next poll.
 * @param {any} event
 * @param {WorkflowQueueLike} queue
 * @param {LoggerLike | null | undefined} logger
 * @returns {Promise<boolean>} whether it was dispatched
 */
async function dispatchOne(event, queue, logger) {
  const safeJobId = `${event.orgId.toString()}_${event.eventKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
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
  const pending = await queueRepository.findPendingOutbox(limit);
  let dispatched = 0;
  for (const event of await selectDispatchable(pending)) {
    if (await dispatchOne(event, queue, logger)) dispatched += 1;
  }
  return dispatched;
}
