import { test, expect } from '@playwright/test';
import { assertNoSeriousA11yViolations, uniqueSuffix } from './helpers.js';

test('Procurement full lifecycle: register -> warehouse, supplier, SKU -> req -> approve -> PO -> receive -> inventory', async ({
  page,
}) => {
  const id = uniqueSuffix('proc');
  const ownerEmail = `owner-${id}@e2e.test`;
  const scmEmail = `scm-${id}@e2e.test`;
  const whCode = `WH-${id.slice(-6).toUpperCase()}`;
  const whName = `Hub ${id}`;
  const supCode = `SUP-${id.slice(-6).toUpperCase()}`;
  const supName = `Co ${id}`;
  const skuCode = `SKU-${id.slice(-6).toUpperCase()}`;
  const prodName = `Bolt ${id}`;

  await page.goto('/register');
  await assertNoSeriousA11yViolations(page, 'RegisterPage');
  await page.getByLabel(/Organization Name/i).fill(`Org ${id}`);
  await page.getByLabel(/Owner Full Name/i).fill('E2E Owner');
  await page.getByLabel(/Work Email/i).fill(ownerEmail);
  await page.getByLabel(/Password/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Register Organization/i }).click();

  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'DashboardPage');

  await page.getByRole('link', { name: /^Warehouses$/i }).click();
  await assertNoSeriousA11yViolations(page, 'WarehousesPage');
  await page.getByRole('button', { name: /Add Warehouse/i }).click();
  await page.getByLabel(/Warehouse Code/i).fill(whCode);
  await page.getByLabel(/^Name$/i).fill(whName);
  await page.getByLabel(/^City$/i).fill('Bengaluru');
  await page.getByRole('button', { name: /Create Warehouse/i }).click();
  await expect(page.getByText(whName)).toBeVisible();

  await page.getByRole('link', { name: /^Suppliers$/i }).click();
  await assertNoSeriousA11yViolations(page, 'SuppliersPage');
  await page.getByRole('button', { name: /Add Supplier/i }).click();
  await page.getByLabel(/Supplier Code/i).fill(supCode);
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Company Name/i).fill(supName);
  await page.getByLabel(/Contact Name/i).fill('Kiran');
  await page.getByLabel(/Contact Email/i).fill('kiran@parts.test');
  await page.getByRole('button', { name: /Create Supplier/i }).click();
  await expect(page.getByText(supName)).toBeVisible();

  await page.getByRole('link', { name: /Products & SKUs/i }).click();
  await assertNoSeriousA11yViolations(page, 'ProductsPage');
  await page.getByRole('button', { name: /Add Product/i }).click();
  await page.getByLabel(/^SKU$/i).fill(skuCode);
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Product Name/i).fill(prodName);
  await page.getByLabel(/Unit Cost \(Paise\)/i).fill('2000');
  await page.getByLabel(/Reorder Point/i).fill('15');
  await page.getByRole('button', { name: /Create Product/i }).click();
  await expect(page.getByText(prodName)).toBeVisible();

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await assertNoSeriousA11yViolations(page, 'ProcurementPage');
  await page.getByRole('button', { name: /New Requisition/i }).click();
  await page.getByLabel(/^Warehouse$/i).selectOption({ label: `${whCode} — ${whName}` });
  await page.getByLabel(/Preferred Supplier/i).selectOption({ label: `${supCode} — ${supName}` });
  await page.getByLabel(/^Product$/i).selectOption({ label: `${skuCode} — ${prodName}` });
  await page.getByLabel(/^Quantity$/i).fill('20');
  // Requisition cost field, labelled "Unit Cost (Paise, optional)" since ADR-036; an explicit cost is typed.
  await page.getByLabel(/Unit Cost \(Paise/i).fill('2000');
  await page.getByRole('button', { name: /Create Requisition/i }).click();
  await expect(page.getByText('SUBMITTED')).toBeVisible();

  await page.getByRole('link', { name: /Team & Audit/i }).click();
  await assertNoSeriousA11yViolations(page, 'TeamPage');
  await page.getByRole('button', { name: /Invite Team Member/i }).click();
  await page.getByLabel(/^Email$/i).fill(scmEmail);
  await page.getByLabel(/^Role$/i).selectOption('supply_chain_manager');
  const [scmResp] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/rbac/invites') && r.request().method() === 'POST'
    ),
    page.getByRole('button', { name: /Create Invite/i }).click(),
  ]);
  expect(scmResp.status()).toBe(201);
  // The inviter is shown a copyable link; the token travels in the URL fragment (#token=).
  const scmNotice = await page
    .getByText(`Invitation created for ${scmEmail}.`, { exact: false })
    .textContent();
  const scmInviteUrl = scmNotice.match(/https?:\/\/[^\s]+\/accept-invite#token=[a-f0-9]{64}/)[0];

  await page.getByRole('button', { name: /Logout/i }).click();
  await page.goto(scmInviteUrl);
  await page.getByLabel(/Full Name/i).fill('SCM Approver');
  await page.getByLabel(/^Password$/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Accept Invite/i }).click();
  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await page.getByRole('button', { name: /^Approve$/i }).click();
  await expect(page.getByText('APPROVED')).toBeVisible();

  await page.getByRole('button', { name: /Convert to PO/i }).click();
  await page.getByRole('button', { name: /Issue Purchase Order/i }).click();
  await expect(page.getByText('OPEN')).toBeVisible();

  await page.getByRole('button', { name: /Receive Goods/i }).click();
  await page.getByRole('button', { name: /Confirm Goods Receipt/i }).click();
  await expect(page.getByText('RECEIVED')).toBeVisible();

  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await assertNoSeriousA11yViolations(page, 'InventoryPage');
  await expect(page.getByText(skuCode)).toBeVisible();
  await expect(page.getByText('₹400.00')).toBeVisible();
});
