import { test, expect } from '@playwright/test';
import {
  apiPost,
  assertNoSeriousA11yViolations,
  loginViaUi,
  seedOrgWithMasterData,
} from './helpers.js';

test('Workflow B: create shipment with delay flag -> Predict Delay Risk -> synthetic badge + explanation', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'wfb',
    withApproveScm: true,
  });

  const req = await apiPost(
    request,
    '/procurement/requisitions',
    {
      warehouseId: seed.warehouse._id,
      supplierId: seed.supplier._id,
      submit: true,
      items: [{ productId: seed.product._id, quantity: 25, unitCostPaise: 2000 }],
    },
    seed.ownerToken
  );
  const approved = await apiPost(
    request,
    `/procurement/requisitions/${req._id}/approve`,
    { version: 1 },
    seed.scmToken
  );
  await apiPost(
    request,
    `/procurement/requisitions/${req._id}/convert-to-po`,
    {
      version: approved.version,
      supplierId: seed.supplier._id,
      expectedDeliveryDate: new Date(Date.now() + 7 * 86400000).toISOString(),
    },
    seed.scmToken
  );

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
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
});
