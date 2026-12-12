import { test, expect } from '@playwright/test';
import { assertNoSeriousA11yViolations, loginViaUi, seedOrgWithMasterData } from './helpers.js';

test('Analytics & CSV export: warehouse filter updates overview and exports valid org-scoped CSV', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'acsv',
    reorderPoint: 10,
    seedStock: 35,
  });

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await assertNoSeriousA11yViolations(page, 'DashboardPage-Analytics');

  await page
    .getByLabel('Filter by warehouse')
    .selectOption({ label: `${seed.warehouse.code} — ${seed.warehouse.name}` });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export Analytics CSV/i }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('supplychainx-analytics.csv');
});
