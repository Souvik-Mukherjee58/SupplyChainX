// Purpose: Each receipt line names the PO line or the product it receives against; a line with neither is rejected with a message saying so.
import { describe, expect, it } from 'vitest';
import { receiveGoodsSchema } from '../../src/modules/procurement/schema.js';

const LINE = '65ab00000000000000000001';

describe('receiveGoodsSchema items', () => {
  it.each([[{ lineId: LINE }], [{ productId: LINE }], [{ lineId: LINE, productId: LINE }]])(
    'accepts a line with %j',
    (ref) => {
      const result = receiveGoodsSchema.safeParse({
        version: 1,
        items: [{ ...ref, quantityReceived: 2 }],
      });
      expect(result.success).toBe(true);
    }
  );

  it('rejects a line with neither a lineId nor a productId', () => {
    const result = receiveGoodsSchema.safeParse({ version: 1, items: [{ quantityReceived: 2 }] });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message)).toContain(
      'Each receipt item needs a lineId or a productId'
    );
  });
});
