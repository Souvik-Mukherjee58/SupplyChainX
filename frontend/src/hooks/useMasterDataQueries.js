// Purpose: React Query hooks for warehouses, products and suppliers lists and mutations.
// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, apiUploadFile } from '../api/client.js';
import { apiRequestAllPages } from '../api/allPages.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {number} page
 * @param {string} search
 */
export function useWarehousesList(page, search) {
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
  return useQuery({
    queryKey: ['warehouses', page, search],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<WarehouseDto[]>>} */
      const req = apiRequest(`/warehouses?page=${page}&limit=10${searchParam}`, { signal });
      return req;
    },
  });
}

/**
 * @param {{ onSuccess?: () => void, onError?: (err: Error) => void }} [handlers]
 */
export function useWarehouseMutations(handlers = {}) {
  const queryClient = useQueryClient();
  const createMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest('/warehouses', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouses'] });
      handlers.onSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
  const deleteMut = useMutation({
    mutationFn: (/** @type {string} */ id) => apiRequest(`/warehouses/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['warehouses'] }),
  });
  return { createMut, deleteMut };
}

/**
 * @param {number} page
 * @param {string} search
 */
export function useProductsList(page, search) {
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
  return useQuery({
    queryKey: ['products', page, search],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<ProductDto[]>>} */
      const req = apiRequest(`/products?page=${page}&limit=10${searchParam}`, { signal });
      return req;
    },
  });
}

/** @param {boolean} enabled */
export function useSupplierDropdown(enabled) {
  return useQuery({
    queryKey: ['suppliers', 'dropdown'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<SupplierDto[]>>} */
      const req = apiRequestAllPages('/suppliers?page=1&limit=100', { signal });
      return req;
    },
    enabled,
  });
}

/**
 * @param {{ onSuccess?: () => void, onError?: (err: Error) => void }} [handlers]
 */
export function useProductMutations(handlers = {}) {
  const queryClient = useQueryClient();
  const createMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest('/products', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      handlers.onSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
  const deleteMut = useMutation({
    mutationFn: (/** @type {string} */ id) => apiRequest(`/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });
  return { createMut, deleteMut };
}

/**
 * @param {number} page
 * @param {string} search
 */
export function useSuppliersList(page, search) {
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
  return useQuery({
    queryKey: ['suppliers', page, search],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<SupplierDto[]>>} */
      const req = apiRequest(`/suppliers?page=${page}&limit=10${searchParam}`, { signal });
      return req;
    },
  });
}

/**
 * @param {{ onSuccess?: () => void, onError?: (err: Error) => void }} [handlers]
 */
export function useSupplierMutations(handlers = {}) {
  const queryClient = useQueryClient();
  const createMut = useMutation({
    mutationFn: (/** @type {Record<string, unknown>} */ body) =>
      apiRequest('/suppliers', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      handlers.onSuccess?.();
    },
    onError: (/** @type {Error} */ err) => handlers.onError?.(err),
  });
  const deleteMut = useMutation({
    mutationFn: (/** @type {string} */ id) => apiRequest(`/suppliers/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
  });
  const uploadMut = useMutation({
    mutationFn: (/** @type {{ supplierId: string, file: File }} */ { supplierId, file }) =>
      apiUploadFile(`/suppliers/${supplierId}/documents`, { file, docType: 'compliance' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
  });
  return { createMut, deleteMut, uploadMut };
}
