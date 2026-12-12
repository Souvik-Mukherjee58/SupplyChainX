// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { OutboxEvent, ProcessedJob } from '../../queues/models.js';
import { auditService } from '../audit/service.js';
import { processAnomalyCheck } from '../../workflows/anomalyWorkflow.js';
import { processLowStockReorder } from '../../workflows/reorderWorkflow.js';
import { dlqRepository } from './repository.js';

export function createDlqService(config, { fetchImpl = globalThis.fetch } = {}) {
  return {
    /**
     * @param {{ orgId: string, page: number, limit: number, status?: string, queueName?: string }} params
     */
    async list({ orgId, page, limit, status, queueName }) {
      const { items, total } = await dlqRepository.findPaginated({
        orgId,
        page,
        limit,
        status,
        queueName,
      });
      return { items, meta: buildPaginationMeta({ page, limit, total }) };
    },

    /**
     * @param {{ orgId: string, id: string }} params
     */
    async getById({ orgId, id }) {
      const record = await dlqRepository.findByIdAndOrg(id, orgId);
      if (!record) {
        throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
      }
      return record;
    },

    /**
     * @param {{ orgId: string, id: string, actorUserId: string, actorRole: string, requestId?: string }} params
     */
    async replay({ orgId, id, actorUserId, actorRole, requestId }) {
      return withTransaction(async (session) => {
        const record = await dlqRepository.findByIdAndOrg(id, orgId, session);
        if (!record) {
          throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
        }
        if (record.status === 'REPLAYED') {
          throw new AppError(409, 'ALREADY_REPLAYED', 'Dead-letter job has already been replayed');
        }

        // Clear any prior idempotency/outbox failure markers for clean replay
        await ProcessedJob.deleteOne({ idempotencyKey: record.idempotencyKey }, { session });

        /** @type {any} */
        let replayOutcome = { replayedJobName: record.jobName };
        const payload = record.payload?.payload || record.payload || {};
        if (record.jobName === 'inventory.low_stock') {
          replayOutcome = await processLowStockReorder({
            payload,
            eventKey: record.idempotencyKey,
            config,
            fetchImpl,
            session,
          });
        } else if (record.jobName === 'inventory.anomaly_check') {
          replayOutcome = await processAnomalyCheck({
            payload,
            config,
            fetchImpl,
            session,
          });
        }

        if (record.payload?.outboxEventId) {
          await OutboxEvent.updateOne(
            { _id: record.payload.outboxEventId, orgId },
            { $set: { status: 'COMPLETED', completedAt: new Date(), lastError: null } },
            { session }
          );
        }

        const updated = await dlqRepository.markReplayed({ id, orgId, actorUserId }, session);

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
            },
            requestId,
          },
          session
        );

        return { record: updated, outcome: replayOutcome };
      });
    },
  };
}
