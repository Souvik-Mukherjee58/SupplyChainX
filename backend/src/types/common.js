// @ts-check

/** @typedef {import('express').Request} ExpressRequest */
/** @typedef {import('express').Response} ExpressResponse */
/** @typedef {import('express').NextFunction} ExpressNextFunction */
/** @typedef {import('express').Router} ExpressRouter */
/** @typedef {import('pino').Logger} LoggerLike */
/** @typedef {import('mongoose').ClientSession} MongoSession */
/** @typedef {string | import('mongoose').Types.ObjectId} IdLike */

/**
 * @typedef {'owner' | 'supply_chain_manager' | 'procurement_manager' | 'inventory_manager' | 'warehouse_manager' | 'analyst'} UserRole
 */

/**
 * @typedef {object} AuthUser
 * @property {string} userId
 * @property {string} orgId
 * @property {UserRole} role
 * @property {string} email
 * @property {string} [name]
 */

/**
 * @typedef {object} ServiceActor
 * @property {IdLike} orgId
 * @property {IdLike} actorUserId
 * @property {UserRole | 'system_worker'} actorRole
 * @property {string | null | undefined} [requestId]
 */

/**
 * @typedef {object} ApiErrorDetail
 * @property {string} code
 * @property {string} message
 * @property {unknown} details
 */

/**
 * @typedef {object} PaginationMeta
 * @property {number} page
 * @property {number} limit
 * @property {number} total
 * @property {number} totalPages
 */

/**
 * @typedef {object} CursorPageMeta
 * @property {number} limit
 * @property {boolean} hasMore
 * @property {string | null} nextCursor
 */

/**
 * @typedef {object} ApiResponseMeta
 * @property {string | null} requestId
 * @property {number} [page]
 * @property {number} [limit]
 * @property {number} [total]
 * @property {number} [totalPages]
 */

/**
 * @template T
 * @typedef {object} ApiResponse
 * @property {boolean} success
 * @property {T} data
 * @property {ApiErrorDetail | null} error
 * @property {ApiResponseMeta} meta
 */

/** @typedef {import('zod').infer<typeof import('../config/env.js').envSchema>} AppConfig */

/** @typedef {(url: string | URL | Request, init?: RequestInit) => Promise<Response>} FetchFn */

/**
 * @typedef {object} RouterDeps
 * @property {FetchFn | undefined} [fetchImpl]
 */

/**
 * @typedef {object} RedisClientLike
 * @property {string} [status]
 * @property {() => Promise<string>} ping
 * @property {() => Promise<void>} connect
 * @property {() => Promise<unknown>} quit
 * @property {(event: string, listener: (...args: string[]) => void) => unknown} on
 * @property {(channel: string, message: string) => Promise<number>} publish
 * @property {(channel: string) => Promise<unknown>} subscribe
 * @property {(key: string, field: string) => Promise<string | null>} hget
 * @property {(key: string, field: string, value: string) => Promise<number>} hset
 * @property {(key: string, seconds: number) => Promise<number>} expire
 * @property {(key: string) => Promise<number>} del
 * @property {(command: string, ...args: (string | number)[]) => Promise<unknown>} call
 */

/** @typedef {ExpressRequest} AuthenticatedRequest */

/**
 * @typedef {object} WorkflowQueueLike
 * @property {string} [name]
 * @property {(name: string, data: unknown, opts?: { jobId?: string }) => Promise<unknown>} add
 * @property {(...types: ('waiting' | 'active' | 'delayed')[]) => Promise<{ waiting?: number, active?: number, delayed?: number }>} [getJobCounts]
 */

export {};
