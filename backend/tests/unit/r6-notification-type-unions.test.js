// Purpose: overnight-5 L6/R6. The notification type in JSDoc is derived from NOTIFICATION_TYPES in shared/domain.js, never a hand-written list that misses a type (shipment_cancelled was missing).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FILES = ['src/types/events.js', 'src/modules/notifications/service.js'];

describe('notification type annotations follow NOTIFICATION_TYPES (R6)', () => {
  it.each(FILES)('%s has no hand-written notification type list', (file) => {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    expect(source).not.toMatch(/'low_stock_reorder'\s*\|/);
    expect(source).toMatch(/import\('@supplychainx\/shared\/domain'\)\.NotificationType/);
  });
});
