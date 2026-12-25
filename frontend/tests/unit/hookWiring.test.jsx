// Purpose: Pin how every data hook talks to the API: exact URLs, cache keys, enabled flags, abort-signal forwarding, cache invalidation and error forwarding.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, apiUploadFile } from '../../src/api/client.js';
import { useDashboardData } from '../../src/hooks/useDashboardQueries.js';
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
  useResolveAnomaly,
  useAnomaliesList,
  useCreateInviteMutation,
  useDlqRecords,
  useForecastLookups,
  useReplayDlqMutation,
  useTeamQueries,
} from '../../src/hooks/useOperationsQueries.js';
import {
  useProcurementMutations,
  useProcurementQueries,
} from '../../src/hooks/useProcurementQueries.js';
import {
  useCancelShipmentMutation,
  useShipmentMutations,
  useShipmentQueries,
} from '../../src/hooks/useShipmentQueries.js';
import { server } from '../setup.js';

vi.mock('../../src/api/client.js', async (importOriginal) => {
  const actual = /** @type {typeof import('../../src/api/client.js')} */ (await importOriginal());
  return {
    ...actual,
    apiRequest: vi.fn(actual.apiRequest),
    apiUploadFile: vi.fn(actual.apiUploadFile),
  };
});

const API = 'http://localhost:4000/api/v1';
const request = /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (apiRequest));
const upload = /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (apiUploadFile));
let failing = false;

beforeEach(() => {
  failing = false;
  request.mockClear();
  upload.mockClear();
  const reply = () =>
    failing
      ? HttpResponse.json(
          { success: false, error: { code: 'CONFLICT', message: 'Boom' } },
          { status: 409 }
        )
      : HttpResponse.json({ success: true, data: { id: 'x' }, error: null, meta: {} });
  server.use(
    http.get(`${API}/*`, reply),
    http.post(`${API}/*`, reply),
    http.patch(`${API}/*`, reply),
    http.delete(`${API}/*`, reply)
  );
});

