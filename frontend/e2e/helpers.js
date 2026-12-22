import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_API_ORIGIN } from './ports.js';

export const API_URL = process.env.E2E_API_URL || `${E2E_API_ORIGIN}/api/v1`;

export function uniqueSuffix(tag) {
  return `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function assertNoSeriousA11yViolations(page, pageName) {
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

export async function loginViaUi(page, { email, password = 'StrongPass123!' }) {
  await page.goto('/login');
  await assertNoSeriousA11yViolations(page, 'LoginPage');
  await page.getByLabel(/Email/i).fill(email);
  await page.getByLabel(/Password/i).fill(password);
  await page.getByRole('button', { name: /Sign In/i }).click();
  await expect(page.getByRole('heading', { name: /Supply Chain Overview/i })).toBeVisible();
}

export async function apiPost(request, path, body, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await request.post(`${API_URL}${path}`, { headers, data: body });
  const json = await res.json();
  expect(res.ok(), `API POST ${path} failed (${res.status()}): ${JSON.stringify(json)}`).toBe(true);
  return json.data;
}

export async function seedOrgWithMasterData(
  request,
  { tag, reorderPoint = 15, seedStock = 0, withApproveScm = false }
) {
  const id = uniqueSuffix(tag);
  const password = 'StrongPass123!';
  const ownerEmail = `owner-${id}@e2e.test`;
  const ownerReg = await apiPost(request, '/auth/register', {
    orgName: `E2E Org ${id}`,
    name: `Owner ${id}`,
    email: ownerEmail,
    password,
  });
  const ownerToken = ownerReg.accessToken;
  const orgId = ownerReg.user.orgId;

  const warehouse = await apiPost(
    request,
    '/warehouses',
    {
      code: `WH-${id.slice(-6).toUpperCase()}`,
      name: `Hub ${id}`,
      location: { city: 'Bengaluru', country: 'IN' },
      capacityUnits: 5000,
    },
    ownerToken
  );

  const supplier = await apiPost(
    request,
    '/suppliers',
    {
      code: `SUP-${id.slice(-6).toUpperCase()}`,
      name: `Supplier ${id}`,
      category: 'hardware',
      contact: { name: 'Kiran', email: `sup-${id}@parts.test` },
      leadTimeDays: 5,
    },
    ownerToken
  );

  const product = await apiPost(
    request,
    '/products',
    {
      sku: `SKU-${id.slice(-6).toUpperCase()}`,
      name: `Component ${id}`,
      category: 'hardware',
      unitCostPaise: 2000,
      reorderPoint,
      safetyStock: 5,
      preferredSupplierId: supplier._id,
    },
    ownerToken
  );

  if (seedStock > 0) {
    await apiPost(
      request,
      '/inventory/movements',
      {
        type: 'receipt',
        productId: product._id,
        warehouseId: warehouse._id,
        quantity: seedStock,
        unitCostPaise: 2000,
      },
      ownerToken
    );
  }

  let scmToken = null;
  let scmEmail = null;
  if (withApproveScm) {
    scmEmail = `scm-${id}@e2e.test`;
    const invite = await apiPost(
      request,
      '/rbac/invites',
      { email: scmEmail, role: 'supply_chain_manager' },
      ownerToken
    );
    const scm = await apiPost(request, '/auth/accept-invite', {
      token: invite.inviteToken,
      name: `SCM ${id}`,
      password,
    });
    scmToken = scm.accessToken;
  }

  return {
    id,
    orgId,
    password,
    ownerEmail,
    ownerToken,
    scmEmail,
    scmToken,
    warehouse,
    supplier,
    product,
  };
}
