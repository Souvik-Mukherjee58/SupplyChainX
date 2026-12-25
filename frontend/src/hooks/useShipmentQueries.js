// Purpose: React Query hooks for shipments, tracking sync and delay prediction.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';
import { useIdempotencyKeys } from './idempotencyKeys.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/operations.js').DelayPredictionDto} DelayPredictionDto */
/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */

/**
 * @param {number} page
 * @param {boolean} loadPoOptions
 */
export function useShipmentQueries(page, loadPoOptions) {
  const shipmentsQuery = useQuery({
    queryKey: ['shipments', page],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ShipmentDto[]>>} */
      const req = apiRequest(`/shipments?page=${page}&limit=10`, { signal });
      return req;
    },
  });
  const posQuery = useQuery({
    // F21: under ['procurement'] so a procurement change refreshes it.
    queryKey: ['procurement', 'purchase-orders', 'for-shipment'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<PurchaseOrderDto[]>>} */
      const req = apiRequestAllPages('/procurement/purchase-orders?page=1&limit=50', { signal });
      return req;
    },
    enabled: loadPoOptions,
  });
  return { shipmentsQuery, posQuery };
}

/**
 * @param {{
 *   onCreateSuccess?: () => void,
 *   onPredicted?: (prediction: DelayPredictionDto) => void,
 *   onError?: (err: Error) => void
 * }} handlers
 */
export function useShipmentMutations(handlers) {
  const queryClient = useQueryClient();

  const keys = useIdempotencyKeys('ui-shp');
  const createMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest('/shipments', {
        method: 'POST',
        body,
        headers: keys.headersFor('/shipments', body),
      }),
    onSuccess: (_data, body) => {
      keys.settle('/shipments', body);
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      handlers.onCreateSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const trackMut = useMutation({
    mutationFn: (
      /** @type {{ id: string, action: string, delayHours?: number, version?: number | undefined }} */ args
    ) =>
      apiRequest(`/shipments/${args.id}/track`, {
        method: 'POST',
        body: {
          action: args.action,
          ...(args.delayHours ? { delayHours: args.delayHours } : {}),
          // G17: the row's version, so a double click cannot advance the shipment twice.
          ...(args.version ? { version: args.version } : {}),
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  const predictMut = useMutation({
    mutationFn: (/** @type {string} */ id) => {
      /** @type {Promise<ApiEnvelope<DelayPredictionDto>>} */
      const req = apiRequest(`/shipments/${id}/predict-delay`, {
        method: 'POST',
        body: { weatherRiskScore: 0.45 },
      });
      return req;
    },
    onSuccess: (res) => {
      handlers.onPredicted?.(res.data);
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });

  return { createMut, trackMut, predictMut };
}

/**
 * L2: cancel a shipment; its order may then take another shipment or be cancelled.
 * @param {{ onCancelled?: () => void, onError?: (err: Error) => void }} handlers
 */
export function useCancelShipmentMutation(handlers) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {{ id: string, version: number }} */ args) =>
      apiRequest(`/shipments/${args.id}/cancel`, {
        method: 'POST',
        body: { version: args.version, reason: 'Cancelled from the Shipments page' },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['procurement'] });
      handlers.onCancelled?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
}
