import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { http, HttpResponse, delay } from 'msw';
import { App } from '../src/App.jsx';
import { setAccessToken } from '../src/api/client.js';
import { server } from './setup.js';

const API = 'http://localhost:4000/api/v1';

function setupAuthenticatedHandlers(extraHandlers) {
  setAccessToken(null);
  server.use(
    ...extraHandlers,
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({
        success: true,
        data: { accessToken: 'tok-state' },
        error: null,
        meta: {},
      })
    ),
    http.get(`${API}/auth/me`, () =>
      HttpResponse.json({
        success: true,
        data: {
          user: { id: 'u1', orgId: 'o1', name: 'Owner', email: 'o@x.test', role: 'owner' },
          organization: { id: 'o1', name: 'Acme', slug: 'acme' },
          permissions: {
            dashboard: ['read'],
            warehouses: ['read', 'create'],
            suppliers: ['read', 'create'],
            products: ['read', 'create'],
            inventory: ['read', 'move'],
            requisitions: ['read', 'create', 'approve'],
            purchase_orders: ['read', 'create', 'receive', 'close'],
            forecasts: ['read'],
            users: ['read', 'invite'],
            audit: ['read'],
          },
        },
        error: null,
        meta: {},
      })
    ),
    http.get(`${API}/dashboard/summary`, () =>
      HttpResponse.json({
        success: true,
        data: {
          inventoryValuePaise: 0,
          totalUnits: 0,
          lowStockCount: 0,
          openPosCount: 0,
          spendByMonth: [],
          supplierOnTimeRatePct: null,
          supplierDeliveriesTotal: 0,
        },
        error: null,
        meta: {},
      })
    ),
    http.get(`${API}/warehouses`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/suppliers`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/products`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/inventory/balances`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/procurement/requisitions`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/rbac/users`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 50, total: 0, totalPages: 1 },
      })
    ),
    http.get(`${API}/audit`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        error: null,
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      })
    )
  );
}

const PAGE_STATE_CASES = [
  {
    name: 'Dashboard',
    route: '/',
    endpoint: `${API}/dashboard/summary`,
    loadingText: /Computing organization KPIs/i,
    emptyText: /No purchase orders recorded yet/i,
    emptyData: {
      inventoryValuePaise: 0,
      totalUnits: 0,
      lowStockCount: 0,
      openPosCount: 0,
      spendByMonth: [],
      supplierOnTimeRatePct: null,
      supplierDeliveriesTotal: 0,
    },
  },
  {
    name: 'Warehouses',
    route: '/warehouses',
    endpoint: `${API}/warehouses`,
    loadingText: /Loading warehouses/i,
    emptyText: /No warehouses yet/i,
    emptyData: [],
  },
  {
    name: 'Suppliers',
    route: '/suppliers',
    endpoint: `${API}/suppliers`,
    loadingText: /Loading suppliers/i,
    emptyText: /No suppliers found/i,
    emptyData: [],
  },
  {
    name: 'Products',
    route: '/products',
    endpoint: `${API}/products`,
    loadingText: /Loading products/i,
    emptyText: /No products yet/i,
    emptyData: [],
  },
  {
    name: 'Inventory',
    route: '/inventory',
    endpoint: `${API}/inventory/balances`,
    loadingText: /Loading inventory/i,
    emptyText: /No inventory records yet/i,
    emptyData: [],
  },
  {
    name: 'Procurement',
    route: '/procurement',
    endpoint: `${API}/procurement/requisitions`,
    loadingText: /Loading procurement records/i,
    emptyText: /No requisitions yet/i,
    emptyData: [],
  },
  {
    name: 'Team & Audit',
    route: '/team',
    endpoint: `${API}/audit`,
    loadingText: /Loading audit log/i,
    emptyText: /No audit events yet/i,
    emptyData: [],
  },
];

describe('Page Loading, Empty & Error States (R2)', () => {
  it.each(PAGE_STATE_CASES)(
    '$name renders loading state',
    async ({ route, endpoint, loadingText, emptyData }) => {
      setupAuthenticatedHandlers([
        http.get(endpoint, async () => {
          await delay(400);
          return HttpResponse.json({
            success: true,
            data: emptyData,
            error: null,
            meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
          });
        }),
      ]);

      window.history.pushState({}, '', route);
      render(<App />);
      expect(await screen.findByText(loadingText)).toBeInTheDocument();
    }
  );

  it.each(PAGE_STATE_CASES)(
    '$name renders empty state',
    async ({ route, endpoint, emptyText, emptyData }) => {
      setupAuthenticatedHandlers([
        http.get(endpoint, () =>
          HttpResponse.json({
            success: true,
            data: emptyData,
            error: null,
            meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
          })
        ),
      ]);

      window.history.pushState({}, '', route);
      render(<App />);
      expect(await screen.findByText(emptyText)).toBeInTheDocument();
    }
  );

  it.each(PAGE_STATE_CASES)('$name renders error state on API 500', async ({ route, endpoint }) => {
    setupAuthenticatedHandlers([
      http.get(endpoint, () =>
        HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: 'INTERNAL_ERROR', message: 'Backend down' },
          },
          { status: 500 }
        )
      ),
    ]);

    window.history.pushState({}, '', route);
    render(<App />);
    expect(await screen.findByText(/Backend down/i)).toBeInTheDocument();
  });

  it('Forecast page renders empty state initially', async () => {
    setupAuthenticatedHandlers([]);
    window.history.pushState({}, '', '/forecast');
    render(<App />);
    expect(await screen.findByText(/Ready to forecast demand/i)).toBeInTheDocument();
  });
});
