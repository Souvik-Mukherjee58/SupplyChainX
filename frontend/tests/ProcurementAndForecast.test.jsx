import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { App } from '../src/App.jsx';
import { setAccessToken } from '../src/api/client.js';
import { server } from './setup.js';

const API = 'http://localhost:4000/api/v1';

function mockOwner(handlers) {
  setAccessToken(null);
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({ success: true, data: { accessToken: 'tok-pf' }, error: null, meta: {} })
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
            requisitions: ['read', 'create', 'approve', 'reject'],
            purchase_orders: ['read', 'create', 'receive', 'close'],
            forecasts: ['read'],
          },
        },
        error: null,
        meta: {},
      })
    ),
    ...handlers
  );
}

describe('Procurement Form, Products & Forecast Baseline Rendering (R2)', () => {
  it('validates and submits a new requisition in ProcurementPage', async () => {
    const reqs = [];
    mockOwner([
      http.get(`${API}/procurement/requisitions`, () =>
        HttpResponse.json({
          success: true,
          data: reqs,
          error: null,
          meta: { page: 1, limit: 10, total: reqs.length, totalPages: 1 },
        })
      ),
      http.get(`${API}/warehouses`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 'w1', code: 'WH-1', name: 'Hub' }],
          error: null,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        })
      ),
      http.get(`${API}/suppliers`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 's1', code: 'SUP-1', name: 'Vendor' }],
          error: null,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        })
      ),
      http.get(`${API}/products`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 'p1', sku: 'SKU-1', name: 'Bolt' }],
          error: null,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        })
      ),
      http.post(`${API}/procurement/requisitions`, async () => {
        const created = {
          _id: 'r1',
          reqNumber: 'REQ-2026-001',
          warehouseId: { _id: 'w1', code: 'WH-1', name: 'Hub' },
          requesterId: { _id: 'u1', name: 'Owner' },
          totalAmountPaise: 10000,
          status: 'SUBMITTED',
          version: 1,
        };
        reqs.push(created);
        return HttpResponse.json(
          { success: true, data: created, error: null, meta: {} },
          { status: 201 }
        );
      }),
    ]);

    window.history.pushState({}, '', '/procurement');
    render(<App />);

    await screen.findByText(/No requisitions yet/i);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /New Requisition/i }));

    // Submit empty -> Zod validation errors
    await user.click(screen.getByRole('button', { name: /Create Requisition/i }));
    expect(await screen.findByText(/Select a warehouse/i)).toBeInTheDocument();
    expect(screen.getByText(/Select a product/i)).toBeInTheDocument();

    // Fill valid selections and submit
    await user.selectOptions(screen.getByLabelText(/^Warehouse$/i), 'w1');
    await user.selectOptions(screen.getByLabelText(/^Product$/i), 'p1');
    await user.click(screen.getByRole('button', { name: /Create Requisition/i }));

    expect(await screen.findByText('REQ-2026-001')).toBeInTheDocument();
    expect(screen.getByText(/Awaiting another approver/i)).toBeInTheDocument();
  });

  it('validates Products integer paise preview and creates product', async () => {
    const products = [];
    mockOwner([
      http.get(`${API}/products`, () =>
        HttpResponse.json({
          success: true,
          data: products,
          error: null,
          meta: { page: 1, limit: 10, total: products.length, totalPages: 1 },
        })
      ),
      http.get(`${API}/suppliers`, () =>
        HttpResponse.json({
          success: true,
          data: [],
          error: null,
          meta: { page: 1, limit: 100, total: 0, totalPages: 1 },
        })
      ),
      http.post(`${API}/products`, async ({ request }) => {
        const body = await request.json();
        const created = { _id: 'p1', ...body };
        products.push(created);
        return HttpResponse.json(
          { success: true, data: created, error: null, meta: {} },
          { status: 201 }
        );
      }),
    ]);

    window.history.pushState({}, '', '/products');
    render(<App />);
    await screen.findByText(/No products yet/i);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Add Product/i }));
    expect(screen.getByText(/₹100\.00/)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^SKU$/i), 'SKU-P1');
    await user.type(screen.getByLabelText(/^Category$/i), 'hardware');
    await user.type(screen.getByLabelText(/Product Name/i), 'Gasket');
    await user.click(screen.getByRole('button', { name: /Create Product/i }));

    expect(await screen.findByText('Gasket')).toBeInTheDocument();
  });

  it('displays Baseline label when Forecast API serves seasonal_naive baseline', async () => {
    mockOwner([
      http.get(`${API}/products`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 'p1', sku: 'SKU-BASE', name: 'Baseline SKU' }],
          error: null,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        })
      ),
      http.get(`${API}/warehouses`, () =>
        HttpResponse.json({
          success: true,
          data: [],
          error: null,
          meta: { page: 1, limit: 100, total: 0, totalPages: 1 },
        })
      ),
      http.post(`${API}/forecast/demand`, () =>
        HttpResponse.json({
          success: true,
          data: {
            product: { _id: 'p1', sku: 'SKU-BASE', name: 'Baseline SKU' },
            historyDaysCount: 0,
            sku: 'SKU-BASE',
            horizonDays: 14,
            granularity: 'weekly',
            modelName: 'demand_forecast',
            modelVersion: 'v20261212',
            algorithm: 'seasonal_naive',
            isBaseline: true,
            metrics: {
              wape: 0.42,
              mase: 1.0,
              mae: 15.0,
              rmse: 22.0,
              smape: 40.0,
              empirical_coverage_80: 0.8,
            },
            totalPredictedQty: 30,
            forecast: [{ date: '2026-12-19', predictedQty: 15, lowerBound: 10, upperBound: 20 }],
            featureContributions: [{ feature: 'lag_1w', value: 15, contribution: 0 }],
          },
          error: null,
          meta: {},
        })
      ),
    ]);

    window.history.pushState({}, '', '/forecast');
    render(<App />);

    const user = userEvent.setup();
    await screen.findByRole('option', { name: /SKU-BASE/i });
    await user.click(screen.getByRole('button', { name: /Generate Forecast/i }));

    expect(await screen.findByText(/Baseline \(seasonal_naive\)/i)).toBeInTheDocument();
    expect(screen.getByText(/80\.0% \/ 40%/)).toBeInTheDocument();
  });

  it('shows Forecast error state when ML service fails', async () => {
    mockOwner([
      http.get(`${API}/products`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 'p1', sku: 'SKU-ERR', name: 'Err SKU' }],
          error: null,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        })
      ),
      http.get(`${API}/warehouses`, () =>
        HttpResponse.json({
          success: true,
          data: [],
          error: null,
          meta: { page: 1, limit: 100, total: 0, totalPages: 1 },
        })
      ),
      http.post(`${API}/forecast/demand`, () =>
        HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: 'ML_SERVICE_UNAVAILABLE', message: 'ML down' },
          },
          { status: 503 }
        )
      ),
    ]);

    window.history.pushState({}, '', '/forecast');
    render(<App />);

    const user = userEvent.setup();
    await screen.findByRole('option', { name: /SKU-ERR/i });
    await user.click(screen.getByRole('button', { name: /Generate Forecast/i }));

    expect(await screen.findByText(/ML down/i)).toBeInTheDocument();
  });
});
