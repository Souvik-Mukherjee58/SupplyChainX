// Purpose: React Query hooks for requisitions and purchase orders and their transitions.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';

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
      const req = apiRequest('/warehouses?page=1&limit=100', { signal });
      return req;
    },
  });
  const suppliersQuery = useQuery({
    queryKey: ['suppliers', 'proc'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<SupplierDto[]>>} */
      const req = apiRequest('/suppliers?page=1&limit=100', { signal });
      return req;
    },
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'proc'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequest('/products?page=1&limit=100', { signal });
      return req;
    },
  });

  return { reqQuery, poQuery, warehousesQuery, suppliersQuery, productsQuery };
}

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

  const createReqMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest('/procurement/requisitions', { method: 'POST', body }),
    onSuccess: () => {
      invalidateAll();
      handlers.onCreateSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const reqActionMut = useMutation({
    mutationFn: (
      /** @type {{ id: string, action: string, body: Record<string, unknown> }} */ args
    ) =>
      apiRequest(`/procurement/requisitions/${args.id}/${args.action}`, {
        method: 'POST',
        body: args.body,
      }),
    onSuccess: async () => {
      await invalidateAll();
      handlers.onReqActionSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const poActionMut = useMutation({
    mutationFn: (
      /** @type {{ id: string, action: string, body: Record<string, unknown> }} */ args
    ) =>
      apiRequest(`/procurement/purchase-orders/${args.id}/${args.action}`, {
        method: 'POST',
        body: args.body,
      }),
    onSuccess: async () => {
      await invalidateAll();
      handlers.onPoActionSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  return { createReqMut, reqActionMut, poActionMut };
}
