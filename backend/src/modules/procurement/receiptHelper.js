// Purpose: Validates and applies received quantities per PO line so over-receipt is rejected before stock moves.
// @ts-check
import { Money } from '../../domain/money.js';
import { Quantity } from '../../domain/quantity.js';
import { AppError } from '../../utils/envelope.js';
import { inventoryService } from '../inventory/service.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * @typedef {object} PoLineItem
 * @property {import('mongoose').Types.ObjectId} productId
 * @property {string} sku
 * @property {string} name
 * @property {number} orderedQty
 * @property {number} receivedQty
 * @property {number} unitCostPaise
 * @property {number} lineTotalPaise
 */

/**
 * @typedef {object} SingleReceiptContext
 * @property {IdLike} orgId
 * @property {IdLike} actorUserId
 * @property {UserRole} actorRole
 * @property {{ poNumber: string, warehouseId: import('mongoose').Types.ObjectId }} po
 * @property {Map<string, PoLineItem>} itemsMap
 * @property {string} receiptNumber
 * @property {string | undefined} notes
 * @property {string | null | undefined} requestId
 * @property {MongoSession} session
 */

/**
 * @param {SingleReceiptContext} ctx
 * @param {{ productId: string, quantityReceived: number }} reqItem
 */
async function processSingleReceiptLine(ctx, reqItem) {
  const poItem = ctx.itemsMap.get(reqItem.productId);
  if (!poItem) {
    throw new AppError(400, 'INVALID_RECEIPT_ITEM', 'Product is not part of this PO');
  }
  const nextReceived = Quantity.from(poItem.receivedQty).add(
    Quantity.from(reqItem.quantityReceived)
  );
  if (Quantity.from(poItem.orderedQty).isLessThan(nextReceived)) {
    throw new AppError(
      400,
      'OVER_RECEIPT',
      `Cannot receive more than ordered quantity for SKU ${poItem.sku}`
    );
  }
  poItem.receivedQty = nextReceived.toNumber();
  const lineTotalPaise = Money.fromMinor(poItem.unitCostPaise)
    .times(Quantity.from(reqItem.quantityReceived))
    .toMinor();

  await inventoryService.recordMovement(
    {
      orgId: ctx.orgId,
      actorUserId: ctx.actorUserId,
      actorRole: ctx.actorRole,
      data: {
        type: 'receipt',
        productId: poItem.productId.toString(),
        warehouseId: ctx.po.warehouseId.toString(),
        quantity: reqItem.quantityReceived,
        unitCostPaise: poItem.unitCostPaise,
        referenceType: 'goods_receipt',
        referenceId: ctx.receiptNumber,
        notes: ctx.notes || `Goods receipt for ${ctx.po.poNumber}`,
      },
      requestId: ctx.requestId,
    },
    ctx.session
  );

  return {
    productId: poItem.productId,
    quantityReceived: reqItem.quantityReceived,
    unitCostPaise: poItem.unitCostPaise,
    lineTotalPaise,
  };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   po: { poNumber: string, warehouseId: import('mongoose').Types.ObjectId, items: PoLineItem[] },
 *   items: Array<{ productId: string, quantityReceived: number }>,
 *   receiptNumber: string,
 *   notes?: string | undefined,
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
export async function applyReceiptLineItems({
  orgId,
  actorUserId,
  actorRole,
  po,
  items,
  receiptNumber,
  notes,
  requestId,
  session,
}) {
  const itemsMap = new Map(po.items.map((item) => [item.productId.toString(), { ...item }]));
  const receiptItems = [];
  let totalCostPaise = 0;

  for (const reqItem of items) {
    const entry = await processSingleReceiptLine(
      { orgId, actorUserId, actorRole, po, itemsMap, receiptNumber, notes, requestId, session },
      reqItem
    );
    totalCostPaise += entry.lineTotalPaise;
    receiptItems.push(entry);
  }

  return {
    updatedItems: Array.from(itemsMap.values()),
    receiptItems,
    totalCostPaise,
  };
}
