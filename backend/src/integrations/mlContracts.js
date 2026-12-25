// Purpose: Zod mirror of the ML service's Pydantic contracts; tests prove parity, and call sites take their types from here.
// @ts-check
import { z } from 'zod';
import { FORECAST_STATUSES } from '@supplychainx/shared/domain';
import { MAX_PROTECTION_DAYS } from '../domain/reorderPolicy.js';

const featureContribution = z.object({
  feature: z.string(),
  value: z.number(),
  contribution: z.number(),
});

const modelInfo = {
  modelName: z.string(),
  modelVersion: z.string(),
  algorithm: z.string(),
  isBaseline: z.boolean(),
  metrics: z.record(z.string(), z.number()),
  featureContributions: z.array(featureContribution),
};

export const mlForecastRequestSchema = z.object({
  sku: z.string().min(1).max(64),
  // ML applies its own defaults (14 days, empty history) when these are omitted.
  horizonDays: z.number().int().min(1).max(60).optional(),
  history: z.array(z.object({ date: z.iso.date(), quantity: z.number().int().min(0) })).optional(),
  // H1: ask for the demand quantile at this service level over the protection period.
  serviceLevel: z.number().min(0.5).max(0.995).nullable().optional(),
  protectionDays: z.number().int().min(1).max(MAX_PROTECTION_DAYS).nullable().optional(),
  // R6: the day the forecast is made for; weeks without demand up to it count as zeros.
  asOf: z.iso.date().nullable().optional(),
});

export const mlForecastResponseSchema = z.object({
  sku: z.string(),
  horizonDays: z.number().int(),
  granularity: z.string(),
  totalPredictedQty: z.number(),
  forecast: z.array(
    z.object({
      date: z.iso.date(),
      predictedQty: z.number(),
      lowerBound: z.number(),
      upperBound: z.number(),
    })
  ),
  status: z.enum(FORECAST_STATUSES),
  historyWeeks: z.number().int().min(0),
  // G1: what produced the forecast ('model', a baseline the per-stratum policy chose, or 'none'
  // when there was too little history), and the SKU's demand stratum under that policy.
  method: z.string(),
  stratum: z.string(),
  // H1: the service-level quantile of demand over the protection period; null when not asked for.
  leadTimeDemand: z
    .object({
      serviceLevel: z.number(),
      protectionDays: z.number().int(),
      mean: z.number(),
      quantile: z.number(),
      method: z.string(),
    })
    .nullable(),
  ...modelInfo,
});

export const mlDelayRequestSchema = z.object({
  leadTimeDays: z.number().int().min(1).max(365),
  distanceKm: z.number().int().min(1).max(30000),
  carrierReliability: z.number().min(0).max(1),
  supplierOnTimeRate: z.number().min(0).max(1),
  orderQty: z.number().int().min(1),
  orderValuePaise: z.number().int().min(0),
  isPeakSeason: z.number().int().min(0).max(1).optional(),
  weatherRiskScore: z.number().min(0).max(1).optional(),
});

export const mlDelayResponseSchema = z.object({
  delayedProbability: z.number(),
  predictedDelayed: z.boolean(),
  // Narrower than ML's declared `str`: these are the only values ml-service/app/inference.py emits.
  riskLevel: z.enum(['low', 'medium', 'high']),
  isSyntheticData: z.boolean(),
  datasetLabel: z.string(),
  ...modelInfo,
});

export const mlAnomalyRequestSchema = z.object({
  absQty: z.number().min(0),
  qtyToAvgRatio: z.number().min(0),
  qtyZVsProduct: z.number(),
  isNegativeAdjustment: z.number().int().min(0).max(1).optional(),
  hourOfDay: z.number().int().min(0).max(23).optional(),
  unitCostRatio: z.number().min(0).optional(),
});

export const mlAnomalyResponseSchema = z.object({
  isAnomaly: z.boolean(),
  anomalyScore: z.number(),
  // Narrower than ML's declared `str`: these are the only values ml-service/app/inference.py emits.
  severity: z.enum(['normal', 'warning', 'critical']),
  isSyntheticData: z.boolean(),
  datasetLabel: z.string(),
  ...modelInfo,
});

/** @typedef {z.input<typeof mlForecastRequestSchema>} MlForecastRequest */
/** @typedef {z.infer<typeof mlForecastResponseSchema>} MlForecastResponse */
/** @typedef {z.input<typeof mlDelayRequestSchema>} MlDelayRequest */
/** @typedef {z.infer<typeof mlDelayResponseSchema>} MlDelayResponse */
/** @typedef {z.input<typeof mlAnomalyRequestSchema>} MlAnomalyRequest */
/** @typedef {z.infer<typeof mlAnomalyResponseSchema>} MlAnomalyResponse */

/*
 * H4: what each caller needs from an answer. Every field present must have the contract's type;
 * the fields a caller cannot do without are required. An answer that fails is an ML failure
 * (502), never the caller's fault. Full parity with ML is enforced by the contract tests.
 */
export const mlForecastAnswerSchema = mlForecastResponseSchema
  .partial()
  .required({ totalPredictedQty: true });
export const mlDelayAnswerSchema = mlDelayResponseSchema
  .partial()
  .required({ delayedProbability: true, predictedDelayed: true });
export const mlAnomalyAnswerSchema = mlAnomalyResponseSchema
  .partial()
  .required({ isAnomaly: true, anomalyScore: true });
