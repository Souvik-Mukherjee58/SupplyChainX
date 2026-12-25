// Purpose: React Query hooks for dashboard and analytics data, including CSV export.
// @ts-check
import { useQuery } from '@tanstack/react-query';
import { apiFetchRaw, apiRequest } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/operations.js').AnalyticsOverviewDto} AnalyticsOverviewDto */
/** @typedef {import('../types/operations.js').DashboardSummaryDto} DashboardSummaryDto */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @typedef {object} AnalyticsFilterState
 * @property {string} startDate
 * @property {string} endDate
 * @property {string} warehouseId
 * @property {string} supplierId
 * @property {string} productId
 */

/** @param {AnalyticsFilterState} filters */
function buildAnalyticsQuery(filters) {
  const params = new URLSearchParams();
  /** @type {Array<keyof AnalyticsFilterState>} */
  const keys = ['startDate', 'endDate', 'warehouseId', 'supplierId', 'productId'];
  for (const key of keys) {
    if (filters[key]) params.set(key, filters[key]);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/** @param {AnalyticsFilterState} filters */
export function useDashboardData(filters) {
  const analyticsQueryString = buildAnalyticsQuery(filters);
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<DashboardSummaryDto>>} */
      const req = apiRequest('/dashboard/summary', { signal });
      return req;
    },
  });
  const analyticsQuery = useQuery({
    queryKey: ['analytics', 'overview', filters],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<AnalyticsOverviewDto>>} */
      const req = apiRequest(`/analytics/overview${analyticsQueryString}`, { signal });
      return req;
    },
    retry: false,
  });
  const warehousesQuery = useQuery({
    // F21: under ['warehouses'] so creating or deleting one refreshes it.
    queryKey: ['warehouses', 'filter'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<WarehouseDto[]>>} */
      const req = apiRequestAllPages('/warehouses?page=1&limit=50', { signal });
      return req;
    },
    retry: false,
  });
  const suppliersQuery = useQuery({
    // F21: under ['suppliers'] so creating or deleting one refreshes it.
    queryKey: ['suppliers', 'filter'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<SupplierDto[]>>} */
      const req = apiRequestAllPages('/suppliers?page=1&limit=50', { signal });
      return req;
    },
    retry: false,
  });
  const productsQuery = useQuery({
    // F21: under ['products'] so creating or deleting one refreshes it.
    queryKey: ['products', 'filter'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequestAllPages('/products?page=1&limit=50', { signal });
      return req;
    },
    retry: false,
  });

  return {
    analyticsQueryString,
    summaryQuery,
    analyticsQuery,
    warehousesQuery,
    suppliersQuery,
    productsQuery,
  };
}

/** @param {string} analyticsQueryString */
export async function fetchAnalyticsExportBlob(analyticsQueryString) {
  const res = await apiFetchRaw(`/analytics/export${analyticsQueryString}`);
  return res.blob();
}
