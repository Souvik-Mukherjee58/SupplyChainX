// Purpose: Business rules for anomalies; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { anomalyRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListAnomaliesQuery} ListAnomaliesQuery */
/** @typedef {import('../../types/requests.js').ListPredictionsQuery} ListPredictionsQuery */

export const anomalyService = {
  /**
   * @param {ListAnomaliesQuery & { orgId: IdLike }} params
   */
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

  /**
   * @param {{ orgId: IdLike, id: string }} params
   */
  async getAlertById({ orgId, id }) {
    const doc = await anomalyRepository.findAlertByIdPopulated(id, orgId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
    }
    return doc;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   id: string,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   notes?: string | undefined,
   *   requestId?: string | null | undefined
   * }} params
   */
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
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
      }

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

  /**
   * @param {ListPredictionsQuery & { orgId: IdLike }} params
   */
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
