// Purpose: Mongoose schema and indexes for inventory; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { MOVEMENT_TYPES } from './schema.js';

const inventoryBalanceSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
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
    quantity: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    totalValuePaise: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    avgCostPaise: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    // J2: bumped by the atomic write that locks the row at the start of a movement's transaction;
    // the movement's final write is conditional on it.
    revision: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
  },
  { timestamps: true }
);

inventoryBalanceSchema.index({ orgId: 1, productId: 1, warehouseId: 1 }, { unique: true });
inventoryBalanceSchema.index({ orgId: 1, updatedAt: -1 });

const stockMovementSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: MOVEMENT_TYPES,
      required: true,
      index: true,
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
    destinationWarehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      default: null,
    },
    quantityDelta: {
      type: Number,
      required: true,
    },
    unitCostPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    totalCostPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    balanceAfter: {
      type: Number,
      required: true,
      min: 0,
    },
    referenceType: {
      type: String,
      trim: true,
      default: 'manual',
    },
    referenceId: {
      type: String,
      trim: true,
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
  },
  { timestamps: true }
);

stockMovementSchema.index({ orgId: 1, createdAt: -1 });
stockMovementSchema.index({ orgId: 1, productId: 1, createdAt: -1 });
stockMovementSchema.index({ orgId: 1, warehouseId: 1, createdAt: -1 });
stockMovementSchema.index({ orgId: 1, warehouseId: 1, productId: 1, createdAt: -1 });
stockMovementSchema.index({ orgId: 1, productId: 1, type: 1, createdAt: 1 });
stockMovementSchema.index({ orgId: 1, warehouseId: 1, productId: 1, type: 1, createdAt: 1 });

export const InventoryBalance = mongoose.model('InventoryBalance', inventoryBalanceSchema);
export const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
