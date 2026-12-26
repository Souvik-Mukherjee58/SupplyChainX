// Purpose: Overnight-7 evidence: the dashboard of an org with no deliveries and the Demand Forecast page for a low-history product, in light, dark and both high-contrast modes, with an axe colour-contrast scan of each, plus the raw forecast response.
// Not part of the e2e suite (no .spec suffix); run with: npx playwright test -c playwright.screenshots.config.js overnight7
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { API_URL, apiPost, loginViaUi, seedOrgWithMasterData } from '../helpers.js';

const OUT = path.resolve(import.meta.dirname, '../../../docs/evidence/overnight-7');
// Files are prefixed `merged-`: taken after merging the design-system tokens (main c21c730); the
// E1/E2 screenshots from before that merge keep their names.
const PREFIX = 'merged-';
const MODES = [
  { name: 'light', theme: 'light', contrast: 'normal' },
  { name: 'dark', theme: 'dark', contrast: 'normal' },
  { name: 'light-hc', theme: 'light', contrast: 'high' },
  { name: 'dark-hc', theme: 'dark', contrast: 'high' },
];

/** @type {Array<{ page: string, mode: string, violations: Array<{ id: string, nodes: unknown[] }> }>} */
const scans = [];

/** @param {import('@playwright/test').Page} page @param {{ theme: string, contrast: string }} mode */
async function setMode(page, mode) {
  await page.evaluate(({ theme, contrast }) => {
    window.localStorage.setItem('scx-theme', theme);
    window.localStorage.setItem('scx-contrast', contrast);
  }, mode);
}

/** @param {import('@playwright/test').Page} page @param {string} name @param {string} mode */
async function capture(page, name, mode) {
  await page.waitForTimeout(2000); // let charts finish their entry animation
  await page.screenshot({ path: path.join(OUT, `${PREFIX}${name}-${mode}.png`), fullPage: true });
  const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  scans.push({
    page: name,
    mode,
    violations: result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  });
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
    path.join(OUT, `${PREFIX}forecast-response.json`),
    `${JSON.stringify(raw, null, 2)}\n`
  );

  await page.goto('/login');
  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });

  for (const mode of MODES) {
    await setMode(page, mode);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
    await expect(page.getByText('Shipment On-Time')).toBeVisible();
    await capture(page, 'dashboard-no-deliveries', mode.name);

    await page.goto('/forecast');
    await page.locator('#fc-prod').selectOption(seed.product._id);
    await page.locator('#fc-wh').selectOption(seed.warehouse._id);
    await page.locator('#fc-horizon').selectOption('14');
    await page.getByRole('button', { name: /Generate Forecast/i }).click();
    await expect(page.getByText(/Active ML Model|history/i).first()).toBeVisible();
    await expect(page.getByText('Not enough history for a reliable forecast')).toBeVisible();
    await capture(page, 'forecast-low-history', mode.name);
  }
  fs.writeFileSync(
    path.join(OUT, `${PREFIX}axe-color-contrast.json`),
    `${JSON.stringify(scans, null, 2)}
`
  );
});
