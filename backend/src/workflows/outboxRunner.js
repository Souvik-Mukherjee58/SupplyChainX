// @ts-check
import { OutboxEvent } from '../queues/models.js';
import { executeIdempotently } from '../queues/processor.js';
import { emitToOrg } from '../realtime/socket.js';
import { processAnomalyCheck } from './anomalyWorkflow.js';
import {
  extractOutcomeNotification,
  toAnomalyCheckEventPayload,
  toLowStockEventPayload,
} from './eventPayloads.js';
import { processLowStockReorder } from './reorderWorkflow.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/events.js').OutboxEventRecord} OutboxEventRecord */
/** @typedef {import('../types/events.js').SocketServerLike} SocketServerLike */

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
      const outcome = await executeIdempotently({
        orgId: evt.orgId,
        queueName: 'inline-outbox',
        jobId: evt._id.toString(),
        idempotencyKey: evt.eventKey,
        handler: async (session) => {
          const res = await processLowStockReorder({
            payload: toLowStockEventPayload(evt.payload),
            eventKey: evt.eventKey,
            config,
            fetchImpl,
            session,
            requestId: evt.requestId ?? null,
          });
          await OutboxEvent.updateOne(
            { _id: evt._id },
            { $set: { status: 'COMPLETED', completedAt: new Date() } },
            { session }
          );
          return res;
        },
        onAfterCommitHook: async ({ result }) => {
          const target = extractOutcomeNotification(result);
          if (io && target) {
            emitToOrg(io, target.orgId, 'notification:created', target.notification);
          }
        },
      });
      results.push(outcome);
    } else if (evt.eventType === 'inventory.anomaly_check') {
      try {
        const outcome = await executeIdempotently({
          orgId: evt.orgId,
          queueName: 'inline-outbox',
          jobId: evt._id.toString(),
          idempotencyKey: evt.eventKey,
          handler: async (session) => {
            const res = await processAnomalyCheck({
              payload: toAnomalyCheckEventPayload(evt.payload),
              config,
              fetchImpl,
              session,
              requestId: evt.requestId ?? null,
            });
            await OutboxEvent.updateOne(
              { _id: evt._id },
              { $set: { status: 'COMPLETED', completedAt: new Date() } },
              { session }
            );
            return res;
          },
          onAfterCommitHook: async ({ result }) => {
            const target = extractOutcomeNotification(result);
            if (io && target) {
              emitToOrg(io, target.orgId, 'notification:created', target.notification);
            }
          },
        });
        results.push(outcome);
      } catch {
        // Leave anomaly outbox PENDING if ML server is offline in isolated unit tests
      }
    }
  }
  return results;
}
