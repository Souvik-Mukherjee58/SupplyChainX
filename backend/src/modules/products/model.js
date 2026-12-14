// Purpose: Mongoose schema and indexes for products; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    unit: {
      type: String,
      required: true,
      trim: true,
      default: 'unit',
    },
    unitCostPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    reorderPoint: {
      type: Number,
      required: true,
      min: 0,
      default: 10,
    },
    safetyStock: {
      type: Number,
      required: true,
      min: 0,
      default: 5,
    },
    preferredSupplierId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

productSchema.index({ orgId: 1, sku: 1 }, { unique: true });

export const Product = mongoose.model('Product', productSchema);
