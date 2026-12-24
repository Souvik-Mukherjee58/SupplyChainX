// Purpose: Mongoose schema for an org's reorder settings (H1): target service level and review period; one document per org.
// @ts-check
import mongoose from 'mongoose';
import {
  DEFAULT_REVIEW_PERIOD_DAYS,
  DEFAULT_SERVICE_LEVEL,
  MAX_REVIEW_PERIOD_DAYS,
  SERVICE_LEVEL_MAX,
  SERVICE_LEVEL_MIN,
} from '../../domain/reorderPolicy.js';

const reorderSettingsSchema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, required: true },
    serviceLevel: {
      type: Number,
      min: SERVICE_LEVEL_MIN,
      max: SERVICE_LEVEL_MAX,
      default: DEFAULT_SERVICE_LEVEL,
    },
    reviewPeriodDays: {
      type: Number,
      min: 1,
      max: MAX_REVIEW_PERIOD_DAYS,
      default: DEFAULT_REVIEW_PERIOD_DAYS,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

reorderSettingsSchema.index({ orgId: 1 }, { unique: true });

export const ReorderSettings = mongoose.model('ReorderSettings', reorderSettingsSchema);
