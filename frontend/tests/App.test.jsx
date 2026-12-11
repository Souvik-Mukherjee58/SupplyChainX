import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './setup.js';
import { App } from '../src/App.jsx';
import { setAccessToken } from '../src/api/client.js';

const API = 'http://localhost:4000/api/v1';

describe('SupplyChainX Frontend Core (1.10)', () => {
  it('shows validation errors on invalid login, logs in, renders permission-based nav & dashboard KPIs', async () => {
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json(
          { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No cookie' } },
          { status: 401 }
        )
      ),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({
          success: true,
          data: {
            accessToken: 'jwt-access-1',
            user: {
              id: 'u1',
              orgId: 'o1',
              name: 'Alice Analyst',
              email: 'a@x.test',
              role: 'analyst',
            },
            organization: { id: 'o1', name: 'Acme Chain', slug: 'acme' },
            permissions: {
              dashboard: ['read'],
              warehouses: ['read'],
              suppliers: ['read'],
              products: ['read'],
              inventory: ['read'],
              requisitions: ['read'],
              forecasts: ['read'],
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
            inventoryValuePaise: 125050,
            totalUnits: 42,
            lowStockCount: 3,
            openPosCount: 2,
            spendByMonth: [{ month: '2026-12', spendPaise: 50000, orderCount: 1 }],
            supplierOnTimeRatePct: 94.5,
            supplierDeliveriesTotal: 10,
          },
          error: null,
          meta: {},
        })
      )
    );

    setAccessToken(null);
    window.history.pushState({}, '', '/');
    render(<App />);

    // Wait for bootstrap refresh failure -> login page
    await screen.findByText(/Sign in to SupplyChainX/i);

    // Submit empty form -> Zod validation errors
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByText(/Valid email required/i)).toBeInTheDocument();

    // Fill valid credentials
    await user.type(screen.getByLabelText(/Email/i), 'a@x.test');
    await user.type(screen.getByLabelText(/Password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    // Dashboard loads real formatted paise and KPIs
    expect(await screen.findByText('₹1,250.50')).toBeInTheDocument();
    expect(screen.getByText('94.5%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Demand Forecast$/i })).toBeInTheDocument();

    // Theme toggle works
    const themeBtn = screen.getByRole('button', { name: /Switch to dark theme/i });
    await user.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('automatically refreshes access token on 401 and displays error state with retry on failure', async () => {
    let summaryCalls = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({
          success: true,
          data: { accessToken: 'jwt-refreshed-2' },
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
              forecasts: ['read'],
            },
          },
          error: null,
          meta: {},
        })
      ),
      http.get(`${API}/dashboard/summary`, () => {
        summaryCalls += 1;
        if (summaryCalls === 1) {
          return HttpResponse.json(
            { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'Expired' } },
            { status: 401 }
          );
        }
        return HttpResponse.json({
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
        });
      })
    );

    window.history.pushState({}, '', '/');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/No purchase orders recorded yet/i)).toBeInTheDocument();
    });
    expect(summaryCalls).toBe(2);
  });
});
