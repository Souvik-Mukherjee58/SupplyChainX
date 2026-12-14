// Purpose: Offset and cursor pagination schemas and helpers so every list endpoint pages the same way.
// @ts-check
import { z } from 'zod';
import { AppError } from './envelope.js';

/** @typedef {import('../types/common.js').CursorPageMeta} CursorPageMeta */
/** @typedef {import('../types/common.js').PaginationMeta} PaginationMeta */

export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid ObjectId');

export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().optional(),
  })
  .strict();

export const cursorPaginationQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).max(256).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

/**
 * @param {{ page: number, limit: number, total: number }} input
 * @returns {PaginationMeta}
 */
export function buildPaginationMeta({ page, limit, total }) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

/**
 * Encode an opaque cursor payload to URL-safe base64.
 * @param {string} id
 * @param {string | number} sortKey
 * @returns {string}
 */
export function encodeCursor(id, sortKey) {
  return Buffer.from(JSON.stringify({ id, sortKey }), 'utf8').toString('base64url');
}

/**
 * Decode an opaque base64url cursor payload.
 * @param {string} token
 * @returns {{ id: string, sortKey: string | number }}
 */
export function decodeCursor(token) {
  try {
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.id !== 'string' ||
      parsed.id.length === 0 ||
      (typeof parsed.sortKey !== 'string' && typeof parsed.sortKey !== 'number')
    ) {
      throw new AppError(400, 'INVALID_CURSOR', 'Malformed pagination cursor');
    }
    return { id: parsed.id, sortKey: parsed.sortKey };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'INVALID_CURSOR', 'Malformed pagination cursor');
  }
}

/**
 * Slice a fetched `(limit + 1)` window into items plus cursor page metadata.
 * @template {{ id: string, sortKey: string | number }} T
 * @param {T[]} rowsPlusOne
 * @param {number} limit
 * @returns {{ items: T[], meta: CursorPageMeta }}
 */
export function buildCursorPage(rowsPlusOne, limit) {
  const safeLimit = Math.max(1, Math.trunc(limit));
  const hasMore = rowsPlusOne.length > safeLimit;
  const items = hasMore ? rowsPlusOne.slice(0, safeLimit) : [...rowsPlusOne];
  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.id, last.sortKey) : null;
  return {
    items,
    meta: {
      limit: safeLimit,
      hasMore,
      nextCursor,
    },
  };
}
