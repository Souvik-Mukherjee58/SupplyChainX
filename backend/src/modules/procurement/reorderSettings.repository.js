// Purpose: Persistence for an org's reorder settings (H1); orgs that never set them get the defaults.
// @ts-check
import mongoose from 'mongoose';
import { DEFAULT_REVIEW_PERIOD_DAYS, DEFAULT_SERVICE_LEVEL } from '../../domain/reorderPolicy.js';
import { ReorderSettings } from './reorderSettings.model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {{ serviceLevel: number, reviewPeriodDays: number }} ReorderSettingsValues */

/** @param {{ serviceLevel?: number | null, reviewPeriodDays?: number | null } | null} doc */
const withDefaults = (doc) => ({
  serviceLevel: doc?.serviceLevel ?? DEFAULT_SERVICE_LEVEL,
  reviewPeriodDays: doc?.reviewPeriodDays ?? DEFAULT_REVIEW_PERIOD_DAYS,
});

export const reorderSettingsRepository = {
  /**
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   * @returns {Promise<ReorderSettingsValues>}
   */
  async findForOrg(orgId, session = null) {
    const doc = await ReorderSettings.findOne({ orgId: new mongoose.Types.ObjectId(String(orgId)) })
      .session(session)
      .lean();
    return withDefaults(doc);
  },

  /**
   * Set some or all of the org's settings; the others keep their value (or default).
   * @param {{ orgId: IdLike, patch: { serviceLevel?: number | undefined, reviewPeriodDays?: number | undefined }, updatedBy: IdLike, session?: MongoSession | null }} params
   * @returns {Promise<ReorderSettingsValues>}
   */
  async upsert({ orgId, patch, updatedBy, session = null }) {
    const doc = await ReorderSettings.findOneAndUpdate(
      { orgId: new mongoose.Types.ObjectId(String(orgId)) },
      { $set: { ...patch, updatedBy } },
      {
        upsert: true,
        returnDocument: 'after',
        runValidators: true,
        setDefaultsOnInsert: true,
        session,
      }
    ).lean();
    return withDefaults(doc);
  },
};
