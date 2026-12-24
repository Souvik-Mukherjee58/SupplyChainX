import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../src/api/client.js';
import { fetchAnalyticsExportBlob, useDashboardData } from '../../src/hooks/useDashboardQueries.js';
import {
  useInventoryQueries,
  useRecordMovementMutation,
} from '../../src/hooks/useInventoryQueries.js';
import {
  useProductMutations,
  useProductsList,
  useSupplierDropdown,
  useSupplierMutations,
  useSuppliersList,
  useWarehouseMutations,
  useWarehousesList,
} from '../../src/hooks/useMasterDataQueries.js';
import { useNotificationFeed } from '../../src/hooks/useNotificationFeed.js';
import {
  useAcknowledgeAnomaly,
  useAnomaliesList,
  useCreateInviteMutation,
  useDemandForecastMutation,
  useDlqRecords,
  useForecastLookups,
  useReplayDlqMutation,
  useTeamQueries,
} from '../../src/hooks/useOperationsQueries.js';
import {
  useProcurementMutations,
  useProcurementQueries,
} from '../../src/hooks/useProcurementQueries.js';
import { useShipmentMutations, useShipmentQueries } from '../../src/hooks/useShipmentQueries.js';
import { server } from '../setup.js';

const socketHandlers = new Map();
const socketMock = { on: vi.fn((event, fn) => socketHandlers.set(event, fn)), disconnect: vi.fn() };
const ioMock = vi.fn(() => socketMock);
vi.mock('socket.io-client', () => ({ io: (...args) => ioMock(...args) }));

const API = 'http://localhost:4000/api/v1';

/** @type {Array<{ method: string, path: string, search: string, body: unknown, headers: Headers }>} */
let calls = [];
/** @type {Record<string, { status: number, body: unknown }>} */
let overrides = {};

function recordAll() {
  const handler = async ({ request }) => {
    const url = new URL(request.url);
    const path = url.pathname.replace('/api/v1', '');
    const isJson = (request.headers.get('content-type') ?? '').includes('application/json');
    const text = isJson ? await request.text() : '';
    calls.push({
      method: request.method,
      path,
      search: url.search,
      body: text ? JSON.parse(text) : null,
      headers: request.headers,
    });
    const o = overrides[`${request.method} ${path}`];
    if (o) return HttpResponse.json(o.body, { status: o.status });
    return HttpResponse.json({ success: true, data: { echo: path }, error: null, meta: {} });
  };
  server.use(
    http.get(`${API}/*`, handler),
    http.post(`${API}/*`, handler),
    http.patch(`${API}/*`, handler),
    http.delete(`${API}/*`, handler)
  );
}

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const invalidated = () => invalidate.mock.calls.map((c) => c[0]?.queryKey?.[0]);
  return { wrapper, invalidated };
}

const fail = (status, code, message) => ({
  status,
  body: { success: false, data: null, error: { code, message } },
});
const gets = () => calls.filter((c) => c.method === 'GET').map((c) => c.path + c.search);

beforeEach(() => {
  calls = [];
  overrides = {};
  socketHandlers.clear();
  ioMock.mockClear();
  socketMock.on.mockClear();
  socketMock.disconnect.mockClear();
  recordAll();
});
afterEach(() => setAccessToken(null));

describe('dashboard hooks', () => {
  it('builds the analytics query string from set filters only', async () => {
    const { wrapper } = setup();
    const filters = {
      startDate: '2026-01-01',
      endDate: '',
      warehouseId: 'w1',
      supplierId: '',
      productId: 'p1',
    };
    const { result } = renderHook(() => useDashboardData(filters), { wrapper });
    await waitFor(() => expect(result.current.analyticsQuery.isSuccess).toBe(true));
    expect(result.current.analyticsQueryString).toBe(
      '?startDate=2026-01-01&warehouseId=w1&productId=p1'
    );
    expect(gets()).toEqual(
      expect.arrayContaining([
        '/dashboard/summary',
        '/analytics/overview?startDate=2026-01-01&warehouseId=w1&productId=p1',
        '/warehouses?page=1&limit=50',
        '/suppliers?page=1&limit=50',
        '/products?page=1&limit=50',
      ])
    );
  });

  it('omits the query string when no filter is set and exports a blob', async () => {
    const { wrapper } = setup();
    const empty = { startDate: '', endDate: '', warehouseId: '', supplierId: '', productId: '' };
    const { result } = renderHook(() => useDashboardData(empty), { wrapper });
    await waitFor(() => expect(result.current.analyticsQuery.isSuccess).toBe(true));
    expect(result.current.analyticsQueryString).toBe('');
    expect(gets()).toContain('/analytics/overview');
    const blob = await fetchAnalyticsExportBlob('?warehouseId=w1');
    expect(blob.size).toBeGreaterThan(0);
    expect(gets()).toContain('/analytics/export?warehouseId=w1');
  });
});

