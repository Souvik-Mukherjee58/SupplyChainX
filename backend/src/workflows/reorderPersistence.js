// Purpose: Writes the auto-reorder draft requisition and its notification in the workflow transaction.
// @ts-check
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { auditService } from '../modules/audit/service.js';
import { notificationRepository } from '../modules/notifications/repository.js';
import { procurementRepository } from '../modules/procurement/repository.js';
import { INVENTORY_ALERT_ROLES } from '@supplychainx/shared/domain';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */
/** @typedef {import('./reorderHelpers.js').ReorderPlan} ReorderPlan */

export const SYSTEM_REORDER_ACTOR_ID = '000000000000000000000000';

function genAutoReqNumber() {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REQ-${ts}-${rnd}`;
}

/**
 * @param {{
 *   createdReq: { _id: import('mongoose').Types.ObjectId, reqNumber: string },
 *   product: { _id: import('mongoose').Types.ObjectId },
 *   warehouseId: IdLike,
 *   plan: ReorderPlan,
 *   calc: { suggestedQty: number, explanation: string },
 *   rankedSuppliers: RankedSupplier[]
 * }} params
 */
function buildReorderMetadata({ createdReq, product, warehouseId, plan, calc, rankedSuppliers }) {
  return {
    reqNumber: createdReq.reqNumber,
    requisitionId: createdReq._id.toString(),
    productId: product._id.toString(),
    warehouseId: String(warehouseId),
    suggestedQty: calc.suggestedQty,
    // H1: everything the quantity was computed from (also stored on the requisition).
    formulaInputs: { ...plan, currentStock: plan.onHand },
    explanation: calc.explanation,
    rankedSuppliers: rankedSuppliers.slice(0, 3).map((s) => ({
      supplierId: s._id.toString(),
      name: s.name,
      onTimeRate: Number(s.onTimeRate.toFixed(4)),
      leadTimeDays: s.leadTimeDays ?? 7,
    })),
  };
}

/**
 * The audit row for an automatic draft: who (the system worker) and what it was computed from.
 * @param {{
 *   orgId: IdLike,
 *   createdReq: { _id: import('mongoose').Types.ObjectId, reqNumber: string },
 *   product: { sku: string },
 *   supplierId: import('mongoose').Types.ObjectId | null,
 *   plan: ReorderPlan,
 *   session: MongoSession
 * }} params
 */
async function recordDraftAudit({ orgId, createdReq, product, supplierId, plan, session }) {
  await auditService.record(
    {
      orgId,
      actorUserId: new mongoose.Types.ObjectId(SYSTEM_REORDER_ACTOR_ID),
      actorRole: 'system_worker',
      action: 'requisition.auto_reorder_draft',
      resource: 'requisitions',
      resourceId: createdReq._id,
      details: {
        reqNumber: createdReq.reqNumber,
        sku: product.sku,
        suggestedQty: plan.suggestedQty,
        supplierId: supplierId ? supplierId.toString() : null,
        forecastSource: plan.forecastSource,
        serviceLevel: plan.serviceLevel,
        reorderLevel: plan.reorderLevel,
        quantileMethod: plan.quantileMethod,
        leadTimeDefaulted: plan.leadTimeDefaulted,
      },
    },
    session
  );
}

/**
 * @param {{
 *   orgId: IdLike,
 *   warehouseId: IdLike,
 *   bestSupplier: RankedSupplier | null,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, name: string, unitCostPaise: number },
 *   eventKey: string,
 *   plan: ReorderPlan,
 *   lineTotalPaise: number,
 *   notes: string,
 *   session: MongoSession
 * }} params
 */
export async function persistReorderDraft({
  orgId,
  warehouseId,
  bestSupplier,
  product,
  eventKey,
  plan,
  lineTotalPaise,
  notes,
  session,
}) {
  const supplierId = bestSupplier?._id ?? null;
  const createdReq = await procurementRepository.createRequisition(
    {
      orgId,
      reqNumber: genAutoReqNumber(),
      warehouseId,
      supplierId,
      requesterId: new mongoose.Types.ObjectId(SYSTEM_REORDER_ACTOR_ID),
      source: 'auto_reorder',
      sourceEventKey: eventKey,
      reorderPlan: plan,
      items: [
        {
          productId: product._id,
          sku: product.sku,
          name: product.name,
          quantity: plan.suggestedQty,
          unitCostPaise: product.unitCostPaise,
          lineTotalPaise,
        },
      ],
      totalAmountPaise: lineTotalPaise,
      status: 'DRAFT',
      notes,
      version: 1,
    },
    session
  );

  await recordDraftAudit({ orgId, createdReq, product, supplierId, plan, session });
  return createdReq;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   createdReq: { _id: import('mongoose').Types.ObjectId, reqNumber: string, status: string },
 *   product: { _id: import('mongoose').Types.ObjectId, name: string, sku: string, reorderPoint?: number },
 *   warehouseId: IdLike,
 *   plan: ReorderPlan,
 *   calc: { suggestedQty: number, explanation: string },
 *   rankedSuppliers: RankedSupplier[],
 *   session: MongoSession
 * }} params
 */
export async function createReorderNotification({
  orgId,
  createdReq,
  product,
  warehouseId,
  plan,
  calc,
  rankedSuppliers,
  session,
}) {
  const balanceAfter = plan.onHand;
  const metadata = buildReorderMetadata({
    createdReq,
    product,
    warehouseId,
    plan,
    calc,
    rankedSuppliers,
  });
  const notification = await notificationRepository.create(
    {
      orgId,
      type: 'low_stock_reorder',
      severity: 'warning',
      title: `Low stock reorder draft: ${product.sku}`,
      message: `${product.name} fell to ${balanceAfter} (reorder point ${product.reorderPoint}). Draft requisition ${createdReq.reqNumber} for ${calc.suggestedQty} units awaiting human approval.${rankedSuppliers.length === 0 ? ' No supplier is linked to this product: assign a supplier before approving.' : ''}`,
      recipientRoles: [...INVENTORY_ALERT_ROLES],
      entityType: 'requisition',
      entityId: createdReq._id.toString(),
      metadata,
    },
    session
  );
  return {
    deduplicated: false,
    requisitionId: createdReq._id.toString(),
    reqNumber: createdReq.reqNumber,
    status: createdReq.status,
    suggestedQty: calc.suggestedQty,
    formulaInputs: metadata.formulaInputs,
    explanation: calc.explanation,
    notification,
  };
}
