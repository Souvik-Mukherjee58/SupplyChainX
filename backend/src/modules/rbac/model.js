// Purpose: Mongoose schema and indexes for rbac; indexes here back the org-scoped queries in the repository.
// @ts-check
import mongoose from 'mongoose';
import { ROLES } from './schema.js';

const inviteSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ROLES,
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

inviteSchema.index({ orgId: 1, email: 1 });

export const Invite = mongoose.model('Invite', inviteSchema);
