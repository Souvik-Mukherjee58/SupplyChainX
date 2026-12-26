// Purpose: JSDoc shapes for operations data (anomalies, dead letters, forecasts).
// @ts-check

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
 * @property {number} [version]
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
 * @property {'ok' | 'low_history' | 'insufficient_history'} [status]
 * @property {boolean} [stale] G13: the last known forecast, served while the ML service is down
 * @property {number} [historyWeeks] weeks of this SKU's own history the forecast used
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
 * Rates are null when there is nothing to measure (an empty denominator), shown as N/A.
 * @typedef {object} AnalyticsKpisDto
 * @property {number | null} inventoryTurnover
 * @property {number | null} stockoutRate
 * @property {number | null} fulfilmentRate
 * @property {number | null} [fillRate]
 * @property {number | null} onTimeDeliveryRate
 * @property {number | null} forecastAccuracyRate
 * @property {number | null} [deliveryDelayAccuracyRate]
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
