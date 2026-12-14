// Purpose: Mongoose schema and indexes for suppliers; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';

const supplierDocumentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    docType: { type: String, required: true, trim: true },
    mimeType: { type: String, trim: true, default: 'application/pdf' },
    sizeBytes: { type: Number, min: 0, default: 0 },
    storageKey: { type: String, trim: true, default: '' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const supplierSchema = new mongoose.Schema(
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
    category: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    contact: {
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, lowercase: true, trim: true },
      phone: { type: String, trim: true, default: '' },
    },
    leadTimeDays: {
      type: Number,
      required: true,
      min: 1,
      default: 7,
    },
    documents: {
      type: [supplierDocumentSchema],
      default: [],
    },
    totalDeliveries: {
      type: Number,
      default: 0,
      min: 0,
    },
    onTimeDeliveries: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

supplierSchema.index({ orgId: 1, code: 1 }, { unique: true });

export const Supplier = mongoose.model('Supplier', supplierSchema);
