// J5 / audit-1 F21: every invalidation reaches the queries it means. A notification or a DLQ replay
// (which can create an auto-reorder draft) refreshes the Procurement lists; creating a product,
// supplier or warehouse refreshes the dashboard filter dropdowns; a procurement change refreshes
// the shipment form's purchase-order list. Checked on the live queries the hooks create.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../src/api/client.js';
import { useDashboardData } from '../../src/hooks/useDashboardQueries.js';
import {
  useProductMutations,
  useSupplierMutations,
  useWarehouseMutations,
} from '../../src/hooks/useMasterDataQueries.js';
import { useNotificationFeed } from '../../src/hooks/useNotificationFeed.js';
import { useReplayDlqMutation } from '../../src/hooks/useOperationsQueries.js';
import {
  useProcurementMutations,
  useProcurementQueries,
} from '../../src/hooks/useProcurementQueries.js';
import { useShipmentQueries } from '../../src/hooks/useShipmentQueries.js';
import { server } from '../setup.js';

const handlers = new Map();
vi.mock('socket.io-client', () => ({
  io: () => ({
    auth: {},
    on: (/** @type {string} */ e, /** @type {Function} */ fn) => handlers.set(e, fn),
    connect: () => undefined,
    disconnect: () => undefined,
  }),
}));

const API = 'http://localhost:4000/api/v1';
const ok = (/** @type {unknown} */ data) =>
  HttpResponse.json({ success: true, data, error: null, meta: { totalPages: 1 } });

/** @type {QueryClient} */
let client;
function wrapper({ children }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  handlers.clear();
  setAccessToken('tok');
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  filters = [];
  const invalidate = client.invalidateQueries.bind(client);
  vi.spyOn(client, 'invalidateQueries').mockImplementation((f, o) => {
    filters.push(f);
    return invalidate(f, o);
  });
  server.use(
    http.get(`${API}/*`, () => ok([])),
    http.post(`${API}/*`, () => ok({})),
    http.delete(`${API}/*`, () => ok({}))
  );
});

/** @type {any[]} */
let filters = [];
/** Keys of the cached queries that an invalidateQueries call matched. */
const invalidated = () => [
  ...new Set(
    filters.flatMap((f) =>
      client
        .getQueryCache()
        .findAll(f)
        .map((q) => JSON.stringify(q.queryKey))
    )
  ),
];

/** Wait until the cached query whose key contains `part` has loaded. */
async function loaded(/** @type {string} */ part) {
  await waitFor(() =>
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((q) => JSON.stringify(q.queryKey).includes(part) && q.state.data)
    ).toBe(true)
  );
}

async function loadProcurementAndShipmentLists() {
  renderHook(() => useProcurementQueries({ tab: 'requisitions', page: 1 }), { wrapper });
  renderHook(() => useShipmentQueries(1, true), { wrapper });
  await loaded('"requisitions",1');
  await loaded('shipment"');
}

describe('invalidations reach the queries they mean (F21)', () => {
  it('a live notification refreshes the requisition list', async () => {
    renderHook(() => useNotificationFeed(true), { wrapper });
    await loadProcurementAndShipmentLists();
    act(() => handlers.get('notification:created')());
    expect(invalidated()).toContain('["procurement","requisitions",1]');
  });

  it('a DLQ replay refreshes the requisition list', async () => {
    await loadProcurementAndShipmentLists();
    const { result } = renderHook(() => useReplayDlqMutation(), { wrapper });
    await act(() => result.current.mutateAsync('d1'));
    expect(invalidated()).toContain('["procurement","requisitions",1]');
  });

  it('a procurement change refreshes the shipment form purchase orders', async () => {
    await loadProcurementAndShipmentLists();
    const { result } = renderHook(() => useProcurementMutations({}), { wrapper });
    await act(() =>
      result.current.poActionMut.mutateAsync({ id: 'p1', action: 'close', body: {} })
    );
    expect(invalidated().some((key) => key.includes('shipment'))).toBe(true);
  });

  it('creating a product, supplier or warehouse refreshes the dashboard filters', async () => {
    renderHook(
      () =>
        useDashboardData({
          startDate: '',
          endDate: '',
          warehouseId: '',
          supplierId: '',
          productId: '',
        }),
      { wrapper }
    );
    await waitFor(() => expect(client.getQueryCache().getAll().length).toBeGreaterThan(3));
    await waitFor(() =>
      expect(
        client
          .getQueryCache()
          .getAll()
          .every((q) => q.state.data)
      ).toBe(true)
    );
    const filterKeys = () =>
      client
        .getQueryCache()
        .getAll()
        .filter((q) => JSON.stringify(q.queryKey).includes('filter'));
    expect(filterKeys()).toHaveLength(3);
    const products = renderHook(() => useProductMutations(), { wrapper });
    const suppliers = renderHook(() => useSupplierMutations(), { wrapper });
    const warehouses = renderHook(() => useWarehouseMutations(), { wrapper });
    await act(() => products.result.current.createMut.mutateAsync({}));
    await act(() => suppliers.result.current.createMut.mutateAsync({}));
    await act(() => warehouses.result.current.createMut.mutateAsync({}));
    const hit = invalidated();
    expect(filterKeys().every((q) => hit.includes(JSON.stringify(q.queryKey)))).toBe(true);
  });
});
