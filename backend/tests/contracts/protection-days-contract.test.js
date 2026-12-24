// Purpose: J3 / review R4. The longest protection period the backend can ask for (the longest supplier lead time plus the longest review period) is accepted by both the backend's ML request contract and the ML service's own, so a long lead time never turns into a silent 422 and a history-only fallback.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mlForecastRequestSchema } from '../../src/integrations/mlContracts.js';
import { createSupplierSchema } from '../../src/modules/suppliers/schema.js';
import { updateReorderSettingsSchema } from '../../src/modules/procurement/schema.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PYDANTIC = JSON.parse(
  fs.readFileSync(path.resolve(HERE, '../../../shared/ml-pydantic-contracts.json'), 'utf8')
);

/** The largest integer a zod schema accepts for one field, by probing upward. */
function maxAccepted(/** @type {(n: number) => boolean} */ accepts) {
  let n = 1;
  while (accepts(n + 1) && n < 10_000) n += 1;
  return n;
}

describe('protection period limits agree (R4)', () => {
  it('the longest lead time plus the longest review period fits both ML request contracts', () => {
    const supplier = {
      code: 'SUP-1',
      name: 'Supplier',
      category: 'parts',
      contact: { name: 'Contact', email: 'contact@sup.test' },
    };
    const maxLead = maxAccepted(
      (n) => createSupplierSchema.safeParse({ ...supplier, leadTimeDays: n }).success
    );
    const maxReview = maxAccepted(
      (n) => updateReorderSettingsSchema.safeParse({ reviewPeriodDays: n }).success
    );
    // Guard the probe itself: the limits are the ones the API documents.
    expect([maxLead, maxReview]).toEqual([365, 90]);
    const longest = maxLead + maxReview;
    expect(mlForecastRequestSchema.safeParse({ sku: 'X', protectionDays: longest }).success).toBe(
      true
    );
    const mlMax = PYDANTIC.forecast.request.properties.protectionDays.anyOf.find(
      (/** @type {{ type: string }} */ b) => b.type === 'integer'
    ).maximum;
    expect(mlMax).toBeGreaterThanOrEqual(longest);
  });
});
