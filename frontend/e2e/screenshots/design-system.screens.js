// Purpose: Design-system evidence (DS6): screenshots of key pages in light, dark, light + high contrast and dark + high contrast, plus an axe colour-contrast scan of each.
// Not part of the e2e suite (no .spec suffix); run with: npx playwright test -c playwright.screenshots.config.js
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { API_URL, apiPost, loginViaUi, seedOrgWithMasterData } from '../helpers.js';

const OUT = path.resolve(import.meta.dirname, '../../../docs/evidence/design-system');

const MODES = [
  { name: 'light', theme: 'light', contrast: 'normal' },
  { name: 'dark', theme: 'dark', contrast: 'normal' },
  { name: 'light-hc', theme: 'light', contrast: 'high' },
  { name: 'dark-hc', theme: 'dark', contrast: 'high' },
];

/** @type {Array<{ page: string, mode: string, violations: Array<{ id: string, nodes: Array<{ target: unknown, summary?: string }> }> }>} */
const scans = [];

async function setMode(page, mode) {
  await page.evaluate(({ theme, contrast }) => {
    window.localStorage.setItem('scx-theme', theme);
    window.localStorage.setItem('scx-contrast', contrast);
  }, mode);
}

async function capture(page, name, mode) {
  await page.waitForTimeout(400); // let charts finish their entry animation
  await page.screenshot({ path: path.join(OUT, `${name}-${mode.name}.png`), fullPage: true });
  const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  scans.push({
    page: name,
    mode: mode.name,
    violations: result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  });
}

/** Requisitions in several states, and a PO, so badges and the spend chart have data. */
async function seedProcurement(request, seed) {
  const create = (submit) =>
    apiPost(
      request,
      '/procurement/requisitions',
      {
        warehouseId: seed.warehouse._id,
        supplierId: seed.supplier._id,
        submit,
        items: [{ productId: seed.product._id, quantity: 25, unitCostPaise: 2000 }],
      },
      seed.ownerToken
    );
  await create(false);
  await create(true);
  const req = await create(true);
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
}

async function issue(request, seed, quantity) {
  await apiPost(
    request,
    '/inventory/movements',
    { type: 'issue', productId: seed.product._id, warehouseId: seed.warehouse._id, quantity },
    seed.ownerToken
  );
}

test('design-system screenshots', async ({ page, request }) => {
  test.setTimeout(240000);
  fs.mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });

  // One org: enough issue history for a forecast chart, a drop below the reorder point for a
  // low-stock badge, and requisitions in several states plus a PO.
  const seed = await seedOrgWithMasterData(request, {
    tag: 'ds',
    reorderPoint: 15,
    seedStock: 100,
    withApproveScm: true,
  });
  for (let i = 0; i < 8; i += 1) await issue(request, seed, 3);
  const aged = await request.post(`${API_URL}/__e2e/age-issue-history`, {
    data: { orgId: seed.orgId, productId: seed.product._id },
  });
  expect(aged.ok()).toBe(true);
  await issue(request, seed, 70);
  await seedProcurement(request, seed);

  await page.goto('/login');
  for (const mode of MODES) {
    await setMode(page, mode);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /Sign in/i })).toBeVisible();
    await capture(page, 'login', mode);
  }

  await setMode(page, MODES[0]);
  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });

  for (const mode of MODES) {
    await setMode(page, mode);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
    await capture(page, 'dashboard', mode);

    await page.goto('/inventory');
    await expect(page.getByText(seed.product.sku).first()).toBeVisible();
    await capture(page, 'inventory', mode);

    await page.getByRole('button', { name: /Record Movement/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await capture(page, 'form-dialog', mode);
    await page.keyboard.press('Escape');

    await page.goto('/procurement');
    await expect(page.getByText('DRAFT').first()).toBeVisible();
    await capture(page, 'status-badges', mode);

    await page.goto('/forecast');
    await page.getByRole('button', { name: /Generate Forecast/i }).click();
    await expect(page.getByText(/Active ML Model/i)).toBeVisible();
    await capture(page, 'chart', mode);
  }

  fs.writeFileSync(
    path.join(OUT, 'axe-color-contrast.json'),
    `${JSON.stringify(scans, null, 2)}\n`
  );
});
