// Purpose: JSDoc types for backend <-> ML service payloads, mirrored by shared/ml-contracts.schema.json.
// @ts-check

/**
 * @typedef {object} MlFeatureContribution
 * @property {string} feature
 * @property {number} value
 * @property {number} contribution
 */

/**
 * @typedef {object} ForecastPointContract
 * @property {string} date
 * @property {number} predictedQty
 * @property {number} lowerBound
 * @property {number} upperBound
 */

/**
 * @typedef {object} ForecastContractResponse
 * @property {string} sku
 * @property {number} horizonDays
 * @property {string} granularity
 * @property {string} modelName
 * @property {string} modelVersion
 * @property {string} algorithm
 * @property {boolean} isBaseline
 * @property {Record<string, number>} metrics
 * @property {number} totalPredictedQty
 * @property {ForecastPointContract[]} forecast
 * @property {MlFeatureContribution[]} featureContributions
 */

/**
 * @typedef {object} DeliveryDelayContractResponse
 * @property {number} delayedProbability
 * @property {boolean} predictedDelayed
 * @property {'low' | 'medium' | 'high'} riskLevel
 * @property {string} modelName
 * @property {string} modelVersion
 * @property {string} algorithm
 * @property {boolean} isBaseline
 * @property {boolean} isSyntheticData
 * @property {string} datasetLabel
 * @property {Record<string, number>} metrics
 * @property {MlFeatureContribution[]} featureContributions
 */

/**
 * @typedef {object} InventoryAnomalyContractResponse
 * @property {boolean} isAnomaly
 * @property {number} anomalyScore
 * @property {'normal' | 'warning' | 'critical'} severity
 * @property {string} modelName
 * @property {string} modelVersion
 * @property {string} algorithm
 * @property {boolean} isBaseline
 * @property {boolean} isSyntheticData
 * @property {string} datasetLabel
 * @property {Record<string, number>} metrics
 * @property {MlFeatureContribution[]} featureContributions
 */

export {};
