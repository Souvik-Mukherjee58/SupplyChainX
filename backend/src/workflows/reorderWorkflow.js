// @ts-check
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { auditService } from '../modules/audit/service.js';
import { notificationRepository } from '../modules/notifications/repository.js';
import { procurementRepository } from '../modules/procurement/repository.js';
import { productRepository } from '../modules/products/repository.js';
import { supplierRepository } from '../modules/suppliers/repository.js';
import {
  buildAutoReorderNotes,
  computeSuggestedReorderQty,
  findExistingAutoReorder,
  rankSuppliersByOnTimeRate,
  resolveForecastDemand,
} from './reorderHelpers.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */

export const SYSTEM_REORDER_ACTOR_ID = '000000000000000000000000';
export { computeSuggestedReorderQty, rankSuppliersByOnTimeRate };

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
 *   balanceAfter: number,
 *   horizonDays: number,
 *   calc: { suggestedQty: number, forecastedDemand: number, safetyStockUsed: number, explanation: string },
 *   rankedSuppliers: RankedSupplier[]
 * }} params
 */
function buildReorderMetadata({
  createdReq,
  product,
  warehouseId,
  balanceAfter,
  horizonDays,
  calc,
  rankedSuppliers,
}) {
  return {
    reqNumber: createdReq.reqNumber,
    requisitionId: createdReq._id.toString(),
    productId: product._id.toString(),
    warehouseId: String(warehouseId),
    suggestedQty: calc.suggestedQty,
    formulaInputs: {
      forecastDemand: calc.forecastedDemand,
      safetyStock: calc.safetyStockUsed,
      currentStock: balanceAfter,
      horizonDays,
    },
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
 * @param {{
 *   orgId: IdLike,
 *   warehouseId: IdLike,
 *   bestSupplier: RankedSupplier | null,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, name: string, unitCostPaise: number },
 *   eventKey: string,
 *   calc: { suggestedQty: number },
 *   lineTotalPaise: number,
 *   notes: string,
 *   forecastSource: string,
 *   session: MongoSession
 * }} params
 */
async function persistReorderDraft({
  orgId,
  warehouseId,
  bestSupplier,
  product,
  eventKey,
  calc,
  lineTotalPaise,
  notes,
  forecastSource,
  session,
}) {
  const supplierId = bestSupplier ? bestSupplier._id : null;
  const createdReq = await procurementRepository.createRequisition(
    {
      orgId,
      reqNumber: genAutoReqNumber(),
      warehouseId,
      supplierId,
      requesterId: new mongoose.Types.ObjectId(SYSTEM_REORDER_ACTOR_ID),
      source: 'auto_reorder',
      sourceEventKey: eventKey,
      items: [
        {
          productId: product._id,
          sku: product.sku,
          name: product.name,
          quantity: calc.suggestedQty,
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
        suggestedQty: calc.suggestedQty,
        supplierId: supplierId ? supplierId.toString() : null,
        forecastSource,
      },
    },
    session
  );
  return createdReq;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   productId: string | undefined,
 *   warehouseId: string | undefined,
 *   eventKey: string,
 *   session: MongoSession
 * }} params
 */
async function loadReorderContext({ orgId, productId, warehouseId, eventKey, session }) {
  if (!productId || !warehouseId) {
    return { skipResult: { skipped: true, reason: 'product_not_found' } };
  }
  const product = await productRepository.findByIdAndOrg(productId, orgId, session);
  if (!product) {
    return { skipResult: { skipped: true, reason: 'product_not_found' } };
  }
  const dup = await findExistingAutoReorder({
    orgId,
    warehouseId,
    productId: product._id,
    eventKey,
    session,
  });
  if (dup) {
    return { skipResult: dup };
  }
  const suppliers = await supplierRepository.findActiveByOrg(orgId, session);
  const rankedSuppliers = rankSuppliersByOnTimeRate(suppliers);
  return { product, warehouseId, rankedSuppliers };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   createdReq: { _id: import('mongoose').Types.ObjectId, reqNumber: string },
 *   product: { name: string, sku: string, reorderPoint?: number },
 *   calc: { suggestedQty: number },
 *   balanceAfter: number,
 *   metadata: Record<string, unknown>,
 *   session: MongoSession
 * }} params
 */
async function notifyAutoReorderDraft({
  orgId,
  createdReq,
  product,
  calc,
  balanceAfter,
  metadata,
  session,
}) {
  return notificationRepository.create(
    {
      orgId,
      type: 'low_stock_reorder',
      severity: 'warning',
      title: `Low stock reorder draft: ${product.sku}`,
      message: `${product.name} fell to ${balanceAfter} (reorder point ${product.reorderPoint}). Draft requisition ${createdReq.reqNumber} for ${calc.suggestedQty} units awaiting human approval.`,
      recipientRoles: ['owner', 'supply_chain_manager', 'procurement_manager', 'inventory_manager'],
      entityType: 'requisition',
      entityId: createdReq._id.toString(),
      metadata,
    },
    session
  );
}

/**
 * @param {{
 *   payload: LowStockEventPayload,
 *   eventKey: string,
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   requestId?: string | null,
 *   session: MongoSession
 * }} params
 */
export async function processLowStockReorder({
  payload,
  eventKey,
  config,
  fetchImpl = globalThis.fetch,
  requestId = null,
  session,
}) {
  const { orgId, productId, warehouseId, balanceAfter } = payload;
  const ctx = await loadReorderContext({ orgId, productId, warehouseId, eventKey, session });
  if ('skipResult' in ctx) return ctx.skipResult;

  const { product, rankedSuppliers } = ctx;
  const bestSupplier = rankedSuppliers[0] ?? null;
  const horizonDays = bestSupplier?.leadTimeDays ?? 14;
  const { forecastTotalQty, forecastSource, forecastModelInfo } = await resolveForecastDemand({
    orgId,
    product,
    warehouseId: ctx.warehouseId,
    horizonDays,
    config,
    fetchImpl,
    requestId: requestId ?? payload.requestId ?? null,
  });

  const calc = computeSuggestedReorderQty({
    currentStock: balanceAfter,
    forecastTotalQty,
    reorderPoint: product.reorderPoint,
    safetyStock: product.safetyStock,
  });
  const notes = buildAutoReorderNotes({
    bestSupplier,
    rankedCount: rankedSuppliers.length,
    forecastSource,
    forecastModelInfo,
    horizonDays,
    calc,
  });
  const createdReq = await persistReorderDraft({
    orgId,
    warehouseId: ctx.warehouseId,
    bestSupplier,
    product,
    eventKey,
    calc,
    lineTotalPaise: calc.suggestedQty * product.unitCostPaise,
    notes,
    forecastSource,
    session,
  });
  const metadata = buildReorderMetadata({
    createdReq,
    product,
    warehouseId: ctx.warehouseId,
    balanceAfter,
    horizonDays,
    calc,
    rankedSuppliers,
  });
  const notification = await notifyAutoReorderDraft({
    orgId,
    createdReq,
    product,
    calc,
    balanceAfter,
    metadata,
    session,
  });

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
