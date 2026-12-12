import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './setup.js';
import { App } from '../src/App.jsx';
import { apiFetchRaw, apiUploadFile, setAccessToken, setOnAuthFailure } from '../src/api/client.js';

const API = 'http://localhost:4000/api/v1';

const OWNER_PERMS = {
  dashboard: ['read'],
  warehouses: ['read', 'create'],
  suppliers: ['read', 'create', 'update'],
  products: ['read', 'create'],
  inventory: ['read', 'move'],
  requisitions: ['read', 'create', 'approve'],
  purchase_orders: ['read', 'create', 'receive', 'close'],
  forecasts: ['read'],
  notifications: ['read', 'update'],
  shipments: ['read', 'create', 'update'],
  analytics: ['read'],
  anomalies: ['read', 'acknowledge'],
  dlq: ['read', 'replay'],
  users: ['read', 'invite'],
  audit: ['read'],
};

function setupAuth(extraHandlers = []) {
  setAccessToken('tok-p2');
  server.use(
    ...extraHandlers,
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({
        success: true,
        data: { accessToken: 'tok-p2-refreshed' },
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
          permissions: OWNER_PERMS,
        },
        error: null,
        meta: {},
      })
    ),
    http.get(`${API}/notifications`, () =>
      HttpResponse.json({
        success: true,
        data: {
          notifications: [
            {
              _id: 'n1',
              title: 'Low stock reorder draft: SKU-1',
              message: 'Draft requisition REQ-01 created awaiting human approval.',
              isRead: false,
            },
          ],
          unreadCount: 1,
        },
        error: null,
        meta: { page: 1, limit: 15, total: 1, totalPages: 1 },
      })
    ),
    http.get(`${API}/dashboard/summary`, () =>
      HttpResponse.json({
        success: true,
        data: {
          inventoryValuePaise: 50000,
          totalUnits: 20,
          lowStockCount: 1,
          openPosCount: 2,
          spendByMonth: [{ month: '2026-12', spendPaise: 50000, orderCount: 1 }],
          supplierOnTimeRatePct: 90,
          supplierDeliveriesTotal: 10,
        },
        error: null,
        meta: {},
      })
    ),
    http.get(`${API}/warehouses`, () =>
      HttpResponse.json({
        success: true,
        data: [{ _id: 'w1', code: 'WH-1', name: 'Main Hub' }],
        error: null,
        meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      })
    ),
    http.get(`${API}/suppliers`, () =>
      HttpResponse.json({
        success: true,
        data: [{ _id: 's1', code: 'SUP-1', name: 'Best Supply' }],
        error: null,
        meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      })
    ),
    http.get(`${API}/products`, () =>
      HttpResponse.json({
        success: true,
        data: [{ _id: 'p1', sku: 'SKU-1', name: 'Widget' }],
        error: null,
        meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      })
    )
  );
}

