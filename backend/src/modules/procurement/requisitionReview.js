// Purpose: Requisition review (approve/reject) with separation of duties and optimistic locking, apart from create/submit.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * Separation of duties: neither the requester nor the user who submitted a requisition may
 * approve it. Auto-reorders have a system requester, so the submitter check is what applies there.
 * @param {{ requesterId: unknown, submittedBy?: unknown }} current
 * @param {IdLike} actorUserId
 */
function assertNotOwnRequisition(current, actorUserId) {
  const isOwnRequest = String(current.requesterId) === String(actorUserId);
  const isOwnSubmission =
    Boolean(current.submittedBy) && String(current.submittedBy) === String(actorUserId);
  if (isOwnRequest || isOwnSubmission) {
    throw new AppError(
      403,
      'SELF_APPROVAL_FORBIDDEN',
      'Approver cannot be the requester or the submitter'
    );
  }
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   id: string,
 *   version: number,
 *   requestId?: string | null | undefined
 * }} params
 */
export async function executeApproveRequisition({
  orgId,
  actorUserId,
  actorRole,
  id,
  version,
  requestId,
}) {
  return withTransaction(async (session) => {
    const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
    if (current.version !== version) {
      throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
    }

    if (!canTransitionRequisition(current.status, 'APPROVED')) {
      throw new AppError(
        409,
        'INVALID_TRANSITION',
        `Cannot transition requisition from ${current.status} to APPROVED`
      );
    }

    assertNotOwnRequisition(current, actorUserId);

    const updated = await procurementRepository.updateRequisitionVersioned(
      {
        id,
        orgId,
        expectedVersion: version,
        expectedStatus: current.status,
        updates: { status: 'APPROVED', approverId: actorUserId },
      },
      session
    );
    if (!updated) {
      throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
    }

    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: 'requisition.approve',
        resource: 'requisitions',
        resourceId: updated._id,
        details: { reqNumber: updated.reqNumber, version: updated.version },
      },
      session
    );

    return updated;
  });
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   id: string,
 *   version: number,
 *   reason?: string | undefined,
 *   requestId?: string | null | undefined
 * }} params
 */
export async function executeRejectRequisition({
  orgId,
  actorUserId,
  actorRole,
  id,
  version,
  reason,
  requestId,
}) {
  return withTransaction(async (session) => {
    const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
    if (current.version !== version) {
      throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
    }

    if (!canTransitionRequisition(current.status, 'REJECTED')) {
      throw new AppError(
        409,
        'INVALID_TRANSITION',
        `Cannot transition requisition from ${current.status} to REJECTED`
      );
    }

    if (String(current.requesterId) === String(actorUserId)) {
      throw new AppError(
        403,
        'SELF_APPROVAL_FORBIDDEN',
        'Approver cannot reject their own requisition'
      );
    }

    const updated = await procurementRepository.updateRequisitionVersioned(
      {
        id,
        orgId,
        expectedVersion: version,
        expectedStatus: current.status,
        updates: { status: 'REJECTED', approverId: actorUserId, rejectionReason: reason || '' },
      },
      session
    );
    if (!updated) {
      throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
    }

    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: 'requisition.reject',
        resource: 'requisitions',
        resourceId: updated._id,
        details: { reqNumber: updated.reqNumber, reason: reason || '' },
      },
      session
    );

    return updated;
  });
}
