// J5 / audit-1 F11: form dropdowns list every option, not only the first page. An org with 150
// products can pick the 150th when recording a movement or raising a requisition, and a shipment
// can be created for a purchase order older than the 50 most recent.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAccessToken } from '../../src/api/client.js';
import { apiRequestAllPages } from '../../src/api/allPages.js';
import { useInventoryQueries } from '../../src/hooks/useInventoryQueries.js';
import { useSupplierDropdown } from '../../src/hooks/useMasterDataQueries.js';
import { useForecastLookups } from '../../src/hooks/useOperationsQueries.js';
import { useProcurementQueries } from '../../src/hooks/useProcurementQueries.js';
import { useShipmentQueries } from '../../src/hooks/useShipmentQueries.js';
import { server } from '../setup.js';

const API = 'http://localhost:4000/api/v1';
/** @type {string[]} */
let requested = [];

/** A paged list of `total` items, served like the backend serves it. */
function pagedList(/** @type {string} */ resource, /** @type {number} */ total) {
  return http.get(`${API}/${resource}`, ({ request }) => {
    const url = new URL(request.url);
    requested.push(`${url.pathname.replace('/api/v1', '')}${url.search}`);
    const page = Number(url.searchParams.get('page'));
    const limit = Number(url.searchParams.get('limit'));
    const ids = Array.from({ length: total }, (_, i) => ({ _id: `${resource}-${i + 1}` }));
    return HttpResponse.json({
      success: true,
      data: ids.slice((page - 1) * limit, page * limit),
      error: null,
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  });
}

function wrapper({ children }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  requested = [];
  setAccessToken('tok');
});

describe('dropdowns load every page (F11)', () => {
  it('the movement form lists all 150 products and 120 warehouses', async () => {
    server.use(pagedList('products', 150), pagedList('warehouses', 120));
    const { result } = renderHook(
      () => useInventoryQueries({ tab: 'balances', page: 1, lowStockOnly: false, canMove: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.productsQuery.data?.data).toHaveLength(150));
    await waitFor(() => expect(result.current.warehousesQuery.data?.data).toHaveLength(120));
    expect(result.current.productsQuery.data?.data.at(-1)._id).toBe('products-150');
  });

  it('the requisition form lists every warehouse, supplier and product', async () => {
    server.use(pagedList('products', 101), pagedList('warehouses', 3), pagedList('suppliers', 205));
    const { result } = renderHook(() => useProcurementQueries({ tab: 'requisitions', page: 1 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.productsQuery.data?.data).toHaveLength(101));
    await waitFor(() => expect(result.current.suppliersQuery.data?.data).toHaveLength(205));
    expect(result.current.warehousesQuery.data?.data).toHaveLength(3);
  });

  it('the shipment form lists purchase orders older than the 50 most recent', async () => {
    server.use(pagedList('procurement/purchase-orders', 75));
    const { result } = renderHook(() => useShipmentQueries(1, true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.posQuery.data?.data).toHaveLength(75));
  });

  it('the forecast and supplier pickers list every option', async () => {
    server.use(pagedList('products', 130), pagedList('warehouses', 2), pagedList('suppliers', 140));
    const lookups = renderHook(() => useForecastLookups(), { wrapper });
    const suppliers = renderHook(() => useSupplierDropdown(true), { wrapper });
    await waitFor(() => expect(lookups.result.current.productsQuery.data?.data).toHaveLength(130));
    await waitFor(() => expect(suppliers.result.current.data?.data).toHaveLength(140));
  });
});

describe('apiRequestAllPages', () => {
  it('asks for the first page as given, then only the pages that exist', async () => {
    server.use(pagedList('products', 250));
    const all = await apiRequestAllPages('/products?page=1&limit=100');
    expect(all.data).toHaveLength(250);
    expect(requested).toEqual([
      '/products?page=1&limit=100',
      '/products?page=2&limit=100',
      '/products?page=3&limit=100',
    ]);
    expect(all.meta).toMatchObject({ total: 250 });
  });

  it('a single page is returned as it came', async () => {
    server.use(pagedList('products', 7));
    const all = await apiRequestAllPages('/products?page=1&limit=100');
    expect(all.data).toHaveLength(7);
    expect(requested).toEqual(['/products?page=1&limit=100']);
  });

  it('stops at 50 pages', async () => {
    server.use(pagedList('products', 100 * 60));
    const all = await apiRequestAllPages('/products?page=1&limit=100');
    expect(all.data).toHaveLength(5000);
    expect(requested).toHaveLength(50);
  });

  it('a response without meta, or pages without data, still give a list', async () => {
    server.use(
      http.get(`${API}/plain`, () =>
        HttpResponse.json({ success: true, data: [{ _id: 'a' }], error: null })
      ),
      http.get(`${API}/sparse`, ({ request }) => {
        const url = new URL(request.url);
        requested.push(`${url.pathname.replace('/api/v1', '')}${url.search}`);
        const page = url.searchParams.get('page');
        if (page === '2') return HttpResponse.json({ success: true, error: null, meta: {} });
        return HttpResponse.json({
          success: true,
          ...(page ? {} : { data: undefined }),
          error: null,
          meta: { totalPages: 3 },
        });
      })
    );
    expect((await apiRequestAllPages('/plain')).data).toEqual([{ _id: 'a' }]);
    const sparse = await apiRequestAllPages('/sparse');
    expect(sparse.data).toEqual([]);
    expect(requested).toEqual(['/sparse', '/sparse?page=2', '/sparse?page=3']);
  });
});