describe('inventory hooks', () => {
  it('loads balances (with the low-stock flag) but not movements on the balances tab', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useInventoryQueries({ tab: 'balances', page: 2, lowStockOnly: true, canMove: false }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.balancesQuery.isSuccess).toBe(true));
    expect(gets()).toEqual(['/inventory/balances?page=2&limit=10&lowStockOnly=true']);
  });

  it('loads movements plus lookups on the movements tab when the user can move stock', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useInventoryQueries({ tab: 'movements', page: 3, lowStockOnly: false, canMove: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.movementsQuery.isSuccess).toBe(true));
    await waitFor(() => expect(gets()).toHaveLength(3));
    expect(gets().sort()).toEqual(
      [
        '/inventory/movements?page=3&limit=10',
        '/products?page=1&limit=100',
        '/warehouses?page=1&limit=100',
      ].sort()
    );
  });

  it('records a movement, invalidates inventory and dashboard, and reports errors', async () => {
    const { wrapper, invalidated } = setup();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => useRecordMovementMutation({ onSuccess, onError }), {
      wrapper,
    });
    await act(() => result.current.mutateAsync({ type: 'receipt' }));
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/inventory/movements',
      body: { type: 'receipt' },
    });
    expect(invalidated()).toEqual(['inventory', 'dashboard']);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    overrides['POST /inventory/movements'] = fail(400, 'INSUFFICIENT_STOCK', 'Not enough');
    await act(() => result.current.mutateAsync({ type: 'issue' }).catch(() => undefined));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Not enough' }));
  });
});

