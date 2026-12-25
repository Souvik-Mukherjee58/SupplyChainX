// Purpose: Sub-schemas shared by the procurement documents: how an automatic reorder was sized (H1), and who cancelled a requisition or purchase order (G2).
// @ts-check
import mongoose from 'mongoose';

// H1: how an automatic reorder's quantity was decided, so every quantity can be explained: the
// reorder level is the lead-time demand quantile at the target service level.
export const reorderPlanSchema = new mongoose.Schema(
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

/** G2: who cancelled a requisition or purchase order, and when. */
export const CANCELLED_FIELDS = {
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  cancelledAt: { type: Date, default: null },
};
