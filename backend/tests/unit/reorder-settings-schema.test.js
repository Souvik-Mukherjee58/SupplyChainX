// Purpose: H1. The org reorder-settings payload: either field or both, service level within 0.5 to 0.995, review period a whole number of days from 1 to 90, nothing else.
import { describe, expect, it } from 'vitest';
import { updateReorderSettingsSchema } from '../../src/modules/procurement/schema.js';

const parse = (/** @type {unknown} */ body) => updateReorderSettingsSchema.safeParse(body);

describe('updateReorderSettingsSchema', () => {
  it.each([
    [{ serviceLevel: 0.5 }],
    [{ serviceLevel: 0.995 }],
    [{ reviewPeriodDays: 1 }],
    [{ reviewPeriodDays: 90 }],
    [{ serviceLevel: 0.9, reviewPeriodDays: 14 }],
  ])('accepts %j', (body) => {
    expect(parse(body)).toMatchObject({ success: true, data: body });
  });

  it.each([
    [{ serviceLevel: 0.499 }],
    [{ serviceLevel: 0.996 }],
    [{ serviceLevel: '0.9' }],
    [{ reviewPeriodDays: 0 }],
    [{ reviewPeriodDays: 91 }],
    [{ reviewPeriodDays: 7.5 }],
    [{ serviceLevel: 0.9, extra: true }],
  ])('rejects %j', (body) => {
    expect(parse(body).success).toBe(false);
  });

  it('rejects an empty body with a message naming the fields', () => {
    const result = parse({});
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'Provide serviceLevel, reviewPeriodDays or both',
    ]);
  });
});
