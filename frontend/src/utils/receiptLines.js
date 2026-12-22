// Purpose: Identifies one purchase-order line in the receive form, so lines that repeat a product stay separate.
// @ts-check

/**
 * Key for one PO line in the receive form: its line id, or the product for POs created before
 * lines had ids. The same product can be on several lines, so the product alone is not enough.
 * @param {{ _id?: string | undefined, productId: string }} item
 * @returns {string}
 */
export function receiptLineKey(item) {
  return item._id ?? item.productId;
}