describe('Phase 2 Frontend Features & API Client Coverage', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('apiUploadFile and apiFetchRaw handle 401 refresh retry and auth failure cleanly', async () => {
    let attempts = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({
          success: true,
          data: { accessToken: 'tok-fresh' },
          error: null,
          meta: {},
        })
      ),
      http.post(`${API}/suppliers/s1/documents`, () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            { success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } },
            { status: 401 }
          );
        }
        return HttpResponse.json(
          { success: true, data: { docId: 'd1' }, error: null, meta: {} },
          { status: 201 }
        );
      }),
      http.get(
        `${API}/analytics/export`,
        () => new HttpResponse('kpi,value\nturnover,2.5\n', { status: 200 })
      )
    );

    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'cert.pdf', {
      type: 'application/pdf',
    });
    const uploaded = await apiUploadFile('/suppliers/s1/documents', { file, docType: 'iso' });
    expect(uploaded.data.docId).toBe('d1');
    expect(attempts).toBe(2);

    const rawRes = await apiFetchRaw('/analytics/export');
    expect(await rawRes.text()).toContain('turnover,2.5');

    const failCb = vi.fn();
    setOnAuthFailure(failCb);
    server.use(
      http.get(`${API}/analytics/export`, () =>
        HttpResponse.json({ success: false }, { status: 401 })
      ),
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ success: false }, { status: 401 }))
    );
    await expect(apiFetchRaw('/analytics/export')).rejects.toThrow();
    expect(failCb).toHaveBeenCalled();
  });

  it('renders NotificationsBell unread badge, expands dropdown, and marks read', async () => {
    const user = userEvent.setup();
    let readCalled = false;
    setupAuth([
      http.get(`${API}/analytics/overview`, () =>
        HttpResponse.json({
          success: true,
          data: {
            kpis: {
              inventoryTurnover: 3.1,
              stockoutRate: 0.05,
              fulfilmentRate: 0.95,
              onTimeDeliveryRate: 0.9,
              forecastAccuracyRate: 0.88,
            },
          },
          error: null,
          meta: {},
        })
      ),
      http.patch(`${API}/notifications/n1/read`, () => {
        readCalled = true;
        return HttpResponse.json({ success: true, data: { isRead: true }, error: null, meta: {} });
      }),
    ]);

    window.history.pushState({}, '', '/dashboard');
    render(<App />);

    const badge = await screen.findByTestId('unread-notifications-badge');
    expect(badge).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: /Alerts\s*1 unread notifications/i }));
    expect(await screen.findByText(/Low stock reorder draft: SKU-1/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Mark read/i }));
    await waitFor(() => expect(readCalled).toBe(true));
  });

  it('supports Dashboard analytics filters and CSV export download', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:mock-csv');
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    let sawFilter = false;
    setupAuth([
      http.get(`${API}/analytics/overview`, ({ request }) => {
        if (new URL(request.url).searchParams.get('warehouseId') === 'w1') sawFilter = true;
        return HttpResponse.json({
          success: true,
          data: {
            kpis: {
              inventoryTurnover: 4.2,
              stockoutRate: 0.02,
              fulfilmentRate: 0.98,
              onTimeDeliveryRate: 0.91,
              forecastAccuracyRate: 0.85,
            },
          },
          error: null,
          meta: {},
        });
      }),
      http.get(`${API}/analytics/export`, () => new HttpResponse('kpi,value\n', { status: 200 })),
    ]);

    window.history.pushState({}, '', '/dashboard');
    render(<App />);

    expect(await screen.findByText('4.2')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by warehouse'), 'w1');
    await waitFor(() => expect(sawFilter).toBe(true));

    await user.click(screen.getByRole('button', { name: /Export Analytics CSV/i }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });

  it('renders ShipmentsPage and displays delay risk + synthetic dataset label + feature contributions', async () => {
    const user = userEvent.setup();
    setupAuth([
      http.get(`${API}/shipments`, () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              _id: 'shp1',
              shipmentNumber: 'SHP-001',
              purchaseOrderId: { _id: 'po1', poNumber: 'PO-001' },
              carrierCode: 'SIM-EXPRESS',
              trackingNumber: 'TRK-001',
              status: 'IN_TRANSIT',
              delayed: true,
              eta: '2026-12-20T00:00:00.000Z',
              statusHistory: [
                { status: 'CREATED', timestamp: '2026-12-12T00:00:00.000Z', note: 'Dispatched' },
              ],
            },
          ],
          error: null,
          meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        })
      ),
      http.post(`${API}/shipments/shp1/predict-delay`, () =>
        HttpResponse.json({
          success: true,
          data: {
            delayedProbability: 0.78,
            predictedDelayed: true,
            riskLevel: 'high',
            algorithm: 'xgboost_calibrated',
            modelVersion: 'v20261211',
            datasetLabel: 'synthetic',
            featureContributions: [{ feature: 'distanceKm', value: 1200, contribution: 0.34 }],
          },
          error: null,
          meta: {},
        })
      ),
    ]);

    window.history.pushState({}, '', '/shipments');
    render(<App />);

    expect(await screen.findByText('SHP-001')).toBeInTheDocument();
    expect(screen.getByText('DELAYED')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Predict Delay Risk/i }));
    expect(await screen.findByText(/Delay Probability: 78%/i)).toBeInTheDocument();
    expect(screen.getByText(/Dataset: synthetic/i)).toBeInTheDocument();
    expect(screen.getByText('distanceKm')).toBeInTheDocument();
  });

  it('renders AnomaliesPage and acknowledges an alert with synthetic badge visible', async () => {
    const user = userEvent.setup();
    let acked = false;
    setupAuth([
      http.get(`${API}/anomalies`, () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              _id: 'an1',
              productId: { sku: 'SKU-1', name: 'Widget' },
              warehouseId: { code: 'WH-1' },
              anomalyScore: 6.4,
              algorithm: 'robust_zscore',
              datasetLabel: 'synthetic',
              severity: 'critical',
              status: 'OPEN',
              createdAt: '2026-12-12T00:00:00.000Z',
              featureContributions: [{ feature: 'qtyZVsProduct', value: 6.4, contribution: 1.0 }],
              notes: 'Extreme spike',
            },
          ],
          error: null,
          meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        })
      ),
      http.post(`${API}/anomalies/an1/acknowledge`, () => {
        acked = true;
        return HttpResponse.json({
          success: true,
          data: { status: 'ACKNOWLEDGED' },
          error: null,
          meta: {},
        });
      }),
    ]);

    window.history.pushState({}, '', '/anomalies');
    render(<App />);

    expect(await screen.findByText(/SKU-1 \(Widget\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/synthetic/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /Acknowledge/i }));
    await waitFor(() => expect(acked).toBe(true));
  });

  it('renders DlqPage and triggers idempotent replay', async () => {
    const user = userEvent.setup();
    setupAuth([
      http.get(`${API}/dlq`, () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              _id: 'dlq1',
              jobName: 'inventory.low_stock',
              jobId: 'job-99',
              attemptsMade: 3,
              errorMessage: 'Transient ML failure',
              status: 'PENDING',
              failedAt: '2026-12-12T00:00:00.000Z',
            },
          ],
          error: null,
          meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        })
      ),
      http.post(`${API}/dlq/dlq1/replay`, () =>
        HttpResponse.json({ success: true, data: { replayed: true }, error: null, meta: {} })
      ),
    ]);

    window.history.pushState({}, '', '/dlq');
    render(<App />);

    expect(await screen.findByText('inventory.low_stock')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Replay Job/i }));
    expect(await screen.findByText(/Replayed dead-letter job dlq1/i)).toBeInTheDocument();
  });
});
