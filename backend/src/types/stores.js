// @ts-check

/** @typedef {import('./common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('./common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('./common.js').ExpressNextFunction} ExpressNextFunction */
/** @typedef {import('./common.js').IdLike} IdLike */
/** @typedef {import('./common.js').MongoSession} MongoSession */
/** @typedef {import('./common.js').PaginationMeta} PaginationMeta */
/** @typedef {import('./common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('./common.js').WorkflowQueueLike} WorkflowQueueLike */
/** @typedef {import('./entities.js').DlqRecordEntity} DlqRecordEntity */
/** @typedef {import('./events.js').OutboxEventRecord} OutboxEventRecord */

/**
 * @typedef {object} IdempotencyMiddlewareFactory
 * @property {() => (req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<unknown>} createMiddleware
 */

/**
 * @typedef {object} OutboxDispatcherInterface
 * @property {(params: { queue: WorkflowQueueLike | null, logger?: import('./common.js').LoggerLike | null, limit?: number }) => Promise<{ dispatched: number }>} dispatch
 */

/**
 * @typedef {object} DlqStoreInterface
 * @property {(params: { orgId: IdLike, page: number, limit: number, status?: string, queueName?: string }) => Promise<{ items: DlqRecordEntity[], total: number }>} findPaginated
 * @property {(id: IdLike, orgId: IdLike, session?: MongoSession | null) => Promise<DlqRecordEntity | null>} findByIdAndOrg
 * @property {(params: { id: IdLike, orgId: IdLike, actorUserId: IdLike }, session?: MongoSession | null) => Promise<DlqRecordEntity | null>} markReplayed
 */

/**
 * @typedef {object} DashboardCacheStore
 * @property {(orgId: IdLike, months: number) => string} keyFor
 * @property {(redisClient: RedisClientLike | null | undefined, key: string) => Promise<Record<string, unknown> | null>} get
 * @property {(redisClient: RedisClientLike | null | undefined, key: string, value: Record<string, unknown>) => Promise<void>} set
 * @property {(redisClient: RedisClientLike | null | undefined, orgId: IdLike | undefined | null) => Promise<void>} invalidate
 */

export {};
