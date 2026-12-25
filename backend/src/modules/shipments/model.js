// Purpose: Mongoose schema and indexes for shipments; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { CARRIER_CODES, SHIPMENT_STATUSES } from '@supplychainx/shared/domain';

const shipmentCheckpointSchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    location: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    timestamp: { type: Date, required: true, default: Date.now },
    source: { type: String, required: true, default: 'simulated' },
  },
  { _id: false }
);

const shipmentSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    shipmentNumber: {
      type: String,
      required: true,
      trim: true,
    },
    purchaseOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PurchaseOrder',
      required: true,
      index: true,
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Supplier',
      required: true,
      index: true,
    },
    warehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      required: true,
      index: true,
    },
    carrierCode: {
      type: String,
      enum: CARRIER_CODES,
      required: true,
    },
    trackingNumber: {
      type: String,
      required: true,
      trim: true,
    },
    origin: {
      type: String,
      required: true,
      trim: true,
      default: 'Supplier Facility',
    },
    destination: {
      type: String,
      required: true,
      trim: true,
    },
    distanceKm: {
      type: Number,
      required: true,
      min: 1,
      default: 450,
    },
    expectedDeliveryDate: {
      type: Date,
      required: true,
    },
    eta: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: SHIPMENT_STATUSES,
      default: 'LABEL_CREATED',
      index: true,
    },
    delayed: {
      type: Boolean,
      default: false,
      index: true,
    },
    delayReason: {
      type: String,
      trim: true,
      default: '',
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    // L2: when and why the shipment was cancelled.
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, trim: true, default: '' },
    supplierMetricsRecorded: {
      type: Boolean,
      default: false,
    },
    statusHistory: {
      type: [shipmentCheckpointSchema],
      default: [],
    },
    latestDelayPrediction: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    version: {
      type: Number,
      required: true,
      default: 1,
    },
  },
  { timestamps: true }
);

shipmentSchema.index({ orgId: 1, shipmentNumber: 1 }, { unique: true });
shipmentSchema.index({ orgId: 1, createdAt: -1 });
shipmentSchema.index({ orgId: 1, supplierId: 1, createdAt: -1 });
shipmentSchema.index({ orgId: 1, warehouseId: 1, createdAt: -1 });
shipmentSchema.index({ orgId: 1, delayed: 1, createdAt: -1 });

export const Shipment = mongoose.model('Shipment', shipmentSchema);
