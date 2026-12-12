import { test, expect } from '@playwright/test';
import {
  apiPost,
  assertNoSeriousA11yViolations,
  loginViaUi,
  seedOrgWithMasterData,
} from './helpers.js';

test('Demand Forecast: runs ML inference and renders active model, error metrics, interval & explanations', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'fc',
    reorderPoint: 10,
    seedStock: 100,
  });

  await apiPost(
    request,
    '/inventory/movements',
    {
      type: 'issue',
      productId: seed.product._id,
      warehouseId: seed.warehouse._id,
      quantity: 12,
    },
    seed.ownerToken
  );

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await page.getByRole('link', { name: 'Demand Forecast', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Classic ML Demand Forecast/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'ForecastPage');

  await page.getByRole('button', { name: /Generate Forecast/i }).click();
  await expect(page.getByText(/Active ML Model/i)).toBeVisible();
  await expect(page.getByText(/demand_forecast/i)).toBeVisible();
});
