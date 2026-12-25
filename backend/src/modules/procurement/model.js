// Purpose: Mongoose schema and indexes for procurement; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { PO_STATUSES, REQUISITION_STATUSES } from '@supplychainx/shared/domain';

const lineItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitCostPaise: { type: Number, required: true, min: 0 },
    lineTotalPaise: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

// H1: how an automatic reorder's quantity was decided, so every quantity can be explained: the
// reorder level is the lead-time demand quantile at the target service level.
const reorderPlanSchema = new mongoose.Schema(
  {
    serviceLevel: { type: Number, required: true },
    reorderLevel: { type: Number, required: true },
    quantile: { type: Number, required: true },
    quantileMethod: { type: String, required: true },
    leadTimeDemandMean: { type: Number, required: true },
    leadTimeDays: { type: Number, required: true },
    leadTimeDefaulted: { type: Boolean, required: true },
    reviewPeriodDays: { type: Number, required: true },
    protectionDays: { type: Number, required: true },
    onHand: { type: Number, required: true },
    onOrder: { type: Number, required: true },
    suggestedQty: { type: Number, required: true },
    forecastSource: { type: String, required: true },
    forecastModel: { type: String, required: true },
  },
  { _id: false }
);

const requisitionSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    reqNumber: {
      type: String,
      required: true,
      trim: true,
    },
    warehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      required: true,
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Supplier',
      default: null,
    },
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // Who moved it to SUBMITTED. Like the requester, the submitter may not approve it: auto-reorder
    // drafts have a system requester, so this is what stops a user approving their own submission.
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    approverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    source: {
      type: String,
      enum: ['manual', 'auto_reorder'],
      default: 'manual',
    },
    sourceEventKey: {
      type: String,
      default: null,
    },
    reorderPlan: {
      type: reorderPlanSchema,
      default: null,
    },
    items: {
      type: [lineItemSchema],
      required: true,
    },
    totalAmountPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: REQUISITION_STATUSES,
      default: 'DRAFT',
      index: true,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: '',
    },
    version: {
      type: Number,
      required: true,
      default: 1,
    },
  },
  { timestamps: true }
);

requisitionSchema.index({ orgId: 1, reqNumber: 1 }, { unique: true });
// F27: the list, newest first, with or without a status filter.
requisitionSchema.index({ orgId: 1, createdAt: -1 });
requisitionSchema.index({ orgId: 1, status: 1, createdAt: -1 });
// F27: findOpenAutoReorder, run in every low-stock transaction.
requisitionSchema.index({ orgId: 1, warehouseId: 1, 'items.productId': 1, source: 1, status: 1 });
requisitionSchema.index(
  { orgId: 1, sourceEventKey: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceEventKey: { $type: 'string' } },
  }
);

const poItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    orderedQty: { type: Number, required: true, min: 1 },
    receivedQty: { type: Number, required: true, min: 0, default: 0 },
    unitCostPaise: { type: Number, required: true, min: 0 },
    lineTotalPaise: { type: Number, required: true, min: 0 },
  },
  // Each line gets its own _id, so a PO can order one product on several lines (different price
  // or quantity) and a receipt can name the exact line. POs created before this have no line ids
  // and are received by product, which is refused when ambiguous (receiptHelper.js).
  {}
);

const purchaseOrderSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    poNumber: {
      type: String,
      required: true,
      trim: true,
    },
    requisitionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Requisition',
      required: true,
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
    },
    expectedDeliveryDate: {
      type: Date,
      required: true,
    },
    // F9: set when this PO's delivery has been counted in the supplier's stats, by a delivered
    // shipment or by the full receipt, so neither can count it again.
    deliveryCounted: {
      type: Boolean,
      default: false,
    },
    items: {
      type: [poItemSchema],
      required: true,
    },
    totalAmountPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: PO_STATUSES,
      default: 'OPEN',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    closedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    closedAt: {
      type: Date,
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

purchaseOrderSchema.index({ orgId: 1, poNumber: 1 }, { unique: true });
purchaseOrderSchema.index({ orgId: 1, createdAt: -1 });
purchaseOrderSchema.index({ orgId: 1, supplierId: 1, createdAt: -1 });
purchaseOrderSchema.index({ orgId: 1, warehouseId: 1, createdAt: -1 });
purchaseOrderSchema.index({ orgId: 1, 'items.productId': 1, createdAt: -1 });

export const Requisition = mongoose.model('Requisition', requisitionSchema);
export const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);
export { GoodsReceipt } from './goodsReceipt.model.js';
