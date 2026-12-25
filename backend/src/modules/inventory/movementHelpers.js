// Purpose: Runs a stock movement inside one transaction: balance, ledger row, audit and outbox events commit together.
// @ts-check
import mongoose from 'mongoose';
import { AppError } from '../../utils/envelope.js';
import { queueRepository } from '../../queues/repository.js';
import { auditService } from '../audit/service.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { applyMovementDelta } from './movementMath.js';
import { inventoryRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateMovementInput} CreateMovementInput */
/** @typedef {import('./movementMath.js').MutableBalanceDoc} MutableBalanceDoc */

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: { _id: import('mongoose').Types.ObjectId },
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number | undefined },
 *   warehouse: { _id: import('mongoose').Types.ObjectId },
 *   sourceBalance: { quantity: number },
 *   quantityDelta: number,
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
async function emitMovementOutbox({
  orgId,
  movement,
  product,
  warehouse,
  sourceBalance,
  quantityDelta,
  requestId = null,
  session,
}) {
  const normRequestId = requestId ? String(requestId) : null;
  // Each kind of follow-up work is ordered per stock position, but the kinds are independent: a
  // stuck or dead-lettered anomaly check (for example, ML down) must never hold back a reorder.
  // G6: a dead-lettered anomaly check does not park the next ones either: each scores its own
  // movement, so they keep running one at a time while the dead letter waits for a replay.
  const position = `inventory:${orgId.toString()}:${product._id.toString()}:${warehouse._id.toString()}`;
  /** @type {Array<Record<string, unknown>>} */
  const outboxDocs = [
    {
      orgId,
      aggregateKey: `${position}:anomaly_check`,
      parkOnDeadLetter: false,
      eventType: 'inventory.anomaly_check',
      eventKey: `anomaly_check:${movement._id.toString()}`,
      requestId: normRequestId,
      payload: {
        orgId: orgId.toString(),
        productId: product._id.toString(),
        warehouseId: warehouse._id.toString(),
        movementId: movement._id.toString(),
        sku: product.sku,
        requestId: normRequestId,
      },
    },
  ];
  if (quantityDelta < 0 && sourceBalance.quantity <= (product.reorderPoint ?? 0)) {
    outboxDocs.push({
      orgId,
      aggregateKey: `${position}:low_stock`,
      eventType: 'inventory.low_stock',
      eventKey: `low_stock:${movement._id.toString()}`,
      requestId: normRequestId,
      payload: {
        orgId: orgId.toString(),
        productId: product._id.toString(),
        warehouseId: warehouse._id.toString(),
        movementId: movement._id.toString(),
        sku: product.sku,
        balanceAfter: sourceBalance.quantity,
        reorderPoint: product.reorderPoint ?? 0,
        requestId: normRequestId,
      },
    });
  }
  return queueRepository.createOutboxEvents(outboxDocs, session);
}

/**
 * @param {{ orgId: IdLike, productId: string, warehouseId: string, session: MongoSession }} params
 */
async function resolveMovementEntities({ orgId, productId, warehouseId, session }) {
  // J2: lock the hot row first (see inventoryRepository.findOrCreateBalance). A balance created
  // here for an unknown product or warehouse is rolled back with the transaction below.
  const sourceBalance = await inventoryRepository.findOrCreateBalance(
    {
      orgId,
      productId: new mongoose.Types.ObjectId(String(productId)),
      warehouseId: new mongoose.Types.ObjectId(String(warehouseId)),
    },
    session
  );
  const product = await productRepository.findByIdAndOrg(productId, orgId, session);
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found');
  const warehouse = await warehouseRepository.findByIdAndOrg(warehouseId, orgId, session);
  if (!warehouse) throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
  return { product, warehouse, sourceBalance };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: CreateMovementInput,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number | undefined },
 *   warehouse: { _id: import('mongoose').Types.ObjectId },
 *   sourceBalance: MutableBalanceDoc,
 *   delta: { quantityDelta: number, unitCostPaise: number, totalCostPaise: number },
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
async function createMovementAndAudit({
  orgId,
  actorUserId,
  actorRole,
  data,
  product,
  warehouse,
  sourceBalance,
  delta,
  requestId,
  session,
}) {
  const movement = await inventoryRepository.createMovement(
    {
      orgId,
      type: data.type,
      productId: product._id,
      warehouseId: warehouse._id,
      destinationWarehouseId: data.type === 'transfer' ? data.destinationWarehouseId : null,
      quantityDelta: delta.quantityDelta,
      unitCostPaise: delta.unitCostPaise,
      totalCostPaise: delta.totalCostPaise,
      balanceAfter: sourceBalance.quantity,
      referenceType: data.referenceType || 'manual',
      referenceId: data.referenceId || null,
      notes: data.notes || '',
      actorUserId,
    },
    session
  );

  await auditService.record(
    {
      orgId,
      actorUserId,
      actorRole,
      action: `inventory.${data.type}`,
      resource: 'inventory',
      resourceId: movement._id,
      details: {
        productId: product._id.toString(),
        warehouseId: warehouse._id.toString(),
        quantityDelta: delta.quantityDelta,
        totalCostPaise: delta.totalCostPaise,
        balanceAfter: sourceBalance.quantity,
      },
      requestId,
    },
    session
  );

  return movement;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: CreateMovementInput,
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function executeMovementInSession(
  { orgId, actorUserId, actorRole, data, requestId },
  session
) {
  const { product, warehouse, sourceBalance } = await resolveMovementEntities({
    orgId,
    productId: data.productId,
    warehouseId: data.warehouseId,
    session,
  });
  const delta = await applyMovementDelta({ orgId, sourceBalance, product, data, session });
  await inventoryRepository.saveBalance(sourceBalance, session);

  const movement = await createMovementAndAudit({
    orgId,
    actorUserId,
    actorRole,
    data,
    product,
    warehouse,
    sourceBalance,
    delta,
    requestId,
    session,
  });
  const outboxEvents = await emitMovementOutbox({
    orgId,
    movement,
    product,
    warehouse,
    sourceBalance,
    quantityDelta: delta.quantityDelta,
    requestId,
    session,
  });

  return {
    movement,
    balance: sourceBalance.toObject(),
    destinationBalance: delta.destinationBalance ? delta.destinationBalance.toObject() : null,
    outboxEvents,
  };
}
