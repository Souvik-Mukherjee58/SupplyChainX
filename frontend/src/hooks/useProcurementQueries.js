// Purpose: React Query hooks for requisitions and purchase orders and their transitions.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';
import { useIdempotencyKeys } from './idempotencyKeys.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/api.js').RequisitionDto} RequisitionDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {{ tab: 'requisitions' | 'purchase-orders', page: number }} params
 */
export function useProcurementQueries({ tab, page }) {
  const reqQuery = useQuery({
    queryKey: ['procurement', 'requisitions', page],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<RequisitionDto[]>>} */
      const req = apiRequest(`/procurement/requisitions?page=${page}&limit=10`, { signal });
      return req;
    },
    enabled: tab === 'requisitions',
  });
  const poQuery = useQuery({
    queryKey: ['procurement', 'purchase-orders', page],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<PurchaseOrderDto[]>>} */
      const req = apiRequest(`/procurement/purchase-orders?page=${page}&limit=10`, { signal });
      return req;
    },
    enabled: tab === 'purchase-orders',
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'proc'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<WarehouseDto[]>>} */
      const req = apiRequestAllPages('/warehouses?page=1&limit=100', { signal });
      return req;
    },
  });
  const suppliersQuery = useQuery({
    queryKey: ['suppliers', 'proc'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<SupplierDto[]>>} */
      const req = apiRequestAllPages('/suppliers?page=1&limit=100', { signal });
      return req;
    },
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'proc'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequestAllPages('/products?page=1&limit=100', { signal });
      return req;
    },
  });

  return { reqQuery, poQuery, warehousesQuery, suppliersQuery, productsQuery };
}

/**
 * The procurement writes that accept an Idempotency-Key: create, convert-to-PO, receive.
 * @param {string} path
 */
const isDeduplicated = (path) =>
  path === '/procurement/requisitions' ||
  path.endsWith('/convert-to-po') ||
  path.endsWith('/receive');

/**
 * @param {{
 *   onCreateSuccess?: () => void,
 *   onReqActionSuccess?: () => void,
 *   onPoActionSuccess?: () => void,
 *   onError?: (err: Error) => void
 * }} handlers
 */
export function useProcurementMutations(handlers) {
  const queryClient = useQueryClient();
  const invalidateAll = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['procurement'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);

  const keys = useIdempotencyKeys('ui-proc');
  /**
   * POST, with an Idempotency-Key on the writes the backend deduplicates (F10).
   * @param {string} path
   * @param {unknown} body
   */
  const post = (path, body) =>
    isDeduplicated(path)
      ? apiRequest(path, { method: 'POST', body, headers: keys.headersFor(path, body) })
      : apiRequest(path, { method: 'POST', body });

  const createReqMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      post('/procurement/requisitions', body),
    onSuccess: (_data, body) => {
      keys.settle('/procurement/requisitions', body);
      invalidateAll();
      handlers.onCreateSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const reqActionMut = useMutation({
    mutationFn: (
      /** @type {{ id: string, action: string, body: Record<string, unknown> }} */ args
    ) => post(`/procurement/requisitions/${args.id}/${args.action}`, args.body),
    onSuccess: async (_data, args) => {
      keys.settle(`/procurement/requisitions/${args.id}/${args.action}`, args.body);
      await invalidateAll();
      handlers.onReqActionSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const poActionMut = useMutation({
    mutationFn: (
      /** @type {{ id: string, action: string, body: Record<string, unknown> }} */ args
    ) => post(`/procurement/purchase-orders/${args.id}/${args.action}`, args.body),
    onSuccess: async (_data, args) => {
      keys.settle(`/procurement/purchase-orders/${args.id}/${args.action}`, args.body);
      await invalidateAll();
      handlers.onPoActionSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  return { createReqMut, reqActionMut, poActionMut };
}
