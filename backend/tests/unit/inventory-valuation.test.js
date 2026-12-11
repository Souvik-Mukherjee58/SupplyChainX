import { describe, it, expect } from 'vitest';
import {
  computeAvgCostPaise,
  computeProportionalValuePaise,
} from '../../src/modules/inventory/service.js';

describe('Inventory Weighted Average Cost (integer paise math)', () => {
  it('computes weighted average cost with zero float drift', () => {
    // 3 units @ 100 paise = 300; + 2 units @ 103 paise = 206 -> 5 units, 506 paise -> avg 101
    const total1 = 300 + 206;
    expect(computeAvgCostPaise(total1, 5)).toBe(101);

    // Issue 2 units -> proportional value = (506 * 2) // 5 = 202
    const issued1 = computeProportionalValuePaise(total1, 2, 5);
    expect(issued1).toBe(202);
    const remaining = total1 - issued1; // 304

    // Issue remaining 3 units -> exact conservation (304)
    const issued2 = computeProportionalValuePaise(remaining, 3, 3);
    expect(issued2).toBe(304);
    expect(issued1 + issued2).toBe(total1);
  });

  it('returns 0 avg cost when quantity is 0', () => {
    expect(computeAvgCostPaise(0, 0)).toBe(0);
  });
});
