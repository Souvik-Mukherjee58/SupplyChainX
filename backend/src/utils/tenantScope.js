// Purpose: Builds org-scoped Mongo filters so no query can forget the tenant boundary.
// @ts-check
import { ValidationError } from './errors.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */

/**
 * Validate that tenant orgId originates from a verified actor/JWT and is non-empty.
 * @param {IdLike | null | undefined} orgId
 * @returns {IdLike}
 */
export function assertScopedOrgId(orgId) {
  if (orgId === null || orgId === undefined || String(orgId).trim() === '') {
    throw new ValidationError('Missing tenant orgId scope');
  }
  return orgId;
}

/**
 * Construct a Mongo query filter strictly scoped by verified tenant orgId.
 * Callers must pass orgId extracted from JWT/ServiceActor; any orgId inside extra is overridden.
 * @param {IdLike} orgId
 * @param {Record<string, unknown>} [extra]
 * @returns {Record<string, unknown>}
 */
export function scopedOrgFilter(orgId, extra = {}) {
  const validOrgId = assertScopedOrgId(orgId);
  return { ...extra, orgId: validOrgId };
}

/**
 * Construct a document-by-id filter strictly scoped by verified tenant orgId.
 * @param {IdLike} id
 * @param {IdLike} orgId
 * @param {Record<string, unknown>} [extra]
 * @returns {Record<string, unknown>}
 */
export function scopedByIdFilter(id, orgId, extra = {}) {
  const validOrgId = assertScopedOrgId(orgId);
  return { ...extra, _id: id, orgId: validOrgId };
}
