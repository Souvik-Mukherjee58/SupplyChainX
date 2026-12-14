import { test, expect } from '@playwright/test';
import {
  API_URL,
  assertNoSeriousA11yViolations,
  loginViaUi,
  seedOrgWithMasterData,
} from './helpers.js';

test('DLQ Admin: inspect pending dead-letter job and trigger idempotent replay', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, { tag: 'dlq' });

  const dlqSeed = await request.post(`${API_URL}/__e2e/seed-dlq`, {
    data: {
      orgId: seed.orgId,
      jobName: 'test.echo',
      errorMessage: 'Transient ML timeout during E2E DLQ test',
    },
  });
  expect(dlqSeed.ok()).toBe(true);

  await loginViaUi(page, { email: seed.ownerEmail, password: seed.password });
  await page.getByRole('link', { name: /DLQ Admin/i }).click();
  await expect(
    page.getByRole('heading', { name: /Dead-Letter Queue \(DLQ\) Admin/i })
  ).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'DlqPage');

  await expect(page.getByText('Transient ML timeout during E2E DLQ test')).toBeVisible();
  await expect(page.locator('table').getByText('PENDING').first()).toBeVisible();

  await page
    .getByRole('button', { name: /Replay Job/i })
    .first()
    .click();
  await expect(page.getByText(/Replayed dead-letter job/i)).toBeVisible();
  await expect(page.locator('table').getByText('Replayed').first()).toBeVisible();
});