afterEach(() => vi.clearAllMocks());

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = (/** @type {{ children: import('react').ReactNode }} */ { children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const keys = () =>
    client
      .getQueryCache()
      .findAll()
      .map((q) => JSON.stringify(q.queryKey))
      .sort();
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const invalidatedKeys = () =>
    invalidated.mock.calls.map((c) => JSON.stringify(/** @type {any} */ (c[0])?.queryKey));
  return { client, wrapper, keys, invalidatedKeys };
}

/**
 * @typedef {object} QueryCase
 * @property {string} name
 * @property {() => unknown} useCase
 * @property {string[]} urls every GET the hook must issue, and no other
 * @property {string[]} keys every cache key it must create (disabled queries still create one)
 */

/** @type {QueryCase[]} */
const QUERY_CASES = [
  {
    name: 'warehouses list with an encoded search',
    useCase: () => useWarehousesList(2, 'a b&c'),
    urls: ['/warehouses?page=2&limit=10&search=a%20b%26c'],
    keys: ['["warehouses",2,"a b&c"]'],
  },
  {
    name: 'warehouses list without search',
    useCase: () => useWarehousesList(1, ''),
    urls: ['/warehouses?page=1&limit=10'],
    keys: ['["warehouses",1,""]'],
  },
  {
    name: 'products list',
    useCase: () => useProductsList(3, 'bolt'),
    urls: ['/products?page=3&limit=10&search=bolt'],
    keys: ['["products",3,"bolt"]'],
  },
  {
    name: 'products list without search',
    useCase: () => useProductsList(1, ''),
    urls: ['/products?page=1&limit=10'],
    keys: ['["products",1,""]'],
  },
  {
    name: 'suppliers list',
    useCase: () => useSuppliersList(1, 'acme'),
    urls: ['/suppliers?page=1&limit=10&search=acme'],
    keys: ['["suppliers",1,"acme"]'],
  },
  {
    name: 'suppliers list without search',
    useCase: () => useSuppliersList(4, ''),
    urls: ['/suppliers?page=4&limit=10'],
    keys: ['["suppliers",4,""]'],
  },
  {
    name: 'supplier dropdown',
    useCase: () => useSupplierDropdown(true),
    urls: ['/suppliers?page=1&limit=100'],
    keys: ['["suppliers","dropdown"]'],
  },
  {
    name: 'supplier dropdown disabled',
    useCase: () => useSupplierDropdown(false),
    urls: [],
    keys: ['["suppliers","dropdown"]'],
  },
  {
    name: 'procurement on the requisitions tab',
    useCase: () => useProcurementQueries({ tab: 'requisitions', page: 2 }),
    urls: [
      '/procurement/requisitions?page=2&limit=10',
      '/products?page=1&limit=100',
      '/suppliers?page=1&limit=100',
      '/warehouses?page=1&limit=100',
    ],
    keys: [
      '["procurement","purchase-orders",2]',
      '["procurement","requisitions",2]',
      '["products","proc"]',
      '["suppliers","proc"]',
      '["warehouses","proc"]',
    ],
  },
  {
    name: 'procurement on the purchase-orders tab',
    useCase: () => useProcurementQueries({ tab: 'purchase-orders', page: 1 }),
    urls: [
      '/procurement/purchase-orders?page=1&limit=10',
      '/products?page=1&limit=100',
      '/suppliers?page=1&limit=100',
      '/warehouses?page=1&limit=100',
    ],
    keys: [
      '["procurement","purchase-orders",1]',
      '["procurement","requisitions",1]',
      '["products","proc"]',
      '["suppliers","proc"]',
      '["warehouses","proc"]',
    ],
  },
  {
    name: 'inventory balances without move rights',
    useCase: () =>
      useInventoryQueries({ tab: 'balances', page: 1, lowStockOnly: true, canMove: false }),
    urls: ['/inventory/balances?page=1&limit=10&lowStockOnly=true'],
    keys: [
      '["inventory","balances",1,true]',
      '["inventory","movements",1]',
      '["products","all"]',
      '["warehouses","all"]',
    ],
  },
  {
    name: 'inventory movements with move rights',
    useCase: () =>
      useInventoryQueries({ tab: 'movements', page: 3, lowStockOnly: false, canMove: true }),
    urls: [
      '/inventory/movements?page=3&limit=10',
      '/products?page=1&limit=100',
      '/warehouses?page=1&limit=100',
    ],
    keys: [
      '["inventory","balances",3,false]',
      '["inventory","movements",3]',
      '["products","all"]',
      '["warehouses","all"]',
    ],
  },
  {
    name: 'shipments without PO options',
    useCase: () => useShipmentQueries(2, false),
    urls: ['/shipments?page=2&limit=10'],
    keys: ['["procurement","purchase-orders","for-shipment"]', '["shipments",2]'],
  },
  {
    name: 'shipments with PO options',
    useCase: () => useShipmentQueries(1, true),
    urls: ['/procurement/purchase-orders?page=1&limit=50', '/shipments?page=1&limit=10'],
    keys: ['["procurement","purchase-orders","for-shipment"]', '["shipments",1]'],
  },
  {
    name: 'anomalies without a status filter',
    useCase: () => useAnomaliesList(1, ''),
    urls: ['/anomalies?page=1&limit=10'],
    keys: ['["anomalies",1,""]'],
  },
  {
    name: 'anomalies filtered by status',
    useCase: () => useAnomaliesList(2, 'OPEN'),
    urls: ['/anomalies?page=2&limit=10&status=OPEN'],
    keys: ['["anomalies",2,"OPEN"]'],
  },
  {
    name: 'dead letters without a status filter',
    useCase: () => useDlqRecords(1, ''),
    urls: ['/dlq?page=1&limit=10'],
    keys: ['["dlq",1,""]'],
  },
  {
    name: 'dead letters filtered by status',
    useCase: () => useDlqRecords(1, 'PENDING'),
    urls: ['/dlq?page=1&limit=10&status=PENDING'],
    keys: ['["dlq",1,"PENDING"]'],
  },
  {
    name: 'forecast lookups',
    useCase: () => useForecastLookups(),
    urls: ['/products?page=1&limit=100', '/warehouses?page=1&limit=100'],
    keys: ['["products","forecast"]', '["warehouses","forecast"]'],
  },
  {
    name: 'team users only',
    useCase: () => useTeamQueries({ canReadUsers: true, canReadAudit: false, auditPage: 1 }),
    urls: ['/rbac/users?page=1&limit=50'],
    keys: ['["audit",1]', '["rbac","users"]'],
  },
  {
    name: 'team audit only',
    useCase: () => useTeamQueries({ canReadUsers: false, canReadAudit: true, auditPage: 3 }),
    urls: ['/audit?page=3&limit=10'],
    keys: ['["audit",3]', '["rbac","users"]'],
  },
  {
    name: 'notification feed signed in',
    useCase: () => useNotificationFeed(true),
    urls: ['/notifications?page=1&limit=15'],
    keys: ['["notifications"]'],
  },
  {
    name: 'notification feed signed out',
    useCase: () => useNotificationFeed(false),
    urls: [],
    keys: ['["notifications"]'],
  },
  {
    name: 'dashboard',
    useCase: () =>
      useDashboardData({
        startDate: '2026-01-01',
        endDate: '',
        warehouseId: '',
        supplierId: 's1',
        productId: '',
      }),
    urls: [
      '/analytics/overview?startDate=2026-01-01&supplierId=s1',
      '/dashboard/summary',
      '/products?page=1&limit=50',
      '/suppliers?page=1&limit=50',
      '/warehouses?page=1&limit=50',
    ],
    keys: [
      '["analytics","overview",{"startDate":"2026-01-01","endDate":"","warehouseId":"","supplierId":"s1","productId":""}]',
      '["dashboard","summary"]',
      '["products","filter"]',
      '["suppliers","filter"]',
      '["warehouses","filter"]',
    ],
  },
];

describe('query hooks', () => {
  it.each(QUERY_CASES.map((c) => [c.name, c]))('%s', async (_name, c) => {
    const { wrapper, keys, client } = setup();
    renderHook(() => c.useCase(), { wrapper });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(c.urls.length));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(request.mock.calls.map((call) => call[0]).sort()).toEqual([...c.urls].sort());
    for (const call of request.mock.calls) {
      expect(call[1]).toEqual({ signal: expect.any(AbortSignal) });
    }
    expect(keys()).toEqual([...c.keys].sort());
  });

  it('each analytics filter key is forwarded only when set', async () => {
    const { wrapper, client } = setup();
    const all = {
      startDate: 'a',
      endDate: 'b',
      warehouseId: 'w',
      supplierId: 's',
      productId: 'p',
    };
    renderHook(() => useDashboardData(all), { wrapper });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(request.mock.calls.map((call) => call[0])).toContain(
      '/analytics/overview?startDate=a&endDate=b&warehouseId=w&supplierId=s&productId=p'
    );
  });
});

