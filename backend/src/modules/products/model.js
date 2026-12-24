// Purpose: Mongoose schema and indexes for products; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { SERVICE_LEVEL_MAX, SERVICE_LEVEL_MIN } from '../../domain/reorderPolicy.js';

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
    // H1: this product's target service level for reorders; null uses the org's.
    serviceLevel: {
      type: Number,
      min: SERVICE_LEVEL_MIN,
      max: SERVICE_LEVEL_MAX,
      default: null,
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
