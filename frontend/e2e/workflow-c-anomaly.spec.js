import { test, expect } from '@playwright/test';
import { assertNoSeriousA11yViolations, loginViaUi, seedOrgWithMasterData } from './helpers.js';

test('Workflow C: extreme stock spike receipt triggers AnomalyAlert -> inspect and acknowledge', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'wfc',
    reorderPoint: 10,
    seedStock: 20,
  });

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await assertNoSeriousA11yViolations(page, 'InventoryPage');

  await page.getByRole('button', { name: /Record Movement/i }).click();
  await page.getByLabel(/Movement Type/i).selectOption('receipt');
  await page
    .getByLabel(/^Product$/i)
    .selectOption({ label: `${seed.product.sku} — ${seed.product.name}` });
  await page
    .getByLabel(/^Warehouse$/i)
    .selectOption({ label: `${seed.warehouse.code} — ${seed.warehouse.name}` });
  await page.getByLabel(/Quantity \(Integer\)/i).fill('500');
  await page.getByRole('button', { name: /Submit Movement/i }).click();
  // The balance cell, matched exactly: the seeded names embed Date.now(), and a timestamp that
  // contains "520" made a substring match hit six elements (H6, CI run 51566479948).
  await expect(page.getByRole('cell', { name: '520', exact: true })).toBeVisible();

  await page.getByRole('link', { name: /^Anomalies$/i }).click();
  await expect(page.getByRole('heading', { name: /Inventory Anomaly Alerts/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'AnomaliesPage');
  await expect(page.locator('table').getByText('OPEN').first()).toBeVisible();
  await page
    .getByRole('button', { name: /Acknowledge/i })
    .first()
    .click();
  await expect(page.locator('table').getByText('ACKNOWLEDGED').first()).toBeVisible();
});
