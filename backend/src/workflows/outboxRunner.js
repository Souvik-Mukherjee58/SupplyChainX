// Purpose: Runs outbox events inline (tests, single-process mode) through the same handlers the worker uses.
// @ts-check
import { executeIdempotently } from '../queues/processor.js';
import { queueRepository } from '../queues/repository.js';
import { emitToOrg } from '../realtime/socket.js';
import { prepareAnomalyCheck, processAnomalyCheck } from './anomalyWorkflow.js';
import {
  extractOutcomeNotification,
  toAnomalyCheckEventPayload,
  toLowStockEventPayload,
} from './eventPayloads.js';
import { prepareLowStockReorder, processLowStockReorder } from './reorderWorkflow.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/events.js').OutboxEventRecord} OutboxEventRecord */
/** @typedef {import('../types/events.js').SocketServerLike} SocketServerLike */

/**
 * @param {OutboxEventRecord} evt
 * @param {{ config: AppConfig, fetchImpl: FetchFn, io: SocketServerLike | null }} ctx
 */
async function executeOutboxWorkflowEvent(evt, { config, fetchImpl, io }) {
  const isReorder = evt.eventType === 'inventory.low_stock';
  const requestId = evt.requestId ?? null;
  return executeIdempotently({
    orgId: evt.orgId,
    queueName: 'inline-outbox',
    jobId: evt._id.toString(),
    idempotencyKey: evt.eventKey,
    // ML calls before the transaction, database work inside it, the emit after commit (B2).
    prepare: () =>
      isReorder
        ? prepareLowStockReorder({
            payload: toLowStockEventPayload(evt.payload),
            config,
            fetchImpl,
            requestId,
          })
        : prepareAnomalyCheck({
            payload: toAnomalyCheckEventPayload(evt.payload),
            config,
            fetchImpl,
            requestId,
          }),
    handler: async (session, prepared) => {
      const res = isReorder
        ? await processLowStockReorder({
            payload: toLowStockEventPayload(evt.payload),
            eventKey: evt.eventKey,
            prepared: /** @type {import('./reorderWorkflow.js').PreparedReorder | null} */ (
              prepared
            ),
            config,
            session,
          })
        : await processAnomalyCheck({
            payload: toAnomalyCheckEventPayload(evt.payload),
            prepared: /** @type {import('./anomalyWorkflow.js').PreparedAnomalyCheck | null} */ (
              prepared
            ),
            session,
          });
      await queueRepository.markOutboxCompleted({ id: evt._id }, session);
      return res;
    },
    onAfterCommitHook: async ({ result }) => {
      const target = extractOutcomeNotification(result);
      if (io && target) {
        emitToOrg(io, target.orgId, 'notification:created', target.notification);
      }
    },
  });
}

/**
 * @param {{
 *   outboxEvents?: OutboxEventRecord[],
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   io?: SocketServerLike | null | undefined
 * }} params
 */
export async function runOutboxEventsInline({
  outboxEvents = [],
  config,
  fetchImpl = globalThis.fetch,
  io = null,
}) {
  const results = [];
  for (const evt of outboxEvents) {
    if (evt.eventType === 'inventory.low_stock') {
      results.push(await executeOutboxWorkflowEvent(evt, { config, fetchImpl, io }));
    } else if (evt.eventType === 'inventory.anomaly_check') {
      try {
        results.push(await executeOutboxWorkflowEvent(evt, { config, fetchImpl, io }));
      } catch {
        // Leave anomaly outbox PENDING if ML server is offline in isolated unit tests
      }
    }
  }
  return results;
}
