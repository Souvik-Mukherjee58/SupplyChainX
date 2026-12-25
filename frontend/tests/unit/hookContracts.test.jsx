import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { useDashboardData } from '../../src/hooks/useDashboardQueries.js';
import {
  useInventoryQueries,
  useRecordMovementMutation,
} from '../../src/hooks/useInventoryQueries.js';
import {
  useSupplierMutations,
  useWarehouseMutations,
} from '../../src/hooks/useMasterDataQueries.js';
import {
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

const API = 'http://localhost:4000/api/v1';
let failing = false;

beforeEach(() => {
  failing = false;
  const reply = () => {
    return failing
      ? HttpResponse.json(
          { success: false, error: { code: 'CONFLICT', message: 'Boom' } },
          { status: 409 }
        )
      : HttpResponse.json({ success: true, data: [], error: null, meta: {} });
  };
  server.use(
    http.get(`${API}/*`, reply),
    http.post(`${API}/*`, reply),
    http.delete(`${API}/*`, reply)
  );
});

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const keys = () =>
    client
      .getQueryCache()
      .findAll()
      .map((q) => JSON.stringify(q.queryKey))
      .sort();
  return { client, wrapper, keys };
}

/** Queries must be cached under stable keys: invalidation elsewhere relies on the first segment. */
describe('query keys', () => {
  it('dashboard caches summary, analytics (per filters) and each filter lookup', async () => {
    const { wrapper, keys } = setup();
    const filters = {
      startDate: '',
      endDate: '',
      warehouseId: 'w1',
      supplierId: '',
      productId: '',
    };
    const { result } = renderHook(() => useDashboardData(filters), { wrapper });
    await waitFor(() => expect(result.current.productsQuery.isSuccess).toBe(true));
    expect(keys()).toEqual(
      [
        '["analytics","overview",{"startDate":"","endDate":"","warehouseId":"w1","supplierId":"","productId":""}]',
        '["dashboard","summary"]',
        '["products","filter"]',
        '["suppliers","filter"]',
        '["warehouses","filter"]',
      ].sort()
    );
  });

  it('analytics and filter lookups fail fast without retrying', async () => {
    failing = true;
    const { wrapper } = setup();
    const empty = { startDate: '', endDate: '', warehouseId: '', supplierId: '', productId: '' };
    const { result } = renderHook(() => useDashboardData(empty), { wrapper });
    const fastFailing = ['analyticsQuery', 'warehousesQuery', 'suppliersQuery', 'productsQuery'];
    await waitFor(() => expect(fastFailing.every((k) => result.current[k].isError)).toBe(true), {
      timeout: 800,
    });
    for (const k of fastFailing) expect(result.current[k].failureCount).toBe(1);
  });

  it('inventory caches balances, movements and lookups under their own keys', async () => {
    const { wrapper, keys } = setup();
    const b = renderHook(
      () => useInventoryQueries({ tab: 'balances', page: 1, lowStockOnly: true, canMove: true }),
      { wrapper }
    );
    await waitFor(() => expect(b.result.current.warehousesQuery.isSuccess).toBe(true));
    const m = renderHook(
      () => useInventoryQueries({ tab: 'movements', page: 2, lowStockOnly: false, canMove: false }),
      { wrapper }
    );
    await waitFor(() => expect(m.result.current.movementsQuery.isSuccess).toBe(true));
    expect(keys()).toEqual(
      expect.arrayContaining([
        '["inventory","balances",1,true]',
        '["inventory","movements",2]',
        '["products","all"]',
        '["warehouses","all"]',
      ])
    );
  });

  it('operations hooks key anomalies, DLQ, forecast lookups and team data', async () => {
    const { wrapper, keys } = setup();
    const a = renderHook(() => useAnomaliesList(1, ''), { wrapper });
    const d = renderHook(() => useDlqRecords(2, 'PENDING'), { wrapper });
    const f = renderHook(() => useForecastLookups(), { wrapper });
    const t = renderHook(
      () => useTeamQueries({ canReadUsers: true, canReadAudit: true, auditPage: 3 }),
      { wrapper }
    );
    await waitFor(() =>
      expect(
        a.result.current.isSuccess &&
          d.result.current.isSuccess &&
          f.result.current.warehousesQuery.isSuccess &&
          t.result.current.auditQuery.isSuccess &&
          t.result.current.usersQuery.isSuccess
      ).toBe(true)
    );
    expect(keys()).toEqual(
      [
        '["anomalies",1,""]',
        '["audit",3]',
        '["dlq",2,"PENDING"]',
        '["products","forecast"]',
        '["rbac","users"]',
        '["warehouses","forecast"]',
      ].sort()
    );
  });

  it('procurement and shipments key their lists and lookups', async () => {
    const { wrapper, keys } = setup();
    const p = renderHook(() => useProcurementQueries({ tab: 'requisitions', page: 4 }), {
      wrapper,
    });
    const s = renderHook(() => useShipmentQueries(5, true), { wrapper });
    await waitFor(() =>
      expect(p.result.current.productsQuery.isSuccess && s.result.current.posQuery.isSuccess).toBe(
        true
      )
    );
    expect(keys()).toEqual(
      expect.arrayContaining([
        '["procurement","requisitions",4]',
        '["warehouses","proc"]',
        '["suppliers","proc"]',
        '["products","proc"]',
        '["shipments",5]',
        '["procurement","purchase-orders","for-shipment"]',
      ])
    );
  });
});

