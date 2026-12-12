// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { anomalyRepository } from './repository.js';

export const anomalyService = {
  async listAlerts({ orgId, page, limit, status, severity, productId, warehouseId }) {
    const { items, total } = await anomalyRepository.findAlertsPaginated({
      orgId,
      page,
      limit,
      status,
      severity,
      productId,
      warehouseId,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async getAlertById({ orgId, id }) {
    const doc = await anomalyRepository.findAlertByIdPopulated(id, orgId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
    }
    return doc;
  },

  async acknowledgeAlert({ orgId, id, actorUserId, actorRole, notes, requestId }) {
    return withTransaction(async (session) => {
      const current = await anomalyRepository.findAlertByIdAndOrg(id, orgId, session);
      if (!current) {
        throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
      }

      const updated = await anomalyRepository.acknowledgeByIdAndOrg(
        id,
        orgId,
        { userId: actorUserId, notes },
        session
      );

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'anomaly.acknowledge',
          resource: 'anomalies',
          resourceId: updated._id,
          details: { severity: updated.severity, notes: notes || '' },
          requestId,
        },
        session
      );

      return updated;
    });
  },

  async listPredictionLogs({ orgId, page, limit, modelName }) {
    const { items, total } = await anomalyRepository.findPredictionsPaginated({
      orgId,
      page,
      limit,
      modelName,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },
};
