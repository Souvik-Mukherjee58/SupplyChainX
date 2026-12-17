// Purpose: Prove the backend's ML feature functions match the Python definitions (ml-service/app/feature_math.py) within 1e-12 on a 490-case generated fixture.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  anomalyFeatures,
  carrierReliability,
  isPeakMonth,
  round4,
  supplierOnTimeRate,
} from '../../src/integrations/mlFeatureMath.js';

const FIXTURE = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), '..', 'shared', 'fixtures', 'ml-feature-parity.json'),
    'utf8'
  )
);

/**
 * Every field whose Node value differs from the Python value by more than the tolerance.
 * @param {Record<string, number>} actual
 * @param {Record<string, number>} expected
 * @param {number} tolerance
 */
function mismatches(actual, expected, tolerance) {
  return Object.keys(expected)
    .filter((key) => !(Math.abs((actual[key] ?? Number.NaN) - (expected[key] ?? 0)) <= tolerance))
    .map((key) => `${key}: node=${actual[key]} python=${expected[key]}`);
}

describe('Node/Python ML feature parity (shared/fixtures/ml-feature-parity.json)', () => {
  it('covers at least 200 generated cases per feature family', () => {
    expect(FIXTURE.tolerance).toBe(1e-12);
    expect(FIXTURE.anomaly.length).toBeGreaterThanOrEqual(200);
    expect(FIXTURE.delay.length).toBeGreaterThanOrEqual(200);
  });

  it('anomaly features agree within 1e-12 on every case, exact rounding ties included', () => {
    const failures = FIXTURE.anomaly.flatMap(
      (
        /** @type {{ inputs: any, expected: any }} */ { inputs, expected },
        /** @type {number} */ i
      ) =>
        mismatches(anomalyFeatures(inputs), expected, FIXTURE.tolerance).map(
          (m) => `case ${i}: ${m}`
        )
    );
    expect(failures).toEqual([]);
  });

  it('delay features agree within 1e-12 on every case', () => {
    const failures = FIXTURE.delay.flatMap(
      (
        /** @type {{ inputs: any, expected: any }} */ { inputs, expected },
        /** @type {number} */ i
      ) =>
        mismatches(
          {
            supplierOnTimeRate: supplierOnTimeRate(inputs.onTimeDeliveries, inputs.totalDeliveries),
            carrierReliability: carrierReliability(inputs.carrierCode),
            isPeakSeason: isPeakMonth(inputs.createdAtMs),
          },
          expected,
          FIXTURE.tolerance
        ).map((m) => `case ${i}: ${m}`)
    );
    expect(failures).toEqual([]);
  });
});

describe('round4', () => {
  it('rounds exact binary ties half toward +infinity, like feature_math.py::round4', () => {
    expect(round4(1 / 32)).toBe(0.0313);
    expect(round4(3 / 32)).toBe(0.0938);
    expect(round4(-1 / 32)).toBe(-0.0312);
    expect(round4(5 / 64)).toBe(0.0781);
  });

  it('stays within half a unit of the input and is idempotent (property)', () => {
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (x) => {
        const r = round4(x);
        expect(Math.abs(r - x)).toBeLessThanOrEqual(0.00005 + 1e-9);
        expect(round4(r)).toBe(r);
      }),
      { seed: 20261217, numRuns: 2000 }
    );
  });
});
