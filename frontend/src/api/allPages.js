// Purpose: Load every page of a list for a form dropdown (audit-1 F11): the first page as asked, then the pages its meta says exist, up to a cap, so options past the first page can be picked.
// @ts-check
import { apiRequest } from './client.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */

/** At most this many pages (5,000 options at the API's 100 per page) for one dropdown. */
export const MAX_DROPDOWN_PAGES = 50;

/**
 * @template T
 * @param {string} path a list URL with page=1 and a limit
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<ApiEnvelope<T[]>>}
 */
export async function apiRequestAllPages(path, options = {}) {
  /** @type {ApiEnvelope<T[]>} */
  const first = await apiRequest(path, options);
  const pages = Math.min(Number(first.meta?.totalPages) || 1, MAX_DROPDOWN_PAGES);
  if (pages <= 1) return first;
  const [base, query = ''] = path.split('?');
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) => {
      const params = new URLSearchParams(query);
      params.set('page', String(i + 2));
      /** @type {Promise<ApiEnvelope<T[]>>} */
      const page = apiRequest(`${base}?${params}`, options);
      return page;
    })
  );
  return { ...first, data: [...(first.data ?? []), ...rest.flatMap((page) => page.data ?? [])] };
}
