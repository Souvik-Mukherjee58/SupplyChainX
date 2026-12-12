// @ts-check

/**
 * @typedef {'owner' | 'supply_chain_manager' | 'procurement_manager' | 'inventory_manager' | 'warehouse_manager' | 'analyst'} UserRole
 */

/** @typedef {Record<string, string[]>} PermissionsMap */

/**
 * @typedef {object} PaginationMeta
 * @property {number} [page]
 * @property {number} [limit]
 * @property {number} [total]
 * @property {number} [totalPages]
 */

/**
 * @template T
 * @typedef {object} ApiEnvelope
 * @property {boolean} success
 * @property {T} data
 * @property {{ code: string, message: string, details?: unknown } | null} error
 * @property {PaginationMeta} [meta]
 */

/**
 * @typedef {object} UserDto
 * @property {string} id
 * @property {string} [_id]
 * @property {string} orgId
 * @property {string} name
 * @property {string} email
 * @property {UserRole} role
 * @property {boolean} [isActive]
 * @property {string} [createdAt]
 */

/**
 * @typedef {object} OrgDto
 * @property {string} id
 * @property {string} name
 * @property {string} slug
 */

/**
 * @typedef {object} AuthSessionPayload
 * @property {string} accessToken
 * @property {UserDto} user
 * @property {OrgDto | null} organization
 * @property {PermissionsMap} permissions
 */

/**
 * @typedef {object} MePayload
 * @property {UserDto} user
 * @property {OrgDto | null} organization
 * @property {PermissionsMap} permissions
 */

/**
 * @typedef {object} InviteResponseDto
 * @property {{ id: string, email: string, role: UserRole, expiresAt: string }} invite
 * @property {string} [inviteToken]
 * @property {string} [invitePath]
 */

/**
 * @typedef {object} WarehouseDto
 * @property {string} _id
 * @property {string} code
 * @property {string} name
 * @property {{ city?: string, state?: string, country?: string, address?: string }} [location]
 * @property {number} capacityUnits
 */

/**
 * @typedef {object} SupplierDocumentDto
 * @property {string} [_id]
 * @property {string} name
 * @property {string} docType
 * @property {number} sizeBytes
 */

/**
 * @typedef {object} SupplierDto
 * @property {string} _id
 * @property {string} code
 * @property {string} name
 * @property {string} category
 * @property {{ name?: string, email?: string, phone?: string }} [contact]
 * @property {number} leadTimeDays
 * @property {number} totalDeliveries
 * @property {number} onTimeDeliveries
 * @property {SupplierDocumentDto[]} [documents]
 */

/**
 * @typedef {object} ProductDto
 * @property {string} _id
 * @property {string} sku
 * @property {string} name
 * @property {string} category
 * @property {string} unit
 * @property {number} unitCostPaise
 * @property {number} reorderPoint
 * @property {number} safetyStock
 * @property {string | null} [preferredSupplierId]
 */

/**
 * @typedef {object} InventoryBalanceDto
 * @property {string} _id
 * @property {ProductDto | null} [product]
 * @property {WarehouseDto | null} [warehouse]
 * @property {number} quantity
 * @property {number} avgCostPaise
 * @property {number} totalValuePaise
 * @property {boolean} isLowStock
 */

/**
 * @typedef {object} StockMovementDto
 * @property {string} _id
 * @property {string} createdAt
 * @property {string} type
 * @property {ProductDto | null} [productId]
 * @property {WarehouseDto | null} [warehouseId]
 * @property {number} quantityDelta
 * @property {number} totalCostPaise
 * @property {number} balanceAfter
 * @property {string} referenceType
 */

/**
 * @typedef {object} PoLineItemDto
 * @property {string} productId
 * @property {string} sku
 * @property {string} name
 * @property {number} orderedQty
 * @property {number} receivedQty
 * @property {number} unitCostPaise
 */

/**
 * @typedef {object} RequisitionDto
 * @property {string} _id
 * @property {string} reqNumber
 * @property {{ _id?: string, code?: string } | null} [warehouseId]
 * @property {{ _id?: string, code?: string, name?: string } | null} [supplierId]
 * @property {{ _id?: string, name?: string } | string | null} [requesterId]
 * @property {number} totalAmountPaise
 * @property {string} status
 * @property {number} version
 */

