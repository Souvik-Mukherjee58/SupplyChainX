// Purpose: JSDoc shapes for outbox events and their payloads, shared by producers and the worker.
// @ts-check

/** @typedef {import('./common.js').IdLike} IdLike */
/** @typedef {import('./common.js').MongoSession} MongoSession */

/** @typedef {'inventory.low_stock' | 'inventory.anomaly_check' | 'test.echo' | 'test.fail_always'} OutboxEventType */

/**
 * @typedef {object} LowStockEventPayload
 * @property {string} orgId
 * @property {string | undefined} productId
 * @property {string | undefined} warehouseId
 * @property {string | undefined} movementId
 * @property {string} sku
 * @property {number} balanceAfter
 * @property {number} reorderPoint
 * @property {string | null} requestId
 */

/**
 * @typedef {object} AnomalyCheckEventPayload
 * @property {string} orgId
 * @property {string | undefined} productId
 * @property {string | undefined} warehouseId
 * @property {string | undefined} movementId
 * @property {string} sku
 * @property {string | null} requestId
 */

/**
 * @typedef {object} OutboxEventRecord
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {OutboxEventType | string} eventType
 * @property {string} eventKey
 * @property {LowStockEventPayload | AnomalyCheckEventPayload | Record<string, unknown>} payload
 * @property {string | null} [requestId]
 * @property {'PENDING' | 'DISPATCHED' | 'COMPLETED' | 'DEAD_LETTER'} status
 * @property {number} attempts
 * @property {string | null} [lastError]
 */

/**
 * @typedef {object} WorkflowJobData
 * @property {string} [outboxEventId]
 * @property {string} [orgId]
 * @property {string} [eventType]
 * @property {string} [eventKey]
 * @property {string} [idempotencyKey]
 * @property {string | null} [requestId]
 * @property {LowStockEventPayload | AnomalyCheckEventPayload | Record<string, unknown>} [payload]
 */

/**
 * @typedef {object} NotificationEventPayload
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {'low_stock_reorder' | 'shipment_delayed' | 'anomaly_alert' | 'system'} type
 * @property {'info' | 'warning' | 'critical'} severity
 * @property {string} title
 * @property {string} message
 * @property {Record<string, unknown>} [metadata]
 * @property {boolean} isRead
 * @property {Date | string} [createdAt]
 */

/**
 * @typedef {object} SocketServerLike
 * @property {(room: string | string[]) => { emit: (eventName: string, payload: unknown) => void }} to
 * @property {(cb: () => void) => void} [close]
 */

export {};
