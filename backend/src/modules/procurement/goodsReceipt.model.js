// Purpose: Mongoose schema for goods receipts (one per receive action against a PO); indexes back receipt-number uniqueness per org.
// @ts-check
import mongoose from 'mongoose';

const goodsReceiptItemSchema = new mongoose.Schema(
  {
    // The PO line this quantity was received against (absent for POs created before line ids).
    poLineId: { type: mongoose.Schema.Types.ObjectId, default: null },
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

export const GoodsReceipt = mongoose.model('GoodsReceipt', goodsReceiptSchema);
