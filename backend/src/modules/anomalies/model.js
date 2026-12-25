// Purpose: Mongoose schema and indexes for anomalies; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { ANOMALY_SEVERITIES, ANOMALY_STATUSES, ML_MODEL_NAMES } from '@supplychainx/shared/domain';

const featureContributionSchema = new mongoose.Schema(
  {
    feature: { type: String, required: true },
    value: { type: Number, required: true },
    contribution: { type: Number, required: true },
  },
  { _id: false }
);

const predictionLogSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    modelName: {
      type: String,
      enum: ML_MODEL_NAMES,
      required: true,
      index: true,
    },
    modelVersion: {
      type: String,
      required: true,
    },
    algorithm: {
      type: String,
      required: true,
    },
    isSyntheticData: {
      type: Boolean,
      default: false,
    },
    datasetLabel: {
      type: String,
      default: 'real',
    },
    entityType: {
      type: String,
      enum: ['product', 'shipment', 'stock_movement'],
      required: true,
    },
    entityId: {
      type: String,
      required: true,
    },
    inputsHash: {
      type: String,
      required: true,
      index: true,
    },
    inputs: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    output: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    featureContributions: {
      type: [featureContributionSchema],
      default: [],
    },
    actualOutcome: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    evaluatedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

predictionLogSchema.index({ orgId: 1, modelName: 1, createdAt: -1 });
predictionLogSchema.index({ orgId: 1, entityType: 1, entityId: 1, createdAt: -1 });

export const PredictionLog = mongoose.model('PredictionLog', predictionLogSchema);

const anomalyAlertSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    movementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StockMovement',
      required: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    warehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      required: true,
      index: true,
    },
    anomalyScore: {
      type: Number,
      required: true,
    },
    severity: {
      type: String,
      enum: ANOMALY_SEVERITIES,
      default: 'warning',
    },
    algorithm: {
      type: String,
      required: true,
    },
    modelVersion: {
      type: String,
      required: true,
    },
    isSyntheticData: {
      type: Boolean,
      default: true,
    },
    datasetLabel: {
      type: String,
      default: 'synthetic',
    },
    featureContributions: {
      type: [featureContributionSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ANOMALY_STATUSES,
      default: 'OPEN',
      index: true,
    },
    acknowledgedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    acknowledgedAt: {
      type: Date,
      default: null,
    },
    // F20: who resolved the alert, and when (OPEN -> ACKNOWLEDGED -> RESOLVED, never back).
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true }
);

anomalyAlertSchema.index({ orgId: 1, movementId: 1 }, { unique: true });
anomalyAlertSchema.index({ orgId: 1, status: 1, createdAt: -1 });
anomalyAlertSchema.index({ orgId: 1, productId: 1, createdAt: -1 });

export const AnomalyAlert = mongoose.model('AnomalyAlert', anomalyAlertSchema);
