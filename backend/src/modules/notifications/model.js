// Purpose: Mongoose schema and indexes for notifications; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { INVENTORY_ALERT_ROLES, NOTIFICATION_TYPES } from '@supplychainx/shared/domain';

const notificationSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      required: true,
      index: true,
    },
    severity: {
      type: String,
      enum: ['info', 'warning', 'critical'],
      default: 'info',
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    recipientRoles: {
      type: [String],
      default: () => [...INVENTORY_ALERT_ROLES],
    },
    // G2: a notification for one user. When set, only that user sees it, live or in the list.
    recipientUserId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    entityType: {
      type: String,
      default: null,
    },
    entityId: {
      type: String,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    readByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    // F14: per-user read state. isRead/readAt/readByUserId above are the old org-wide flag, kept
    // as "read by at least one user (last reader)" and never used for a user's own view;
    // scripts/migrations/backfillNotificationReads.js carries old reads over to `reads`.
    reads: {
      type: [
        {
          _id: false,
          userId: { type: mongoose.Schema.Types.ObjectId, required: true },
          readAt: { type: Date, required: true },
        },
      ],
      default: [],
    },
    // true on every row written since F14; absent on older rows until the backfill handles them.
    readStateMigrated: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

notificationSchema.index({ orgId: 1, createdAt: -1 });
notificationSchema.index({ orgId: 1, isRead: 1, createdAt: -1 });
// Backs the role-filtered list and catch-up (F14).
notificationSchema.index({ orgId: 1, recipientRoles: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
