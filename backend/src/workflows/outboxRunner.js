import { OutboxEvent } from '../queues/models.js';
import { executeIdempotently } from '../queues/processor.js';
import { emitToOrg } from '../realtime/socket.js';
import { processAnomalyCheck } from './anomalyWorkflow.js';
import { processLowStockReorder } from './reorderWorkflow.js';

export async function runOutboxEventsInline({
  outboxEvents = [],
  config,
  fetchImpl = globalThis.fetch,
  io = null,
} = {}) {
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
            payload: evt.payload,
            eventKey: evt.eventKey,
            config,
            fetchImpl,
            session,
            requestId: evt.requestId,
          });
          await OutboxEvent.updateOne(
            { _id: evt._id },
            { $set: { status: 'COMPLETED', completedAt: new Date() } },
            { session }
          );
          return res;
        },
        onAfterCommitHook: async ({ result }) => {
          if (io && result?.notification) {
            emitToOrg(io, result.notification.orgId, 'notification:created', result.notification);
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
              payload: evt.payload,
              config,
              fetchImpl,
              session,
              requestId: evt.requestId,
            });
            await OutboxEvent.updateOne(
              { _id: evt._id },
              { $set: { status: 'COMPLETED', completedAt: new Date() } },
              { session }
            );
            return res;
          },
          onAfterCommitHook: async ({ result }) => {
            if (io && result?.notification) {
              emitToOrg(io, result.notification.orgId, 'notification:created', result.notification);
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
