import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './setup.js';
import { App } from '../src/App.jsx';

const API = 'http://localhost:4000/api/v1';

function mockAuthenticatedOwner(extraHandlers = []) {
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({ success: true, data: { accessToken: 'tok-1' }, error: null, meta: {} })
    ),
    http.get(`${API}/auth/me`, () =>
      HttpResponse.json({
        success: true,
        data: {
          user: { id: 'u1', orgId: 'o1', name: 'Owner', email: 'o@x.test', role: 'owner' },
          organization: { id: 'o1', name: 'Acme', slug: 'acme' },
          permissions: {
            dashboard: ['read'],
            warehouses: ['read', 'create', 'delete'],
            products: ['read', 'create'],
            forecasts: ['read'],
          },
        },
        error: null,
        meta: {},
      })
    ),
    ...extraHandlers
  );
}

describe('Warehouses & Forecast Pages', () => {
  it('renders empty state then creates a warehouse via RHF+Zod modal', async () => {
    const warehouses = [];
    mockAuthenticatedOwner([
      http.get(`${API}/warehouses`, () =>
        HttpResponse.json({
          success: true,
          data: warehouses,
          error: null,
          meta: { page: 1, limit: 10, total: warehouses.length, totalPages: 1 },
        })
      ),
      http.post(`${API}/warehouses`, async ({ request }) => {
        const body = await request.json();
        const created = { _id: 'w1', ...body };
        warehouses.push(created);
        return HttpResponse.json(
          { success: true, data: created, error: null, meta: {} },
          { status: 201 }
        );
      }),
    ]);

    window.history.pushState({}, '', '/warehouses');
    render(<App />);

    expect(await screen.findByText(/No warehouses yet/i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Add Warehouse/i }));
    await user.type(screen.getByLabelText(/Warehouse Code/i), 'WH-01');
    await user.type(screen.getByLabelText(/^Name$/i), 'Central Hub');
    await user.type(screen.getByLabelText(/^City$/i), 'Bengaluru');
    await user.click(screen.getByRole('button', { name: /Create Warehouse/i }));

    expect(await screen.findByText('Central Hub')).toBeInTheDocument();
  });

  it('renders ML demand forecast with model version, metrics, and feature contributions', async () => {
    mockAuthenticatedOwner([
      http.get(`${API}/products`, () =>
        HttpResponse.json({
          success: true,
          data: [{ _id: 'p1', sku: 'SKU-1', name: 'Bearing' }],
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
            product: { _id: 'p1', sku: 'SKU-1', name: 'Bearing' },
            historyDaysCount: 14,
            sku: 'SKU-1',
            horizonDays: 7,
            modelName: 'demand_forecast',
            modelVersion: 'v20261211',
            algorithm: 'xgboost',
            isBaseline: false,
            metrics: {
              wape: 0.28,
              mase: 0.85,
              mae: 8.4,
              rmse: 12.1,
              smape: 18.2,
              empirical_coverage_80: 0.81,
            },
            totalPredictedQty: 84,
            forecast: [{ date: '2026-12-12', predictedQty: 12, lowerBound: 8, upperBound: 16 }],
            featureContributions: [{ feature: 'lag_7', value: 12, contribution: 3.4 }],
          },
          error: null,
          meta: {},
        })
      ),
    ]);

    window.history.pushState({}, '', '/forecast');
    render(<App />);

    const user = userEvent.setup();
    await screen.findByRole('option', { name: /SKU-1/i });
    await user.click(screen.getByRole('button', { name: /Generate Forecast/i }));

    expect(await screen.findByText('xgboost')).toBeInTheDocument();
    expect(screen.getByText(/MAE 8.4 · RMSE 12.1/)).toBeInTheDocument();
    expect(screen.getByText(/28.0% \/ 0.85/)).toBeInTheDocument();
    expect(screen.getByText('lag_7')).toBeInTheDocument();
  });
});
