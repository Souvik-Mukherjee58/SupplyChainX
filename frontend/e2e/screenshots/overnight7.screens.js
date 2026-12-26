// Purpose: Overnight-7 evidence: the dashboard of an org with no deliveries and the Demand Forecast page for a low-history product, in light and dark, plus the raw forecast response.
// Not part of the e2e suite (no .spec suffix); run with: npx playwright test -c playwright.screenshots.config.js overnight7
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { API_URL, apiPost, loginViaUi, seedOrgWithMasterData } from '../helpers.js';

const OUT = path.resolve(import.meta.dirname, '../../../docs/evidence/overnight-7');
const THEMES = ['light', 'dark'];

/** @param {import('@playwright/test').Page} page @param {string} theme */
async function setTheme(page, theme) {
  await page.evaluate((t) => window.localStorage.setItem('scx-theme', t), theme);
}

/** @param {import('@playwright/test').Page} page @param {string} name */
async function capture(page, name) {
  await page.waitForTimeout(2000); // let charts finish their entry animation
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
}

test('overnight-7 screenshots', async ({ page, request }) => {
  test.setTimeout(240000);
  fs.mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });

  // 8 issues of 3, aged one week apart: the newest falls in the current (incomplete) week, so the
  // product has 7 full weeks of history at 3 a week. No purchase orders, no deliveries.
  const seed = await seedOrgWithMasterData(request, { tag: 'o7', seedStock: 100 });
  for (let i = 0; i < 8; i += 1) {
    await apiPost(
      request,
      '/inventory/movements',
      { type: 'issue', productId: seed.product._id, warehouseId: seed.warehouse._id, quantity: 3 },
      seed.ownerToken
    );
  }
  const aged = await request.post(`${API_URL}/__e2e/age-issue-history`, {
    data: { orgId: seed.orgId, productId: seed.product._id },
  });
  expect(aged.ok()).toBe(true);

  const raw = await apiPost(
    request,
    '/forecast/demand',
    { productId: seed.product._id, warehouseId: seed.warehouse._id, horizonDays: 14 },
    seed.ownerToken
  );
  fs.writeFileSync(
    path.join(OUT, 'E2-forecast-response.json'),
    `${JSON.stringify(raw, null, 2)}\n`
  );

  await page.goto('/login');
  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });

  for (const theme of THEMES) {
    await setTheme(page, theme);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
    await expect(page.getByText('Shipment On-Time')).toBeVisible();
    await capture(page, `dashboard-no-deliveries-${theme}`);

    await page.goto('/forecast');
    await page.locator('#fc-prod').selectOption(seed.product._id);
    await page.locator('#fc-wh').selectOption(seed.warehouse._id);
    await page.locator('#fc-horizon').selectOption('14');
    await page.getByRole('button', { name: /Generate Forecast/i }).click();
    await expect(page.getByText(/Active ML Model|history/i).first()).toBeVisible();
    await capture(page, `forecast-low-history-${theme}`);
  }
});