/** Callers pass only the callbacks they need; a missing one must never turn into a TypeError. */
describe('mutations without optional callbacks', () => {
  /** @param {() => Promise<unknown>} run */
  async function settles(run) {
    await expect(run()).resolves.toBeDefined();
    failing = true;
    const err = await run().catch((e) => e);
    expect(err).toMatchObject({ name: 'ApiError', code: 'CONFLICT' });
  }

  it('inventory, master data and operations', async () => {
    const { wrapper } = setup();
    const mov = renderHook(() => useRecordMovementMutation(), { wrapper });
    await act(() => settles(() => mov.result.current.mutateAsync({})));
    failing = false;
    const wh = renderHook(() => useWarehouseMutations(), { wrapper });
    await act(() => settles(() => wh.result.current.createMut.mutateAsync({})));
    failing = false;
    const sup = renderHook(() => useSupplierMutations(), { wrapper });
    await act(() => settles(() => sup.result.current.createMut.mutateAsync({})));
    failing = false;
    const dlq = renderHook(() => useReplayDlqMutation(), { wrapper });
    await act(() => settles(() => dlq.result.current.mutateAsync('d1')));
    failing = false;
    const inv = renderHook(() => useCreateInviteMutation(), { wrapper });
    await act(() => settles(() => inv.result.current.mutateAsync({})));
  });

  it('procurement and shipments', async () => {
    const { wrapper } = setup();
    const proc = renderHook(() => useProcurementMutations({}), { wrapper });
    await act(() => settles(() => proc.result.current.createReqMut.mutateAsync({})));
    failing = false;
    await act(() =>
      settles(() =>
        proc.result.current.reqActionMut.mutateAsync({ id: 'r', action: 'submit', body: {} })
      )
    );
    failing = false;
    await act(() =>
      settles(() =>
        proc.result.current.poActionMut.mutateAsync({ id: 'p', action: 'close', body: {} })
      )
    );
    failing = false;
    const shp = renderHook(() => useShipmentMutations({}), { wrapper });
    await act(() => settles(() => shp.result.current.createMut.mutateAsync({})));
    failing = false;
    await act(() =>
      settles(() => shp.result.current.trackMut.mutateAsync({ id: 's', action: 'advance' }))
    );
    failing = false;
    // L2 (overnight 5)
    const cancel = renderHook(() => useCancelShipmentMutation({}), { wrapper });
    await act(() => settles(() => cancel.result.current.mutateAsync({ id: 's', version: 1 })));
    failing = false;
    await act(() => settles(() => shp.result.current.predictMut.mutateAsync('s')));
  });
});
