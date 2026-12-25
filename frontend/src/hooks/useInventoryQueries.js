// Purpose: React Query hooks for balances, movements and recording a movement with cache invalidation.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';
import { useIdempotencyKeys } from './idempotencyKeys.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').InventoryBalanceDto} InventoryBalanceDto */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').StockMovementDto} StockMovementDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {{
 *   tab: 'balances' | 'movements',
 *   page: number,
 *   lowStockOnly: boolean,
 *   canMove: boolean
 * }} params
 */
export function useInventoryQueries({ tab, page, lowStockOnly, canMove }) {
  const balancesQuery = useQuery({
    queryKey: ['inventory', 'balances', page, lowStockOnly],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<InventoryBalanceDto[]>>} */
      const req = apiRequest(
        `/inventory/balances?page=${page}&limit=10&lowStockOnly=${lowStockOnly}`,
        {
          signal,
        }
      );
      return req;
    },
    enabled: tab === 'balances',
  });
  const movementsQuery = useQuery({
    queryKey: ['inventory', 'movements', page],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<StockMovementDto[]>>} */
      const req = apiRequest(`/inventory/movements?page=${page}&limit=10`, { signal });
      return req;
    },
    enabled: tab === 'movements',
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'all'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequestAllPages('/products?page=1&limit=100', { signal });
      return req;
    },
    enabled: canMove,
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'all'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<WarehouseDto[]>>} */
      const req = apiRequestAllPages('/warehouses?page=1&limit=100', { signal });
      return req;
    },
    enabled: canMove,
  });

  return { balancesQuery, movementsQuery, productsQuery, warehousesQuery };
}

/**
 * @param {{ onSuccess?: () => void, onError?: (err: Error) => void }} [handlers]
 */
export function useRecordMovementMutation(handlers = {}) {
  const queryClient = useQueryClient();
  const keys = useIdempotencyKeys('ui-mov');
  const path = '/inventory/movements';
  return useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest(path, { method: 'POST', body, headers: keys.headersFor(path, body) }),
    onSuccess: (_data, body) => {
      keys.settle(path, body);
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      handlers.onSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
}
