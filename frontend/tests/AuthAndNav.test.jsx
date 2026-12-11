import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './setup.js';
import { App } from '../src/App.jsx';
import { setAccessToken } from '../src/api/client.js';

const API = 'http://localhost:4000/api/v1';

function unauthenticatedSetup(extraHandlers = []) {
  setAccessToken(null);
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json(
        { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No cookie' } },
        { status: 401 }
      )
    ),
    ...extraHandlers
  );
}

describe('Auth Flows, Token Refresh & Permission Nav (R2)', () => {
  it('shows Zod validation errors on empty login form', async () => {
    unauthenticatedSetup();
    window.history.pushState({}, '', '/login');
    render(<App />);
    await screen.findByText(/Sign in to SupplyChainX/i);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByText(/Valid email required/i)).toBeInTheDocument();
    expect(screen.getByText(/Password is required/i)).toBeInTheDocument();
  });

  it('shows server error banner on invalid credentials', async () => {
    unauthenticatedSetup([
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
          },
          { status: 401 }
        )
      ),
    ]);
    window.history.pushState({}, '', '/login');
    render(<App />);
    await screen.findByText(/Sign in to SupplyChainX/i);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Email/i), 'bad@x.test');
    await user.type(screen.getByLabelText(/Password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid email or password/i);
  });

  it('validates register form fields and registers new organization', async () => {
    unauthenticatedSetup([
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          {
            success: true,
            data: {
              accessToken: 'tok-reg',
              user: { id: 'u1', orgId: 'o1', name: 'Owner', email: 'o@x.test', role: 'owner' },
              organization: { id: 'o1', name: 'New Org', slug: 'new-org' },
              permissions: { dashboard: ['read'] },
            },
            error: null,
            meta: {},
          },
          { status: 201 }
        )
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
    ]);

    window.history.pushState({}, '', '/register');
    render(<App />);
    await screen.findByRole('heading', { name: /Create Organization/i });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Register Organization/i }));
    expect(
      await screen.findByText(/Organization name must be at least 2 characters/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Password must be at least 8 characters/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Organization Name/i), 'New Org');
    await user.type(screen.getByLabelText(/Owner Full Name/i), 'Owner');
    await user.type(screen.getByLabelText(/Work Email/i), 'o@x.test');
    await user.type(screen.getByLabelText(/Password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: /Register Organization/i }));

    expect(
      await screen.findByRole('heading', { name: /Supply Chain Overview/i })
    ).toBeInTheDocument();
  });

  it('logs out and redirects to /login when refresh fails after 401', async () => {
    let refreshCount = 0;
    setAccessToken(null);
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshCount += 1;
        if (refreshCount === 1) {
          return HttpResponse.json({
            success: true,
            data: { accessToken: 'tok-1' },
            error: null,
            meta: {},
          });
        }
        return HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: 'UNAUTHORIZED', message: 'Session expired' },
          },
          { status: 401 }
        );
      }),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          success: true,
          data: {
            user: { id: 'u1', orgId: 'o1', name: 'Owner', email: 'o@x.test', role: 'owner' },
            organization: { id: 'o1', name: 'Acme', slug: 'acme' },
            permissions: { dashboard: ['read'] },
          },
          error: null,
          meta: {},
        })
      ),
      http.get(`${API}/dashboard/summary`, () =>
        HttpResponse.json(
          { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'Expired' } },
          { status: 401 }
        )
      )
    );

    window.history.pushState({}, '', '/');
    render(<App />);
    expect(await screen.findByText(/Sign in to SupplyChainX/i)).toBeInTheDocument();
  });

  it('hides nav items and action buttons when role lacks permissions', async () => {
    setAccessToken(null);
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ success: true, data: { accessToken: 'tok-wm' }, error: null, meta: {} })
      ),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          success: true,
          data: {
            user: {
              id: 'u2',
              orgId: 'o1',
              name: 'WM',
              email: 'wm@x.test',
              role: 'warehouse_manager',
            },
            organization: { id: 'o1', name: 'Acme', slug: 'acme' },
            permissions: {
              dashboard: ['read'],
              warehouses: ['read', 'create'],
              suppliers: ['read'],
              products: ['read'],
              inventory: ['read', 'move'],
              requisitions: ['read', 'create'],
              forecasts: ['read'],
            },
          },
          error: null,
          meta: {},
        })
      ),
      http.get(`${API}/suppliers`, () =>
        HttpResponse.json({
          success: true,
          data: [],
          error: null,
          meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
        })
      )
    );

    window.history.pushState({}, '', '/suppliers');
    render(<App />);

    await screen.findByText(/No suppliers found/i);
    // warehouse_manager does not have users:read or audit:read -> Team & Audit link is hidden
    expect(screen.queryByRole('link', { name: /Team & Audit/i })).not.toBeInTheDocument();
    // warehouse_manager does not have suppliers:create -> Add Supplier button is hidden
    expect(screen.queryByRole('button', { name: /Add Supplier/i })).not.toBeInTheDocument();
  });

  it('logs out cleanly when clicking Logout button', async () => {
    setAccessToken(null);
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({
          success: true,
          data: { accessToken: 'tok-out' },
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
            permissions: { dashboard: ['read'] },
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
      http.post(`${API}/auth/logout`, () =>
        HttpResponse.json({ success: true, data: { loggedOut: true }, error: null, meta: {} })
      )
    );

    window.history.pushState({}, '', '/');
    render(<App />);
    await screen.findByRole('button', { name: /Logout/i });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Logout/i }));
    await waitFor(() => {
      expect(screen.getByText(/Sign in to SupplyChainX/i)).toBeInTheDocument();
    });
  });
});
