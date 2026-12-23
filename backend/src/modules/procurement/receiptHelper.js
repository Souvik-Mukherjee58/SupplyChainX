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
 * @property {import('mongoose').Types.ObjectId} [_id]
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
 * @property {PoLineItem[]} lines working copy of the PO's lines, updated in place
 * @property {string} receiptNumber
 * @property {string | undefined} notes
 * @property {string | null | undefined} requestId
 * @property {MongoSession} session
 */

/**
 * Find the PO line a receipt item refers to: by line id when given, otherwise by product, which
 * must then be on exactly one line. Matching by product alone used to collapse every line of that
 * product into one, losing the others.
 * @param {PoLineItem[]} lines
 * @param {ReceiptItemInput} reqItem
 * @returns {PoLineItem}
 */
function resolveReceiptLine(lines, reqItem) {
  if (reqItem.lineId) {
    const line = lines.find((l) => l._id && String(l._id) === reqItem.lineId);
    if (!line || (reqItem.productId && String(line.productId) !== reqItem.productId)) {
      throw new AppError(400, 'INVALID_RECEIPT_ITEM', 'Line is not part of this PO');
    }
    return line;
  }
  const matches = lines.filter((l) => String(l.productId) === reqItem.productId);
  if (matches.length === 0) {
    throw new AppError(400, 'INVALID_RECEIPT_ITEM', 'Product is not part of this PO');
  }
  const [only] = matches;
  if (matches.length > 1 || !only) {
    throw new AppError(
      400,
      'AMBIGUOUS_RECEIPT_LINE',
      'This product is on several lines of the PO; receive against a lineId'
    );
  }
  return only;
}

/** @typedef {{ lineId?: string | undefined, productId?: string | undefined, quantityReceived: number }} ReceiptItemInput */

/**
 * @param {SingleReceiptContext} ctx
 * @param {ReceiptItemInput} reqItem
 */
async function processSingleReceiptLine(ctx, reqItem) {
  const poItem = resolveReceiptLine(ctx.lines, reqItem);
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
    ...(poItem._id ? { poLineId: poItem._id } : {}),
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
 *   items: ReceiptItemInput[],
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
  const lines = po.items.map((item) => ({ ...item }));
  const receiptItems = [];
  let totalCostPaise = 0;

  for (const reqItem of items) {
    const entry = await processSingleReceiptLine(
      { orgId, actorUserId, actorRole, po, lines, receiptNumber, notes, requestId, session },
      reqItem
    );
    totalCostPaise += entry.lineTotalPaise;
    receiptItems.push(entry);
  }

  return {
    updatedItems: lines,
    receiptItems,
    totalCostPaise,
  };
}