describe('master data hooks', () => {
  it.each([
    ['warehouses', useWarehousesList],
    ['products', useProductsList],
    ['suppliers', useSuppliersList],
  ])('lists %s with page and an encoded search term', async (name, hook) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => hook(2, 'a b&c'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(gets()).toEqual([`/${name}?page=2&limit=10&search=a%20b%26c`]);
  });

  it('lists without a search parameter when search is blank', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useWarehousesList(1, ''), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(gets()).toEqual(['/warehouses?page=1&limit=10']);
  });

  it('loads the supplier dropdown only when enabled', async () => {
    const { wrapper } = setup();
    const off = renderHook(() => useSupplierDropdown(false), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(off.result.current.fetchStatus).toBe('idle');
    expect(gets()).toEqual([]);
    const on = renderHook(() => useSupplierDropdown(true), { wrapper });
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(gets()).toEqual(['/suppliers?page=1&limit=100']);
  });

  it.each([
    ['warehouses', useWarehouseMutations],
    ['products', useProductMutations],
    ['suppliers', useSupplierMutations],
  ])('%s create/delete call the API, invalidate the list and report errors', async (name, hook) => {
    const { wrapper, invalidated } = setup();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => hook({ onSuccess, onError }), { wrapper });
    await act(() => result.current.createMut.mutateAsync({ code: 'X' }));
    await act(() => result.current.deleteMut.mutateAsync('id9'));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST /${name}`,
      `DELETE /${name}/id9`,
    ]);
    expect(calls[0]?.body).toEqual({ code: 'X' });
    expect(invalidated()).toEqual([name, name]);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    overrides[`POST /${name}`] = fail(409, 'CONFLICT', 'Duplicate');
    await act(() => result.current.createMut.mutateAsync({}).catch(() => undefined));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Duplicate' }));
  });

  it('uploads supplier documents as compliance and refreshes suppliers', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useSupplierMutations(), { wrapper });
    await act(() =>
      result.current.uploadMut.mutateAsync({ supplierId: 's1', file: new File(['x'], 'a.pdf') })
    );
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/suppliers/s1/documents' });
    expect(invalidated()).toEqual(['suppliers']);
  });
});

describe('operations hooks', () => {
  it('lists anomalies and DLQ records with an optional status filter', async () => {
    const { wrapper } = setup();
    const a = renderHook(() => useAnomaliesList(2, 'OPEN'), { wrapper });
    const d = renderHook(() => useDlqRecords(3, ''), { wrapper });
    await waitFor(() =>
      expect(a.result.current.isSuccess && d.result.current.isSuccess).toBe(true)
    );
    expect(gets().sort()).toEqual(
      ['/anomalies?page=2&limit=10&status=OPEN', '/dlq?page=3&limit=10'].sort()
    );
  });

  it('acknowledges an anomaly and refreshes anomalies and notifications', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useAcknowledgeAnomaly(), { wrapper });
    await act(() => result.current.mutateAsync('an1'));
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/anomalies/an1/acknowledge' });
    expect(invalidated()).toEqual(['anomalies', 'notifications']);
  });

  it('replays a DLQ job, passes the id to onSuccess and refreshes dependants', async () => {
    const { wrapper, invalidated } = setup();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => useReplayDlqMutation({ onSuccess, onError }), { wrapper });
    await act(() => result.current.mutateAsync('d1'));
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/dlq/d1/replay' });
    expect(onSuccess).toHaveBeenCalledWith('d1');
    expect(invalidated()).toEqual(['dlq', 'requisitions', 'anomalies']);

    overrides['POST /dlq/d2/replay'] = fail(409, 'ALREADY_REPLAYED', 'Already');
    await act(() => result.current.mutateAsync('d2').catch(() => undefined));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'ALREADY_REPLAYED' }));
  });

  it('loads forecast lookups and posts a forecast request', async () => {
    const { wrapper } = setup();
    const lookups = renderHook(() => useForecastLookups(), { wrapper });
    await waitFor(() => expect(lookups.result.current.productsQuery.isSuccess).toBe(true));
    const mut = renderHook(() => useDemandForecastMutation(), { wrapper });
    await act(() => mut.result.current.mutateAsync({ productId: 'p1', horizonDays: 7 }));
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/forecast/demand',
      body: { productId: 'p1', horizonDays: 7 },
    });
    expect(gets()).toEqual(
      expect.arrayContaining(['/products?page=1&limit=100', '/warehouses?page=1&limit=100'])
    );
  });

  it('loads team data according to permissions and creates invites', async () => {
    const { wrapper, invalidated } = setup();
    const t = renderHook(
      () => useTeamQueries({ canReadUsers: false, canReadAudit: true, auditPage: 4 }),
      { wrapper }
    );
    await waitFor(() => expect(t.result.current.auditQuery.isSuccess).toBe(true));
    expect(gets()).toEqual(['/audit?page=4&limit=10']);
    expect(t.result.current.usersQuery.fetchStatus).toBe('idle');

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const inv = renderHook(() => useCreateInviteMutation({ onSuccess, onError }), { wrapper });
    await act(() => inv.result.current.mutateAsync({ email: 'a@b.c', role: 'analyst' }));
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(invalidated()).toContain('audit');
    overrides['POST /rbac/invites'] = fail(409, 'EMAIL_EXISTS', 'Exists');
    await act(() => inv.result.current.mutateAsync({}).catch(() => undefined));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'EMAIL_EXISTS' }));
  });

  it('loads users when permitted', async () => {
    const { wrapper } = setup();
    const t = renderHook(
      () => useTeamQueries({ canReadUsers: true, canReadAudit: false, auditPage: 1 }),
      { wrapper }
    );
    await waitFor(() => expect(t.result.current.usersQuery.isSuccess).toBe(true));
    expect(gets()).toEqual(['/rbac/users?page=1&limit=50']);
  });
});

describe('procurement hooks', () => {
  it('loads the active tab list plus lookups', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useProcurementQueries({ tab: 'purchase-orders', page: 2 }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.poQuery.isSuccess).toBe(true));
    await waitFor(() =>
      expect(gets()).toEqual(
        expect.arrayContaining([
          '/procurement/purchase-orders?page=2&limit=10',
          '/warehouses?page=1&limit=100',
          '/suppliers?page=1&limit=100',
          '/products?page=1&limit=100',
        ])
      )
    );
    expect(gets()).not.toContain('/procurement/requisitions?page=2&limit=10');
  });

  it('runs create, requisition and PO actions with the right callbacks and invalidations', async () => {
    const { wrapper, invalidated } = setup();
    const handlers = {
      onCreateSuccess: vi.fn(),
      onReqActionSuccess: vi.fn(),
      onPoActionSuccess: vi.fn(),
      onError: vi.fn(),
    };
    const { result } = renderHook(() => useProcurementMutations(handlers), { wrapper });
    await act(() => result.current.createReqMut.mutateAsync({ items: [] }));
    await act(() =>
      result.current.reqActionMut.mutateAsync({ id: 'r1', action: 'approve', body: { version: 1 } })
    );
    await act(() =>
      result.current.poActionMut.mutateAsync({ id: 'po1', action: 'close', body: { version: 2 } })
    );
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /procurement/requisitions',
      'POST /procurement/requisitions/r1/approve',
      'POST /procurement/purchase-orders/po1/close',
    ]);
    expect(calls[1]?.body).toEqual({ version: 1 });
    expect(handlers.onCreateSuccess).toHaveBeenCalledTimes(1);
    expect(handlers.onReqActionSuccess).toHaveBeenCalledTimes(1);
    expect(handlers.onPoActionSuccess).toHaveBeenCalledTimes(1);
    expect(invalidated()).toEqual(
      expect.arrayContaining(['procurement', 'inventory', 'dashboard'])
    );

    overrides['POST /procurement/requisitions/r2/submit'] = fail(409, 'CONFLICT', 'Stale');
    await act(() =>
      result.current.reqActionMut
        .mutateAsync({ id: 'r2', action: 'submit', body: {} })
        .catch(() => undefined)
    );
    expect(handlers.onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Stale' }));
  });
});

describe('shipment hooks', () => {
  it('loads shipments and only loads PO options when asked', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useShipmentQueries(2, false), { wrapper });
    await waitFor(() => expect(result.current.shipmentsQuery.isSuccess).toBe(true));
    expect(gets()).toEqual(['/shipments?page=2&limit=10']);
    const withPos = renderHook(() => useShipmentQueries(1, true), { wrapper });
    await waitFor(() => expect(withPos.result.current.posQuery.isSuccess).toBe(true));
    expect(gets()).toContain('/procurement/purchase-orders?page=1&limit=50');
  });

  it('creates with an idempotency key, tracks with optional delay hours, and predicts', async () => {
    const { wrapper, invalidated } = setup();
    const handlers = { onCreateSuccess: vi.fn(), onPredicted: vi.fn(), onError: vi.fn() };
    const { result } = renderHook(() => useShipmentMutations(handlers), { wrapper });
    await act(() => result.current.createMut.mutateAsync({ purchaseOrderId: 'po1' }));
    await act(() => result.current.trackMut.mutateAsync({ id: 's1', action: 'advance' }));
    await act(() =>
      result.current.trackMut.mutateAsync({ id: 's1', action: 'delay', delayHours: 12 })
    );
    await act(() => result.current.predictMut.mutateAsync('s1'));
    expect(calls[0]?.headers.get('idempotency-key')).toMatch(/^ui-shp-/);
    expect(calls[1]?.body).toEqual({ action: 'advance' });
    expect(calls[2]?.body).toEqual({ action: 'delay', delayHours: 12 });
    expect(calls[3]).toMatchObject({
      path: '/shipments/s1/predict-delay',
      body: { weatherRiskScore: 0.45 },
    });
    expect(handlers.onCreateSuccess).toHaveBeenCalledTimes(1);
    expect(handlers.onPredicted).toHaveBeenCalledWith({ echo: '/shipments/s1/predict-delay' });
    expect(invalidated()).toEqual(
      expect.arrayContaining(['shipments', 'notifications', 'analytics'])
    );

    overrides['POST /shipments/s2/track'] = fail(409, 'INVALID_STATE', 'Nope');
    await act(() =>
      result.current.trackMut.mutateAsync({ id: 's2', action: 'deliver' }).catch(() => undefined)
    );
    expect(handlers.onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_STATE' })
    );
  });
});

describe('notification feed', () => {
  it('does nothing until authenticated with a token', async () => {
    const { wrapper } = setup();
    renderHook(() => useNotificationFeed(false), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(gets()).toEqual([]);
    expect(ioMock).not.toHaveBeenCalled();
  });

  it('needs both a session and an access token before opening the socket', async () => {
    setAccessToken(null);
    const { wrapper } = setup();
    renderHook(() => useNotificationFeed(true), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(ioMock).not.toHaveBeenCalled();
  });

  it('reconnects when the session flag flips and closes the old socket', async () => {
    setAccessToken('tok-flip');
    const { wrapper } = setup();
    const { rerender } = renderHook(({ on }) => useNotificationFeed(on), {
      wrapper,
      initialProps: { on: true },
    });
    await waitFor(() => expect(ioMock).toHaveBeenCalledTimes(1));
    rerender({ on: false });
    expect(socketMock.disconnect).toHaveBeenCalledTimes(1);
    rerender({ on: true });
    await waitFor(() => expect(ioMock).toHaveBeenCalledTimes(2));
  });

  it('loads notifications, subscribes over the socket with the token and refreshes on events', async () => {
    setAccessToken('tok-sock');
    const { wrapper, invalidated } = setup();
    const { result, unmount } = renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(result.current.notifQuery.isSuccess).toBe(true));
    expect(gets()).toEqual(['/notifications?page=1&limit=15']);
    expect(ioMock).toHaveBeenCalledWith('http://localhost:4000', {
      auth: { token: 'tok-sock' },
      transports: ['websocket', 'polling'],
    });
    // F6 (J5): the socket also tracks its connection to refresh its token and send `since`.
    expect([...socketHandlers.keys()]).toEqual([
      'notification:created',
      'notifications:synced',
      'connect',
      'disconnect',
      'connect_error',
    ]);
    socketHandlers.get('notification:created')();
    expect(invalidated()).toEqual(['notifications', 'requisitions', 'anomalies']);

    await act(() => result.current.markReadMut.mutateAsync('n1'));
    await act(() => result.current.markAllMut.mutateAsync());
    expect(calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([
      'PATCH /notifications/n1/read',
      'POST /notifications/read-all',
    ]);
    unmount();
    expect(socketMock.disconnect).toHaveBeenCalledTimes(1);
  });
});