/**
 * @typedef {object} MutationCase
 * @property {string} name
 * @property {(handlers: Record<string, (...args: any[]) => void>) => any} useCase
 * @property {(r: any) => void} run
 * @property {[string, Record<string, unknown>]} call the apiRequest (or upload) call it makes
 * @property {string[]} invalidates
 * @property {string} [success] handler name called on success
 * @property {boolean} [forwardsErrors]
 * @property {boolean} [isUpload]
 */

/** @type {MutationCase[]} */
const MUTATION_CASES = [
  {
    name: 'create warehouse',
    useCase: (h) => useWarehouseMutations(h),
    run: (r) => r.createMut.mutate({ code: 'W' }),
    call: ['/warehouses', { method: 'POST', body: { code: 'W' } }],
    invalidates: ['["warehouses"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'delete warehouse',
    useCase: (h) => useWarehouseMutations(h),
    run: (r) => r.deleteMut.mutate('w1'),
    call: ['/warehouses/w1', { method: 'DELETE' }],
    invalidates: ['["warehouses"]'],
  },
  {
    name: 'create product',
    useCase: (h) => useProductMutations(h),
    run: (r) => r.createMut.mutate({ sku: 'S' }),
    call: ['/products', { method: 'POST', body: { sku: 'S' } }],
    invalidates: ['["products"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'delete product',
    useCase: (h) => useProductMutations(h),
    run: (r) => r.deleteMut.mutate('p1'),
    call: ['/products/p1', { method: 'DELETE' }],
    invalidates: ['["products"]'],
  },
  {
    name: 'create supplier',
    useCase: (h) => useSupplierMutations(h),
    run: (r) => r.createMut.mutate({ code: 'S' }),
    call: ['/suppliers', { method: 'POST', body: { code: 'S' } }],
    invalidates: ['["suppliers"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'delete supplier',
    useCase: (h) => useSupplierMutations(h),
    run: (r) => r.deleteMut.mutate('s1'),
    call: ['/suppliers/s1', { method: 'DELETE' }],
    invalidates: ['["suppliers"]'],
  },
  {
    name: 'upload supplier document',
    useCase: (h) => useSupplierMutations(h),
    run: (r) => r.uploadMut.mutate({ supplierId: 's1', file: new File(['x'], 'c.pdf') }),
    call: ['/suppliers/s1/documents', { file: expect.any(File), docType: 'compliance' }],
    invalidates: ['["suppliers"]'],
    isUpload: true,
  },
  {
    name: 'record movement',
    useCase: (h) => useRecordMovementMutation(h),
    run: (r) => r.mutate({ type: 'receipt' }),
    call: ['/inventory/movements', expect.objectContaining({ method: 'POST' })],
    invalidates: ['["inventory"]', '["dashboard"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'create shipment',
    useCase: (h) => useShipmentMutations(h),
    run: (r) => r.createMut.mutate({ poId: 'p' }),
    call: [
      '/shipments',
      {
        method: 'POST',
        body: { poId: 'p' },
        headers: { 'Idempotency-Key': expect.stringMatching(/^ui-shp-[0-9a-f-]{36}$/) },
      },
    ],
    invalidates: ['["shipments"]'],
    success: 'onCreateSuccess',
    forwardsErrors: true,
  },
  {
    // L2 (overnight 5): cancelling a shipment frees its order, so procurement refreshes too.
    name: 'cancel shipment',
    useCase: (h) => useCancelShipmentMutation(h),
    run: (r) => r.mutate({ id: 's1', version: 3 }),
    call: [
      '/shipments/s1/cancel',
      {
        method: 'POST',
        body: { version: 3, reason: 'Cancelled from the Shipments page' },
      },
    ],
    invalidates: ['["shipments"]', '["notifications"]', '["procurement"]'],
    success: 'onCancelled',
    forwardsErrors: true,
  },
  {
    name: 'track shipment with a delay',
    useCase: (h) => useShipmentMutations(h),
    run: (r) => r.trackMut.mutate({ id: 's1', action: 'delay', delayHours: 6 }),
    call: ['/shipments/s1/track', { method: 'POST', body: { action: 'delay', delayHours: 6 } }],
    invalidates: ['["shipments"]', '["notifications"]', '["analytics"]'],
    forwardsErrors: true,
  },
  {
    name: 'track shipment without a delay',
    useCase: (h) => useShipmentMutations(h),
    run: (r) => r.trackMut.mutate({ id: 's1', action: 'advance' }),
    call: ['/shipments/s1/track', { method: 'POST', body: { action: 'advance' } }],
    invalidates: ['["shipments"]', '["notifications"]', '["analytics"]'],
  },
  {
    // G17 (overnight 5): the row's version goes with the update.
    name: 'track shipment with its version',
    useCase: (h) => useShipmentMutations(h),
    run: (r) => r.trackMut.mutate({ id: 's1', action: 'advance', version: 7 }),
    call: ['/shipments/s1/track', { method: 'POST', body: { action: 'advance', version: 7 } }],
    invalidates: ['["shipments"]', '["notifications"]', '["analytics"]'],
  },
  {
    name: 'predict delay',
    useCase: (h) => useShipmentMutations(h),
    run: (r) => r.predictMut.mutate('s1'),
    call: ['/shipments/s1/predict-delay', { method: 'POST', body: { weatherRiskScore: 0.45 } }],
    invalidates: ['["shipments"]', '["notifications"]'],
    success: 'onPredicted',
    forwardsErrors: true,
  },
  {
    name: 'acknowledge anomaly',
    useCase: () => useAcknowledgeAnomaly(),
    run: (r) => r.mutate('a1'),
    call: ['/anomalies/a1/acknowledge', { method: 'POST', body: { notes: 'Reviewed by manager' } }],
    invalidates: ['["anomalies"]', '["notifications"]'],
  },
  {
    // L3 (overnight 5)
    name: 'resolve anomaly',
    useCase: () => useResolveAnomaly(),
    run: (r) => r.mutate('a1'),
    call: ['/anomalies/a1/resolve', { method: 'POST', body: { notes: 'Resolved by manager' } }],
    invalidates: ['["anomalies"]', '["notifications"]'],
  },
  {
    name: 'replay dead letter',
    useCase: (h) => useReplayDlqMutation(h),
    run: (r) => r.mutate('d1'),
    call: ['/dlq/d1/replay', { method: 'POST' }],
    invalidates: ['["dlq"]', '["procurement"]', '["anomalies"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'create invite',
    useCase: (h) => useCreateInviteMutation(h),
    run: (r) => r.mutate({ email: 'a@b.c', role: 'analyst' }),
    call: ['/rbac/invites', { method: 'POST', body: { email: 'a@b.c', role: 'analyst' } }],
    invalidates: ['["audit"]'],
    success: 'onSuccess',
    forwardsErrors: true,
  },
  {
    name: 'create requisition',
    useCase: (h) => useProcurementMutations(h),
    run: (r) => r.createReqMut.mutate({ items: [] }),
    // F10 (J5): a requisition is created with an Idempotency-Key, like a shipment.
    call: [
      '/procurement/requisitions',
      {
        method: 'POST',
        body: { items: [] },
        headers: { 'Idempotency-Key': expect.stringMatching(/^ui-proc-[0-9a-f-]{36}$/) },
      },
    ],
    invalidates: ['["procurement"]', '["inventory"]', '["dashboard"]'],
    success: 'onCreateSuccess',
    forwardsErrors: true,
  },
  {
    name: 'requisition action',
    useCase: (h) => useProcurementMutations(h),
    run: (r) => r.reqActionMut.mutate({ id: 'r1', action: 'approve', body: { version: 2 } }),
    call: ['/procurement/requisitions/r1/approve', { method: 'POST', body: { version: 2 } }],
    invalidates: ['["procurement"]', '["inventory"]', '["dashboard"]'],
    success: 'onReqActionSuccess',
    forwardsErrors: true,
  },
  {
    name: 'purchase order action',
    useCase: (h) => useProcurementMutations(h),
    run: (r) => r.poActionMut.mutate({ id: 'p1', action: 'close', body: { version: 1 } }),
    call: ['/procurement/purchase-orders/p1/close', { method: 'POST', body: { version: 1 } }],
    invalidates: ['["procurement"]', '["inventory"]', '["dashboard"]'],
    success: 'onPoActionSuccess',
    forwardsErrors: true,
  },
];

/** @param {MutationCase} c */
function handlerSpies(c) {
  /** @type {Record<string, import('vitest').Mock>} */
  const handlers = { onError: vi.fn() };
  if (c.success) handlers[c.success] = vi.fn();
  return handlers;
}

describe('mutation hooks', () => {
  it.each(MUTATION_CASES.map((c) => [c.name, c]))(
    '%s calls the API, invalidates and reports success',
    async (_name, c) => {
      const { wrapper, invalidatedKeys } = setup();
      const handlers = handlerSpies(c);
      const { result } = renderHook(() => c.useCase(handlers), { wrapper });
      act(() => c.run(result.current));
      const spy = c.isUpload ? upload : request;
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(spy.mock.calls[0]).toEqual(c.call);
      await waitFor(() => expect(invalidatedKeys()).toEqual(c.invalidates));
      if (c.success) await waitFor(() => expect(handlers[c.success ?? '']).toHaveBeenCalled());
      expect(handlers['onError']).not.toHaveBeenCalled();
    }
  );

  it.each(MUTATION_CASES.filter((c) => c.forwardsErrors).map((c) => [c.name, c]))(
    '%s forwards the API error and invalidates nothing',
    async (_name, c) => {
      failing = true;
      const { wrapper, invalidatedKeys } = setup();
      const handlers = handlerSpies(c);
      const { result } = renderHook(() => c.useCase(handlers), { wrapper });
      act(() => c.run(result.current));
      await waitFor(() =>
        expect(handlers['onError']).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'CONFLICT', message: 'Boom' })
        )
      );
      expect(invalidatedKeys()).toEqual([]);
      if (c.success) expect(handlers[c.success]).not.toHaveBeenCalled();
    }
  );

  it('predict hands the prediction payload to onPredicted', async () => {
    const { wrapper } = setup();
    const handlers = { onPredicted: vi.fn() };
    const { result } = renderHook(() => useShipmentMutations(handlers), { wrapper });
    act(() => result.current.predictMut.mutate('s1'));
    await waitFor(() => expect(handlers.onPredicted).toHaveBeenCalledWith({ id: 'x' }));
  });

  it('notification read and read-all invalidate the feed', async () => {
    const { wrapper, invalidatedKeys } = setup();
    const { result } = renderHook(() => useNotificationFeed(false), { wrapper });
    act(() => result.current.markReadMut.mutate('n1'));
    await waitFor(() => expect(invalidatedKeys()).toEqual(['["notifications"]']));
    expect(request).toHaveBeenCalledWith('/notifications/n1/read', { method: 'PATCH' });
    act(() => result.current.markAllMut.mutate());
    await waitFor(() =>
      expect(invalidatedKeys()).toEqual(['["notifications"]', '["notifications"]'])
    );
    expect(request).toHaveBeenCalledWith('/notifications/read-all', { method: 'POST' });
  });

  it.each([
    ['warehouses', () => useWarehouseMutations()],
    ['products', () => useProductMutations()],
    ['suppliers', () => useSupplierMutations()],
    ['movements', () => ({ createMut: useRecordMovementMutation() })],
    ['dead letters', () => ({ createMut: useReplayDlqMutation() })],
    ['invites', () => ({ createMut: useCreateInviteMutation() })],
  ])('%s mutations work without any handlers, on success and on error', async (_n, useSubject) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useSubject(), { wrapper });
    await act(() => result.current.createMut.mutateAsync(/** @type {any} */ ({ x: 1 })));
    failing = true;
    await act(async () => {
      await expect(
        result.current.createMut.mutateAsync(/** @type {any} */ ({ x: 2 }))
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });
});
