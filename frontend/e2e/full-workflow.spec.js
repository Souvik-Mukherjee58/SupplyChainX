import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function assertNoSeriousA11yViolations(page, pageName) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((v) =>
    ['serious', 'critical'].includes(v.impact || '')
  );
  expect(
    blocking,
    `Expected 0 serious/critical axe violations on ${pageName}, found: ${JSON.stringify(
      blocking.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }))
    )}`
  ).toEqual([]);
}

test('E2E Phase 1 & 2: procurement, Workflows A/B/C, live notifications, analytics CSV, RBAC UI, and axe a11y', async ({
  page,
}) => {
  const unique = Date.now();
  const ownerEmail = `owner-${unique}@e2e.test`;
  const scmEmail = `scm-${unique}@e2e.test`;
  const analystEmail = `analyst-${unique}@e2e.test`;

  // 1. Register Organization + axe on Register
  await page.goto('/register');
  await assertNoSeriousA11yViolations(page, 'RegisterPage');
  await page.getByLabel(/Organization Name/i).fill(`E2E Supply ${unique}`);
  await page.getByLabel(/Owner Full Name/i).fill('E2E Owner');
  await page.getByLabel(/Work Email/i).fill(ownerEmail);
  await page.getByLabel(/Password/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Register Organization/i }).click();

  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'DashboardPage');

  // 2. Add Warehouse
  await page.getByRole('link', { name: /^Warehouses$/i }).click();
  await expect(page.getByRole('heading', { name: /^Warehouses$/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'WarehousesPage');
  await page.getByRole('button', { name: /Add Warehouse/i }).click();
  await page.getByLabel(/Warehouse Code/i).fill('WH-E2E');
  await page.getByLabel(/^Name$/i).fill('E2E Main Hub');
  await page.getByLabel(/^City$/i).fill('Bengaluru');
  await page.getByRole('button', { name: /Create Warehouse/i }).click();
  await expect(page.getByText('E2E Main Hub')).toBeVisible();

  // 3. Add Supplier
  await page.getByRole('link', { name: /^Suppliers$/i }).click();
  await expect(page.getByRole('heading', { name: /^Suppliers$/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'SuppliersPage');
  await page.getByRole('button', { name: /Add Supplier/i }).click();
  await page.getByLabel(/Supplier Code/i).fill('SUP-E2E');
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Company Name/i).fill('E2E Parts Co');
  await page.getByLabel(/Contact Name/i).fill('Kiran');
  await page.getByLabel(/Contact Email/i).fill('kiran@parts.test');
  await page.getByRole('button', { name: /Create Supplier/i }).click();
  await expect(page.getByText('E2E Parts Co')).toBeVisible();

  // 4. Add Product (reorderPoint = 15)
  await page.getByRole('link', { name: /Products & SKUs/i }).click();
  await expect(page.getByRole('heading', { name: /Products & SKUs/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'ProductsPage');
  await page.getByRole('button', { name: /Add Product/i }).click();
  await page.getByLabel(/^SKU$/i).fill('SKU-E2E');
  await page.getByLabel(/Category/i).fill('hardware');
  await page.getByLabel(/Product Name/i).fill('Precision Bolt');
  await page.getByLabel(/Unit Cost \(Paise\)/i).fill('2000');
  await page.getByLabel(/Reorder Point/i).fill('15');
  await page.getByRole('button', { name: /Create Product/i }).click();
  await expect(page.getByText('Precision Bolt')).toBeVisible();

  // 5. Create & Submit Requisition (20 units @ 2000 paise = ₹400.00 -> starts above reorderPoint=15)
  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await expect(page.getByRole('heading', { name: /^Procurement$/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'ProcurementPage');
  await page.getByRole('button', { name: /New Requisition/i }).click();
  await page.getByLabel(/^Warehouse$/i).selectOption({ label: 'WH-E2E — E2E Main Hub' });
  await page.getByLabel(/Preferred Supplier/i).selectOption({ label: 'SUP-E2E — E2E Parts Co' });
  await page.getByLabel(/^Product$/i).selectOption({ label: 'SKU-E2E — Precision Bolt' });
  await page.getByLabel(/^Quantity$/i).fill('20');
  await page.getByLabel(/Unit Cost \(Paise\)/i).fill('2000');
  await page.getByRole('button', { name: /Create Requisition/i }).click();
  await expect(page.getByText('SUBMITTED')).toBeVisible();

  // 6. Invite SCM Approver + Analyst (for role-hidden UI check later)
  await page.getByRole('link', { name: /Team & Audit/i }).click();
  await expect(page.getByRole('heading', { name: /Team & Audit Trail/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'TeamPage');

  await page.getByRole('button', { name: /Invite Team Member/i }).click();
  await page.getByLabel(/^Email$/i).fill(analystEmail);
  await page.getByLabel(/^Role$/i).selectOption('analyst');
  const [analystResp] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/rbac/invites') && r.request().method() === 'POST'
    ),
    page.getByRole('button', { name: /Create Invite/i }).click(),
  ]);
  expect(analystResp.status()).toBe(201);
  const analystNotice = await page.getByText(/Invite created!/i).textContent();
  const analystInvitePath = analystNotice.match(/\/accept-invite\?token=[a-f0-9]+/i)[0];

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
  const scmNotice = await page.getByText(/Invite created!/i).textContent();
  const scmInvitePath = scmNotice.match(/\/accept-invite\?token=[a-f0-9]+/i)[0];

  // Logout Owner and accept invite as Supply Chain Manager
  await page.getByRole('button', { name: /Logout/i }).click();
  await page.goto(scmInvitePath);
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

  // 8. Verify Stock Updated in Inventory (20 units @ ₹400.00)
  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await assertNoSeriousA11yViolations(page, 'InventoryPage');
  await expect(page.getByText('SKU-E2E')).toBeVisible();
  await expect(page.getByText('₹400.00')).toBeVisible();

  // 9. Workflow A End-to-End: issue 10 units -> drops stock from 20 to 10 (<= 15 reorderPoint) -> auto DRAFT requisition -> human approve -> PO
  await page.getByRole('button', { name: /Record Movement/i }).click();
  await page.getByLabel(/Movement Type/i).selectOption('issue');
  await page.getByLabel(/^Product$/i).selectOption({ label: 'SKU-E2E — Precision Bolt' });
  await page.getByLabel(/^Warehouse$/i).selectOption({ label: 'WH-E2E — E2E Main Hub' });
  await page.getByLabel(/Quantity \(Integer\)/i).fill('10');
  await page.getByRole('button', { name: /Submit Movement/i }).click();
  await expect(page.getByText(/Low \(<= 15\)/i)).toBeVisible();

  // Check notification bell received Workflow A alert
  await expect(page.getByTestId('unread-notifications-badge')).toBeVisible();

  // Submit DRAFT auto-reorder requisition & have Owner approve + convert to PO
  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await expect(page.getByText('DRAFT')).toBeVisible();
  await page.getByRole('button', { name: /^Submit$/i }).click();
  await expect(page.getByText('SUBMITTED')).toBeVisible();

  await page.getByRole('button', { name: /Logout/i }).click();
  await page.goto('/login');
  await assertNoSeriousA11yViolations(page, 'LoginPage');
  await page.getByLabel(/Email/i).fill(ownerEmail);
  await page.getByLabel(/Password/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Sign In/i }).click();
  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await page.getByRole('button', { name: /^Approve$/i }).click();
  await expect(page.getByText('APPROVED').first()).toBeVisible();
  await page.getByRole('button', { name: /Convert to PO/i }).click();
  await page.getByRole('button', { name: /Issue Purchase Order/i }).click();
  await expect(page.getByText('OPEN').first()).toBeVisible();

  // 10. Workflow B: Shipments creation, delay flag & ML delivery-delay prediction
  await page.getByRole('link', { name: /^Shipments$/i }).click();
  await expect(page.getByRole('heading', { name: /Shipments & Delivery Delay ML/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'ShipmentsPage');

  await page.getByRole('button', { name: /Create Shipment/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#shp-po').selectOption({ index: 1 });
  await dialog.getByLabel(/Initial Delay Hours/i).fill('48');
  await dialog.getByRole('button', { name: /Create Shipment/i }).click();
  await expect(page.getByText('DELAYED').first()).toBeVisible();

  await page
    .getByRole('button', { name: /Predict Delay Risk/i })
    .first()
    .click();
  await expect(page.getByText(/Delay Probability:/i)).toBeVisible();
  await expect(page.getByText(/Dataset: synthetic/i)).toBeVisible();

  // 11. Workflow C: Extreme stock receipt (500 units) triggers AnomalyAlert -> inspect & acknowledge
  await page.getByRole('link', { name: /^Inventory$/i }).click();
  await page.getByRole('button', { name: /Record Movement/i }).click();
  await page.getByLabel(/Movement Type/i).selectOption('receipt');
  await page.getByLabel(/^Product$/i).selectOption({ label: 'SKU-E2E — Precision Bolt' });
  await page.getByLabel(/^Warehouse$/i).selectOption({ label: 'WH-E2E — E2E Main Hub' });
  await page.getByLabel(/Quantity \(Integer\)/i).fill('500');
  await page.getByRole('button', { name: /Submit Movement/i }).click();
  await expect(page.getByText('510')).toBeVisible();

  await page.getByRole('link', { name: /^Anomalies$/i }).click();
  await expect(page.getByRole('heading', { name: /Inventory Anomaly Alerts/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'AnomaliesPage');
  await expect(page.locator('table').getByText('OPEN').first()).toBeVisible();
  await page
    .getByRole('button', { name: /Acknowledge/i })
    .first()
    .click();
  await expect(page.locator('table').getByText('ACKNOWLEDGED').first()).toBeVisible();

  // 12. Demand Forecast + DLQ Admin + Dashboard Analytics Filter & CSV Export
  await page.getByRole('link', { name: /Demand Forecast/i }).click();
  await expect(page.getByRole('heading', { name: /Classic ML Demand Forecast/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'ForecastPage');
  await page.getByRole('button', { name: /Generate Forecast/i }).click();
  await expect(page.getByText(/Active ML Model/i)).toBeVisible();

  await page.getByRole('link', { name: /DLQ Admin/i }).click();
  await expect(
    page.getByRole('heading', { name: /Dead-Letter Queue \(DLQ\) Admin/i })
  ).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'DlqPage');

  await page.getByRole('link', { name: /^Dashboard$/i }).click();
  await page.getByLabel('Filter by warehouse').selectOption({ label: 'WH-E2E — E2E Main Hub' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export Analytics CSV/i }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('supplychainx-analytics.csv');

  // 13. Role-hidden UI verification: Analyst cannot see DLQ Admin or New Requisition button
  await page.getByRole('button', { name: /Logout/i }).click();
  await page.goto(analystInvitePath);
  await page.getByLabel(/Full Name/i).fill('Read Only Analyst');
  await page.getByLabel(/^Password$/i).fill('StrongPass123!');
  await page.getByRole('button', { name: /Accept Invite/i }).click();
  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /DLQ Admin/i })).toHaveCount(0);
  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await expect(page.getByRole('button', { name: /New Requisition/i })).toHaveCount(0);
  await page.getByRole('link', { name: /Team & Audit/i }).click();
  await expect(page.getByRole('button', { name: /Invite Team Member/i })).toHaveCount(0);
});
