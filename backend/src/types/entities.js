// Purpose: JSDoc entity shapes returned by repositories, kept apart from Mongoose documents.
// @ts-check

/** @typedef {import('./common.js').IdLike} IdLike */

/**
 * @typedef {object} WarehouseLocation
 * @property {string} city
 * @property {string} [state]
 * @property {string} country
 * @property {string} [address]
 */

/**
 * @typedef {object} WarehouseEntity
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {string} code
 * @property {string} name
 * @property {WarehouseLocation} location
 * @property {number} capacityUnits
 * @property {boolean} isActive
 * @property {Date} [createdAt]
 * @property {Date} [updatedAt]
 */

/**
 * @typedef {object} SupplierDocumentMeta
 * @property {IdLike} [_id]
 * @property {string} name
 * @property {string} docType
 * @property {string} [mimeType]
 * @property {number} [sizeBytes]
 * @property {string} [storageKey]
 * @property {Date} [uploadedAt]
 */

/**
 * @typedef {object} SupplierEntity
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {string} code
 * @property {string} name
 * @property {string} category
 * @property {{ name: string, email: string, phone?: string }} contact
 * @property {number} leadTimeDays
 * @property {number} totalDeliveries
 * @property {number} onTimeDeliveries
 * @property {SupplierDocumentMeta[]} documents
 * @property {boolean} isActive
 */

/**
 * @typedef {object} ProductEntity
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {string} sku
 * @property {string} name
 * @property {string} category
 * @property {string} unit
 * @property {number} unitCostPaise
 * @property {number} reorderPoint
 * @property {number} safetyStock
 * @property {IdLike | null} [preferredSupplierId]
 * @property {boolean} isActive
 */

/**
 * @typedef {object} InventoryBalanceEntity
 * @property {IdLike} _id
 * @property {IdLike} orgId
 * @property {IdLike | ProductEntity} productId
 * @property {IdLike | WarehouseEntity} warehouseId
 * @property {number} quantity
 * @property {number} totalValuePaise
 * @property {number} avgCostPaise
 * @property {Date} [updatedAt]
 */

/**
 * @typedef {object} FeatureContributionDto
 * @property {string} feature
 * @property {number} value
 * @property {number} contribution
 */

/**
 * @typedef {object} DlqRecordEntity
 * @property {IdLike} _id
 * @property {IdLike | null} orgId
 * @property {string} queueName
 * @property {string} jobName
 * @property {string} jobId
 * @property {string} idempotencyKey
 * @property {Record<string, unknown>} payload
 * @property {string | null} [requestId]
 * @property {number} attemptsMade
 * @property {string} errorMessage
 * @property {'PENDING' | 'REPLAYED'} status
 * @property {IdLike | null} [outboxEventId]
 * @property {Date | null} [replayedAt]
 * @property {IdLike | null} [replayedByUserId]
 * @property {Date} failedAt
 */

export {};
