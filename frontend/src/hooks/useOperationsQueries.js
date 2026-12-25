// Purpose: React Query hooks for anomalies, dead letters and forecasts.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/operations.js').AnomalyAlertDto} AnomalyAlertDto */
/** @typedef {import('../types/operations.js').AuditLogDto} AuditLogDto */
/** @typedef {import('../types/operations.js').DlqRecordDto} DlqRecordDto */
/** @typedef {import('../types/operations.js').ForecastResponseDto} ForecastResponseDto */
/** @typedef {import('../types/api.js').InviteResponseDto} InviteResponseDto */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').UserDto} UserDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {number} page
 * @param {string} statusFilter
 */
export function useAnomaliesList(page, statusFilter) {
  const qs = statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : '';
  return useQuery({
    queryKey: ['anomalies', page, statusFilter],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<AnomalyAlertDto[]>>} */
      const req = apiRequest(`/anomalies?page=${page}&limit=10${qs}`, { signal });
      return req;
    },
  });
}

export function useAcknowledgeAnomaly() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {string} */ id) =>
      apiRequest(`/anomalies/${id}/acknowledge`, {
        method: 'POST',
        body: { notes: 'Reviewed by manager' },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    // R3: a refusal (say, someone else resolved it first) means the row shown is stale.
    onError: () => queryClient.invalidateQueries({ queryKey: ['anomalies'] }),
  });
}

/** L3 (overnight 5): resolve an OPEN or ACKNOWLEDGED alert; the audit records who (R3: no note). */
export function useResolveAnomaly() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {string} */ id) =>
      apiRequest(`/anomalies/${id}/resolve`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    // R3: a refusal (say, someone else resolved it first) means the row shown is stale.
    onError: () => queryClient.invalidateQueries({ queryKey: ['anomalies'] }),
  });
}

/**
 * @param {number} page
 * @param {string} statusFilter
 */
export function useDlqRecords(page, statusFilter) {
  const statusQuery = statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : '';
  return useQuery({
    queryKey: ['dlq', page, statusFilter],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<DlqRecordDto[]>>} */
      const req = apiRequest(`/dlq?page=${page}&limit=10${statusQuery}`, { signal });
      return req;
    },
  });
}

/**
 * @param {{ onSuccess?: (id: string) => void, onError?: (err: Error) => void }} [handlers]
 */
export function useReplayDlqMutation(handlers = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {string} */ id) => apiRequest(`/dlq/${id}/replay`, { method: 'POST' }),
    onSuccess: (_res, id) => {
      handlers.onSuccess?.(id);
      queryClient.invalidateQueries({ queryKey: ['dlq'] });
      // F21: the requisition lists live under ['procurement'] (an auto-reorder draft may be new).
      queryClient.invalidateQueries({ queryKey: ['procurement'] });
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
}

export function useForecastLookups() {
  const productsQuery = useQuery({
    queryKey: ['products', 'forecast'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequestAllPages('/products?page=1&limit=100', { signal });
      return req;
    },
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'forecast'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<WarehouseDto[]>>} */
      const req = apiRequestAllPages('/warehouses?page=1&limit=100', { signal });
      return req;
    },
  });
  return { productsQuery, warehousesQuery };
}

export function useDemandForecastMutation() {
  return useMutation({
    mutationFn: (
      /** @type {{ productId: string, horizonDays: number, warehouseId?: string }} */ body
    ) => {
      /** @type {Promise<ApiEnvelope<ForecastResponseDto>>} */
      const req = apiRequest('/forecast/demand', { method: 'POST', body });
      return req;
    },
  });
}

/**
 * @param {{ canReadUsers: boolean, canReadAudit: boolean, auditPage: number }} params
 */
export function useTeamQueries({ canReadUsers, canReadAudit, auditPage }) {
  const usersQuery = useQuery({
    queryKey: ['rbac', 'users'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<UserDto[]>>} */
      const req = apiRequest('/rbac/users?page=1&limit=50', { signal });
      return req;
    },
    enabled: canReadUsers,
  });
  const auditQuery = useQuery({
    queryKey: ['audit', auditPage],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<AuditLogDto[]>>} */
      const req = apiRequest(`/audit?page=${auditPage}&limit=10`, { signal });
      return req;
    },
    enabled: canReadAudit,
  });
  return { usersQuery, auditQuery };
}

/**
 * @param {{
 *   onSuccess?: (res: ApiEnvelope<InviteResponseDto>) => void,
 *   onError?: (err: Error) => void
 * }} [handlers]
 */
export function useCreateInviteMutation(handlers = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {{ email: string, role: string }} */ body) => {
      /** @type {Promise<ApiEnvelope<InviteResponseDto>>} */
      const req = apiRequest('/rbac/invites', { method: 'POST', body });
      return req;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['audit'] });
      handlers.onSuccess?.(res);
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
}
