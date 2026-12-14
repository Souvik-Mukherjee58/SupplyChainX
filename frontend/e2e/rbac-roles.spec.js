import { test, expect } from '@playwright/test';
import { apiPost, assertNoSeriousA11yViolations, seedOrgWithMasterData } from './helpers.js';

test('RBAC role-hidden UI: read-only analyst cannot access DLQ Admin or mutation buttons', async ({
  page,
  request,
}) => {
  const seed = await seedOrgWithMasterData(request, { tag: 'rbac' });
  const analystEmail = `analyst-${seed.id}@e2e.test`;

  const invite = await apiPost(
    request,
    '/rbac/invites',
    { email: analystEmail, role: 'analyst' },
    seed.ownerToken
  );

  await page.goto(`/accept-invite?token=${invite.inviteToken}`);
  await assertNoSeriousA11yViolations(page, 'AcceptInvitePage');
  await page.getByLabel(/Full Name/i).fill('Read Only Analyst');
  await page.getByLabel(/^Password$/i).fill(seed.password);
  await page.getByRole('button', { name: /Accept Invite/i }).click();

  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
  await assertNoSeriousA11yViolations(page, 'AnalystDashboardPage');
  await expect(page.getByRole('link', { name: /DLQ Admin/i })).toHaveCount(0);

  await page.getByRole('link', { name: /^Procurement$/i }).click();
  await assertNoSeriousA11yViolations(page, 'AnalystProcurementPage');
  await expect(page.getByRole('button', { name: /New Requisition/i })).toHaveCount(0);

  await page.getByRole('link', { name: /Team & Audit/i }).click();
  await assertNoSeriousA11yViolations(page, 'AnalystTeamPage');
  await expect(page.getByRole('button', { name: /Invite Team Member/i })).toHaveCount(0);
});
