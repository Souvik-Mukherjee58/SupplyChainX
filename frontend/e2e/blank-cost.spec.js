import { test, expect } from '@playwright/test';
import { loginViaUi, seedOrgWithMasterData } from './helpers.js';

// ADR-036: a blank cost means "not provided", so the API values a receipt at the product's cost
// (the seed product costs 2000 paise) instead of at zero.
test('Inventory: a receipt entered with a blank unit cost is valued at the product cost', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, { tag: 'blankcost', reorderPoint: 1 });

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await page.getByRole('button', { name: /Record Movement/i }).click();
  await page.getByLabel(/Movement Type/i).selectOption('receipt');
  await page
    .getByLabel(/^Product$/i)
    .selectOption({ label: `${seed.product.sku} — ${seed.product.name}` });
  await page
    .getByLabel(/^Warehouse$/i)
    .selectOption({ label: `${seed.warehouse.code} — ${seed.warehouse.name}` });
  await page.getByLabel(/Quantity \(Integer\)/i).fill('4');
  await expect(page.getByLabel(/Unit Cost \(Paise, optional\)/i)).toHaveValue('');
  await page.getByRole('button', { name: /Submit Movement/i }).click();

  const row = page.getByRole('row').filter({ hasText: seed.product.sku });
  await expect(row).toContainText('₹20.00'); // weighted average cost
  await expect(row).toContainText('₹80.00'); // valuation: 4 x ₹20.00
});
