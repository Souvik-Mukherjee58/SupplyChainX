// Purpose: Mongoose schema and indexes for audit; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    actorRole: {
      type: String,
      required: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    resource: {
      type: String,
      required: true,
      index: true,
    },
    resourceId: {
      type: String,
      default: null,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    requestId: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

auditLogSchema.index({ orgId: 1, createdAt: -1 });
// F27: the audit list filtered by resource (and action), newest first; and by action alone.
auditLogSchema.index({ orgId: 1, resource: 1, action: 1, createdAt: -1 });
auditLogSchema.index({ orgId: 1, action: 1, createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
