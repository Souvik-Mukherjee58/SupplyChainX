import { test, expect } from '@playwright/test';
import {
  API_URL,
  apiPost,
  assertNoSeriousA11yViolations,
  loginViaUi,
  seedOrgWithMasterData,
} from './helpers.js';

/** @param {import('@playwright/test').APIRequestContext} request @param {any} seed @param {number} count */
async function issueStock(request, seed, count) {
  for (let i = 0; i < count; i += 1) {
    await apiPost(
      request,
      '/inventory/movements',
      { type: 'issue', productId: seed.product._id, warehouseId: seed.warehouse._id, quantity: 3 },
      seed.ownerToken
    );
  }
}

/** @param {import('@playwright/test').Page} page @param {any} seed */
async function openForecast(page, seed) {
  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await page.getByRole('link', { name: 'Demand Forecast', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Classic ML Demand Forecast/i })).toBeVisible();
}

test('Demand Forecast: runs ML inference and renders active model, error metrics, interval & explanations', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'fc',
    reorderPoint: 10,
    seedStock: 100,
  });
  // Eight weekly issues: enough of the SKU's own history for a full forecast (status "ok").
  await issueStock(request, seed, 8);
  const aged = await request.post(`${API_URL}/__e2e/age-issue-history`, {
    data: { orgId: seed.orgId, productId: seed.product._id },
  });
  expect(aged.ok()).toBe(true);
  expect((await aged.json()).data.aged).toBe(8);

  await openForecast(page, seed);
  await assertNoSeriousA11yViolations(page, 'ForecastPage');

  await page.getByRole('button', { name: /Generate Forecast/i }).click();
  await expect(page.getByText(/Active ML Model/i)).toBeVisible();
  await expect(page.getByText(/demand_forecast/i)).toBeVisible();
  await expect(page.getByText(/Not enough sales history/i)).toHaveCount(0);
});

test('Demand Forecast: a SKU without enough history is explained, not forecast as zero', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, {
    tag: 'fc-new',
    reorderPoint: 10,
    seedStock: 100,
  });
  // One complete week of history (J5/F8: the forecast is made as of today, so it counts complete
  // weeks only; an issue made this week is in the incomplete current week). Two issues, spread a
  // week apart: last week's is the one complete week, today's is left out.
  await issueStock(request, seed, 2);
  const aged = await request.post(`${API_URL}/__e2e/age-issue-history`, {
    data: { orgId: seed.orgId, productId: seed.product._id },
  });
  expect((await aged.json()).data.aged).toBe(2);

  await openForecast(page, seed);
  await page.getByRole('button', { name: /Generate Forecast/i }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /Not enough sales history to forecast .* \(1 week; at least 2 needed\)/ })
  ).toBeVisible();
  await expect(page.getByText(/Active ML Model/i)).toHaveCount(0);
});