/**
 * @typedef {object} PurchaseOrderDto
 * @property {string} _id
 * @property {string} poNumber
 * @property {{ _id?: string, name?: string } | null} [supplierId]
 * @property {{ _id?: string, code?: string } | null} [warehouseId]
 * @property {number} totalAmountPaise
 * @property {string} expectedDeliveryDate
 * @property {string} status
 * @property {number} version
 * @property {PoLineItemDto[]} items
 */

/**
 * @typedef {object} FeatureContributionDto
 * @property {string} feature
 * @property {number | string} value
 * @property {number} contribution
 */

/**
 * @typedef {object} DelayPredictionDto
 * @property {number} delayedProbability
 * @property {boolean} predictedDelayed
 * @property {string} riskLevel
 * @property {string} algorithm
 * @property {string} modelVersion
 * @property {string} [datasetLabel]
 * @property {FeatureContributionDto[]} [featureContributions]
 */

/**
 * @typedef {object} ShipmentEventDto
 * @property {string} timestamp
 * @property {string} status
 * @property {string} location
 * @property {string} message
 */

/**
 * @typedef {object} ShipmentDto
 * @property {string} _id
 * @property {string} shipmentNumber
 * @property {{ poNumber?: string } | null} [purchaseOrderId]
 * @property {string} carrierCode
 * @property {string} trackingNumber
 * @property {string} status
 * @property {boolean} delayed
 * @property {string} eta
 * @property {ShipmentEventDto[]} [statusHistory]
 */

/**
 * @typedef {object} AnomalyAlertDto
 * @property {string} _id
 * @property {{ sku?: string, name?: string } | null} [productId]
 * @property {{ code?: string } | null} [warehouseId]
 * @property {number} anomalyScore
 * @property {string} algorithm
 * @property {string} [datasetLabel]
 * @property {string} severity
 * @property {string} status
 * @property {string} createdAt
 */

/**
 * @typedef {object} DlqRecordDto
 * @property {string} _id
 * @property {string} jobName
 * @property {string} jobId
 * @property {number} attemptsMade
 * @property {string} errorMessage
 * @property {string} status
 * @property {string} failedAt
 */

/**
 * @typedef {object} ForecastPointDto
 * @property {string} date
 * @property {number} predictedQty
 * @property {number} lowerBound
 * @property {number} upperBound
 */

/**
 * @typedef {object} ForecastResponseDto
 * @property {number} totalPredictedQty
 * @property {number} horizonDays
 * @property {number} historyDaysCount
 * @property {boolean} [isBaseline]
 * @property {string} algorithm
 * @property {string} modelName
 * @property {string} modelVersion
 * @property {string} [granularity]
 * @property {{ sku?: string }} [product]
 * @property {{ wape?: number, empirical_coverage_80?: number, mase?: number, mae?: number, rmse?: number, smape?: number }} [metrics]
 * @property {ForecastPointDto[]} [forecast]
 * @property {FeatureContributionDto[]} [featureContributions]
 */

/**
 * @typedef {object} SpendMonthDto
 * @property {string} month
 * @property {number} spendPaise
 * @property {number} orderCount
 */

/**
 * @typedef {object} DashboardSummaryDto
 * @property {number} inventoryValuePaise
 * @property {number} totalUnits
 * @property {number} lowStockCount
 * @property {number} openPosCount
 * @property {number | null} supplierOnTimeRatePct
 * @property {number} supplierDeliveriesTotal
 * @property {SpendMonthDto[]} [spendByMonth]
 */

/**
 * @typedef {object} AnalyticsKpisDto
 * @property {number} inventoryTurnover
 * @property {number} stockoutRate
 * @property {number} fulfilmentRate
 * @property {number} onTimeDeliveryRate
 * @property {number | null} forecastAccuracyRate
 */

/**
 * @typedef {object} AnalyticsOverviewDto
 * @property {AnalyticsKpisDto} kpis
 */

/**
 * @typedef {object} NotificationDto
 * @property {string} _id
 * @property {string} title
 * @property {string} message
 * @property {boolean} isRead
 */

/**
 * @typedef {object} NotificationsListDto
 * @property {NotificationDto[]} notifications
 * @property {number} unreadCount
 */

/**
 * @typedef {object} AuditLogDto
 * @property {string} _id
 * @property {string} createdAt
 * @property {string} action
 * @property {string} resource
 * @property {string} actorRole
 * @property {string} resourceId
 */

/**
 * @template T
 * @typedef {object} TableColumn
 * @property {string} key
 * @property {string} header
 * @property {(row: T) => import('react').ReactNode} [render]
 */

export {};

