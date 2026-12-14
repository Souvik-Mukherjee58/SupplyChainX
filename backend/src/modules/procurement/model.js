// Purpose: Mongoose schema and indexes for procurement; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';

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
      enum: ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CONVERTED_TO_PO'],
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
  { _id: false }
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
      enum: ['OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'],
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

const goodsReceiptItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantityReceived: { type: Number, required: true, min: 1 },
    unitCostPaise: { type: Number, required: true, min: 0 },
    lineTotalPaise: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const goodsReceiptSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    receiptNumber: {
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
    warehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      required: true,
    },
    receivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    receivedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    items: {
      type: [goodsReceiptItemSchema],
      required: true,
    },
    totalCostPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true }
);

goodsReceiptSchema.index({ orgId: 1, receiptNumber: 1 }, { unique: true });

export const Requisition = mongoose.model('Requisition', requisitionSchema);
export const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);
export const GoodsReceipt = mongoose.model('GoodsReceipt', goodsReceiptSchema);
