// Purpose: The org's reorder settings (H1): read them (defaults when never set) and change them with an audit record in one transaction.
// @ts-check
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { reorderSettingsRepository } from './reorderSettings.repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('./reorderSettings.repository.js').ReorderSettingsValues} ReorderSettingsValues */

export const reorderSettingsService = {
  /** @param {{ orgId: IdLike }} params */
  async getReorderSettings({ orgId }) {
    return reorderSettingsRepository.findForOrg(orgId);
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   requestId?: string | null,
   *   patch: { serviceLevel?: number | undefined, reviewPeriodDays?: number | undefined }
   * }} params
   */
  async updateReorderSettings({ orgId, actorUserId, actorRole, requestId = null, patch }) {
    return withTransaction(async (session) => {
      const before = await reorderSettingsRepository.findForOrg(orgId, session);
      const after = await reorderSettingsRepository.upsert({
        orgId,
        patch,
        updatedBy: actorUserId,
        session,
      });
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'org.reorder_settings_update',
          resource: 'org',
          resourceId: orgId,
          details: { before, after },
        },
        session
      );
      return after;
    });
  },
};
