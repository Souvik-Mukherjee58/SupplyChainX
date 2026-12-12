import { test, expect } from '@playwright/test';
import { assertNoSeriousA11yViolations, loginViaUi, seedOrgWithMasterData } from './helpers.js';

test('Workflow A: stock drop below reorderPoint -> auto DRAFT requisition -> human submit & approve -> PO', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'wfa',
    reorderPoint: 15,
    seedStock: 20,
    withApproveScm: true,
  });

  // Login as SCM so human approver can verify & submit; Owner approves later
  await loginViaUi(page, { email: seed.scmEmail, password: seed.password });

  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await assertNoSeriousA11yViolations(page, 'InventoryPage');

  await page.getByRole('button', { name: /Record Movement/i }).click();
  await page.getByLabel(/Movement Type/i).selectOption('issue');
  await page
    .getByLabel(/^Product$/i)
    .selectOption({ label: `${seed.product.sku} — ${seed.product.name}` });
  await page
    .getByLabel(/^Warehouse$/i)
    .selectOption({ label: `${seed.warehouse.code} — ${seed.warehouse.name}` });
  await page.getByLabel(/Quantity \(Integer\)/i).fill('10');
  await page.getByRole('button', { name: /Submit Movement/i }).click();

  await expect(page.getByText(/Low \(<= 15\)/i)).toBeVisible();
  await expect(page.getByTestId('unread-notifications-badge')).toBeVisible();

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await assertNoSeriousA11yViolations(page, 'ProcurementPage-Draft');
  await expect(page.getByText('DRAFT')).toBeVisible();
  await page.getByRole('button', { name: /^Submit$/i }).click();
  await expect(page.getByText('SUBMITTED')).toBeVisible();

  await page.getByRole('button', { name: /Logout/i }).click();
  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await page.getByRole('button', { name: /^Approve$/i }).click();
  await expect(page.getByText('APPROVED').first()).toBeVisible();
  await page.getByRole('button', { name: /Convert to PO/i }).click();
  await page.getByRole('button', { name: /Issue Purchase Order/i }).click();
  await expect(page.getByText('OPEN').first()).toBeVisible();
});
