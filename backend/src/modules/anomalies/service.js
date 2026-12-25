// Purpose: Business rules for anomalies; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { ANOMALY_STATUSES } from '@supplychainx/shared/domain';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { anomalyRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListAnomaliesQuery} ListAnomaliesQuery */
/** @typedef {import('../../types/requests.js').ListPredictionsQuery} ListPredictionsQuery */

/**
 * @typedef {{
 *   orgId: IdLike,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   notes?: string | undefined,
 *   requestId?: string | null | undefined
 * }} TransitionParams
 */

/**
 * @typedef {{
 *   from: readonly string[],
 *   action: string,
 *   apply: typeof anomalyRepository.acknowledgeByIdAndOrg
 * }} Transition
 */

/** @type {Transition} */
const ACKNOWLEDGE = {
  from: ['OPEN'],
  action: 'anomaly.acknowledge',
  apply: (...args) => anomalyRepository.acknowledgeByIdAndOrg(...args),
};
/** @type {Transition} */
const RESOLVE = {
  from: ANOMALY_STATUSES.filter((status) => status !== 'RESOLVED'),
  action: 'anomaly.resolve',
  apply: (...args) => anomalyRepository.resolveByIdAndOrg(...args),
};

/**
 * Move an alert along OPEN -> ACKNOWLEDGED -> RESOLVED (F20): never back, never twice, so the
 * first acknowledgement and the resolution are kept as they were recorded.
 * @param {TransitionParams} params
 * @param {Transition} transition
 */
async function transitionAlert(
  { orgId, id, actorUserId, actorRole, notes, requestId },
  transition
) {
  return withTransaction(async (session) => {
    const current = await anomalyRepository.findAlertByIdAndOrg(id, orgId, session);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
    if (!transition.from.includes(String(current.status))) {
      throw new AppError(409, 'INVALID_STATE', `Anomaly alert is already ${current.status}`);
    }
    const updated = await transition.apply(id, orgId, { userId: actorUserId, notes }, session);
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Anomaly alert not found');
    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: transition.action,
        resource: 'anomalies',
        resourceId: updated._id,
        details: { severity: updated.severity, notes: notes || '' },
      },
      session
    );
    return updated;
  });
}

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
   * @param {TransitionParams} params
   */
  async acknowledgeAlert(params) {
    return transitionAlert(params, ACKNOWLEDGE);
  },

  /**
   * F20: OPEN or ACKNOWLEDGED -> RESOLVED.
   * @param {TransitionParams} params
   */
  async resolveAlert(params) {
    return transitionAlert(params, RESOLVE);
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
