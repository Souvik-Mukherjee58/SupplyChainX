// Purpose: Mongoose schema and indexes for warehouses; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';

const warehouseSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    code: {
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
    location: {
      city: { type: String, required: true, trim: true },
      state: { type: String, trim: true, default: '' },
      country: { type: String, required: true, trim: true, default: 'IN' },
      address: { type: String, trim: true, default: '' },
    },
    capacityUnits: {
      type: Number,
      required: true,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

warehouseSchema.index({ orgId: 1, code: 1 }, { unique: true });

export const Warehouse = mongoose.model('Warehouse', warehouseSchema);
