// @ts-check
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
    const poItem = itemsMap.get(reqItem.productId);
    if (!poItem) {
      throw new AppError(400, 'INVALID_RECEIPT_ITEM', 'Product is not part of this PO');
    }
    if (poItem.receivedQty + reqItem.quantityReceived > poItem.orderedQty) {
      throw new AppError(
        400,
        'OVER_RECEIPT',
        `Cannot receive more than ordered quantity for SKU ${poItem.sku}`
      );
    }

    poItem.receivedQty += reqItem.quantityReceived;
    const lineTotalPaise = reqItem.quantityReceived * poItem.unitCostPaise;
    totalCostPaise += lineTotalPaise;

    receiptItems.push({
      productId: poItem.productId,
      quantityReceived: reqItem.quantityReceived,
      unitCostPaise: poItem.unitCostPaise,
      lineTotalPaise,
    });

    await inventoryService.recordMovement(
      {
        orgId,
        actorUserId,
        actorRole,
        data: {
          type: 'receipt',
          productId: poItem.productId.toString(),
          warehouseId: po.warehouseId.toString(),
          quantity: reqItem.quantityReceived,
          unitCostPaise: poItem.unitCostPaise,
          referenceType: 'goods_receipt',
          referenceId: receiptNumber,
          notes: notes || `Goods receipt for ${po.poNumber}`,
        },
        requestId,
      },
      session
    );
  }

  return {
    updatedItems: Array.from(itemsMap.values()),
    receiptItems,
    totalCostPaise,
  };
}
