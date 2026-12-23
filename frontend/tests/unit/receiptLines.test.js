// Purpose: The receive-dialog rule on its own: untouched lines receive their remaining quantity, edits win, and invalid quantities send nothing.
import { describe, expect, it } from 'vitest';
import {
  buildReceiptItems,
  initialReceiptQuantities,
  receiptLineKey,
} from '../../src/utils/receiptLines.js';

const po = {
  items: [
    { _id: 'l1', productId: 'p1', sku: 'A', orderedQty: 5, receivedQty: 2 },
    { productId: 'p2', sku: 'B', orderedQty: 4, receivedQty: 4 },
  ],
};

describe('receipt lines', () => {
  it('keys lines by id, or by product for legacy lines, and starts at the remaining quantity', () => {
    expect(po.items.map(receiptLineKey)).toEqual(['l1', 'p2']);
    expect(initialReceiptQuantities(po)).toEqual({ l1: 3, p2: 0 });
  });

  it('receives untouched lines at their remaining quantity and leaves fully received ones out', () => {
    expect(buildReceiptItems(po, {})).toEqual({
      items: [{ lineId: 'l1', quantityReceived: 3 }],
      error: '',
    });
  });

  it.each([
    ['not a number', Number.NaN],
    ['negative', -1],
    ['fractional', 1.5],
    ['over the remaining quantity', 4],
  ])('refuses a quantity that is %s', (_name, qty) => {
    expect(buildReceiptItems(po, { l1: qty })).toEqual({
      items: [],
      error: 'A: receive between 0 and 3',
    });
  });
});
