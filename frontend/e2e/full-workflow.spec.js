import { test, expect } from '@playwright/test';

test('E2E: register -> warehouse, supplier, product -> requisition -> approve (second user) -> PO -> receive -> stock & dashboard', async ({
  page,
}) => {
  const unique = Date.now();
  const ownerEmail = `owner-${unique}@e2e.test`;
  const scmEmail = `scm-${unique}@e2e.test`;

  // 1. Register Organization
  await page.goto('/register');
  await page.getByLabel(/Organization Name/i).fill(`E2E Supply ${unique}`);
  await page.getByLabel(/Owner Full Name/i).fill('E2E Owner');
  await page.getByLabel(/Work Email/i).fill(ownerEmail);
  await page.getByLabel(/Password/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Register Organization/i }).click();

  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();

  // 2. Add Warehouse
  await page.getByRole('link', { name: /^Warehouses$/i }).click();
  await page.getByRole('button', { name: /Add Warehouse/i }).click();
  await page.getByLabel(/Warehouse Code/i).fill('WH-E2E');
  await page.getByLabel(/^Name$/i).fill('E2E Main Hub');
  await page.getByLabel(/^City$/i).fill('Bengaluru');
  await page.getByRole('button', { name: /Create Warehouse/i }).click();
  await expect(page.getByText('E2E Main Hub')).toBeVisible();

  // 3. Add Supplier
  await page.getByRole('link', { name: /^Suppliers$/i }).click();
  await page.getByRole('button', { name: /Add Supplier/i }).click();
  await page.getByLabel(/Supplier Code/i).fill('SUP-E2E');
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Company Name/i).fill('E2E Parts Co');
  await page.getByLabel(/Contact Name/i).fill('Kiran');
  await page.getByLabel(/Contact Email/i).fill('kiran@parts.test');
  await page.getByRole('button', { name: /Create Supplier/i }).click();
  await expect(page.getByText('E2E Parts Co')).toBeVisible();

  // 4. Add Product
  await page.getByRole('link', { name: /Products & SKUs/i }).click();
  await page.getByRole('button', { name: /Add Product/i }).click();
  await page.getByLabel(/^SKU$/i).fill('SKU-E2E');
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Product Name/i).fill('Precision Bolt');
  await page.getByLabel(/Unit Cost \(Paise\)/i).fill('2000');
  await page.getByLabel(/Reorder Point/i).fill('15');
  await page.getByRole('button', { name: /Create Product/i }).click();
  await expect(page.getByText('Precision Bolt')).toBeVisible();

  // 5. Create & Submit Requisition (10 units @ 2000 paise = 20000 paise = ₹200.00)
  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await page.getByRole('button', { name: /New Requisition/i }).click();
  await page.getByLabel(/^Warehouse$/i).selectOption({ label: 'WH-E2E — E2E Main Hub' });
  await page.getByLabel(/Preferred Supplier/i).selectOption({ label: 'SUP-E2E — E2E Parts Co' });
  await page.getByLabel(/^Product$/i).selectOption({ label: 'SKU-E2E — Precision Bolt' });
  await page.getByLabel(/^Quantity$/i).fill('10');
  await page.getByLabel(/Unit Cost \(Paise\)/i).fill('2000');
  await page.getByRole('button', { name: /Create Requisition/i }).click();
  await expect(page.getByText('SUBMITTED')).toBeVisible();

  // 6. Invite second user (Supply Chain Manager) so approver != requester
  await page.getByRole('link', { name: /Team & Audit/i }).click();
  await page.getByRole('button', { name: /Invite Team Member/i }).click();
  await page.getByLabel(/^Email$/i).fill(scmEmail);
  await page.getByLabel(/^Role$/i).selectOption('supply_chain_manager');
  await page.getByRole('button', { name: /Create Invite/i }).click();

  const noticeText = await page.getByText(/Invite created!/i).textContent();
  const invitePathMatch = noticeText.match(/\/accept-invite\?token=[a-f0-9]+/i);
  expect(invitePathMatch).not.toBeNull();
  const invitePath = invitePathMatch[0];

  // Logout Owner and accept invite as Supply Chain Manager
  await page.getByRole('button', { name: /Logout/i }).click();
  await page.goto(invitePath);
  await page.getByLabel(/Full Name/i).fill('SCM Approver');
  await page.getByLabel(/^Password$/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Accept Invite/i }).click();
  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();

  // 7. Approve requisition -> Convert to PO -> Receive Goods
  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await page.getByRole('button', { name: /^Approve$/i }).click();
  await expect(page.getByText('APPROVED')).toBeVisible();

  await page.getByRole('button', { name: /Convert to PO/i }).click();
  await page.getByRole('button', { name: /Issue Purchase Order/i }).click();
  await expect(page.getByText('OPEN')).toBeVisible();

  await page.getByRole('button', { name: /Receive Goods/i }).click();
  await page.getByRole('button', { name: /Confirm Goods Receipt/i }).click();
  await expect(page.getByText('RECEIVED')).toBeVisible();

  // 8. Verify Stock Updated in Inventory
  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await expect(page.getByText('SKU-E2E')).toBeVisible();
  await expect(page.getByText('₹200.00')).toBeVisible();

  // 9. Verify Dashboard reflects updated real metrics
  await page.getByRole('link', { name: /^Dashboard$/i }).click();
  await expect(page.getByText('₹200.00')).toBeVisible();
  await expect(page.getByText('10 total units on hand')).toBeVisible();
  await expect(page.getByText('100%')).toBeVisible();
});
