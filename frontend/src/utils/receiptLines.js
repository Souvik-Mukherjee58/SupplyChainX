// Purpose: One rule for the receive-goods dialog: how a PO line is identified, what it starts at, and which quantities are sent, so what is shown is what is received.
// @ts-check

/** @typedef {{ _id?: string | undefined, productId: string, sku?: string, orderedQty: number, receivedQty: number }} ReceiptLine */

/**
 * Key for one PO line in the receive form: its line id, or the product for POs created before
 * lines had ids. The same product can be on several lines, so the product alone is not enough.
 * @param {{ _id?: string | undefined, productId: string }} item
 * @returns {string}
 */
export function receiptLineKey(item) {
  return item._id ?? item.productId;
}

/** @param {ReceiptLine} line */
const remainingOf = (line) => Math.max(0, line.orderedQty - line.receivedQty);

/**
 * Starting quantity of every line: what is still to be delivered.
 * @param {{ items: ReceiptLine[] }} po
 * @returns {Record<string, number>}
 */
export function initialReceiptQuantities(po) {
  /** @type {Record<string, number>} */
  const quantities = {};
  for (const line of po.items) quantities[receiptLineKey(line)] = remainingOf(line);
  return quantities;
}

/**
 * The receipt items for the quantities on screen. A line nobody edited is received at its
 * displayed remaining quantity; zero leaves a line out. Any quantity outside 0..remaining, or a
 * receipt with nothing in it, is an error and nothing is sent.
 * @param {{ items: ReceiptLine[] }} po
 * @param {Record<string, number>} quantities
 * @returns {{ items: Array<{ lineId?: string, productId?: string, quantityReceived: number }>, error: string }}
 */
export function buildReceiptItems(po, quantities) {
  const items = [];
  for (const line of po.items) {
    const remaining = remainingOf(line);
    const qty = quantities[receiptLineKey(line)] ?? remaining;
    if (!Number.isInteger(qty) || qty < 0 || qty > remaining) {
      return {
        items: [],
        error: `${line.sku ?? line.productId}: receive between 0 and ${remaining}`,
      };
    }
    if (qty > 0) {
      items.push({
        ...(line._id ? { lineId: line._id } : { productId: line.productId }),
        quantityReceived: qty,
      });
    }
  }
  if (items.length === 0) return { items, error: 'Enter a quantity for at least one line' };
  return { items, error: '' };
}
