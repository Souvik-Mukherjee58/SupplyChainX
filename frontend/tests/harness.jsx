// Purpose: Shared page-test harness — authenticate as a role, serve empty defaults, and let each test override endpoints.
import { render } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { App } from '../src/App.jsx';
import { setAccessToken } from '../src/api/client.js';
import { server } from './setup.js';

export const API = 'http://localhost:4000/api/v1';

/** @param {unknown} data @param {Record<string, unknown>} [meta] */
export function ok(
  data,
  meta = { page: 1, limit: 10, total: Array.isArray(data) ? data.length : 1, totalPages: 1 }
) {
  return HttpResponse.json({ success: true, data, error: null, meta });
}

/** @param {number} status @param {string} code @param {string} message */
export function fail(status, code, message) {
  return HttpResponse.json(
    { success: false, data: null, error: { code, message, details: null }, meta: {} },
    { status }
  );
}

export const FULL_PERMISSIONS = {
  dashboard: ['read'],
  analytics: ['read'],
  warehouses: ['read', 'create', 'update', 'delete'],
  suppliers: ['read', 'create', 'update', 'delete'],
  products: ['read', 'create', 'update', 'delete'],
  inventory: ['read', 'move'],
  requisitions: ['read', 'create', 'approve'],
  purchase_orders: ['read', 'create', 'receive', 'close'],
  shipments: ['read', 'create', 'update'],
  forecasts: ['read'],
  anomalies: ['read', 'acknowledge'],
  dlq: ['read', 'replay'],
  users: ['read', 'invite', 'update'],
  audit: ['read'],
};

/** Read-only analyst view: every list is visible, no write action is permitted. */
export const READ_ONLY_PERMISSIONS = Object.fromEntries(
  Object.keys(FULL_PERMISSIONS).map((resource) => [resource, ['read']])
);

const EMPTY_LISTS = [
  '/warehouses',
  '/suppliers',
  '/products',
  '/inventory/balances',
  '/inventory/movements',
  '/procurement/requisitions',
  '/procurement/purchase-orders',
  '/shipments',
  '/anomalies',
  '/anomalies/predictions',
  '/dlq',
  '/rbac/users',
  '/rbac/invites',
  '/audit',
  '/notifications',
];

/**
 * Render the full app at `route` as a signed-in user. `handlers` take precedence over defaults.
 * @param {string} route
 * @param {{ role?: string, permissions?: Record<string, string[]>, handlers?: import('msw').RequestHandler[] }} [opts]
 */
export function renderAppAt(
  route,
  { role = 'owner', permissions = FULL_PERMISSIONS, handlers = [] } = {}
) {
  setAccessToken(null);
  server.use(
    ...handlers,
    http.post(`${API}/auth/refresh`, () => ok({ accessToken: 'tok-test' })),
    http.get(`${API}/auth/me`, () =>
      ok({
        user: { id: 'u1', orgId: 'o1', name: 'Tester', email: 't@x.test', role },
        organization: { id: 'o1', name: 'Acme', slug: 'acme' },
        permissions,
      })
    ),
    http.get(`${API}/dashboard/summary`, () =>
      ok({
        inventoryValuePaise: 0,
        totalUnits: 0,
        lowStockCount: 0,
        openPosCount: 0,
        spendByMonth: [],
        supplierOnTimeRatePct: null,
        supplierDeliveriesTotal: 0,
      })
    ),
    ...EMPTY_LISTS.map((path) => http.get(`${API}${path}`, () => ok([])))
  );
  window.history.pushState({}, '', route);
  return render(<App />);
}
