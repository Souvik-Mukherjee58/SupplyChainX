// Purpose: Business rules for rbac; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { authRepository } from '../auth/repository.js';
import { rbacRepository } from './repository.js';
import { PERMISSIONS } from './schema.js';
import { assertCanGrant, createUserChangeService } from './userStatus.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('./inviteDelivery.js').InviteDelivery} InviteDelivery */

/** @param {string} rawToken */
function hashInviteToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * @typedef {object} CreateInviteParams
 * @property {IdLike} orgId
 * @property {IdLike} actorUserId
 * @property {UserRole} actorRole
 * @property {string} email
 * @property {UserRole} role
 * @property {string | null | undefined} [requestId]
 */

/**
 * Hand the link to the delivery port. The inviter gets the link in the response anyway, so a
 * failed delivery is logged and does not fail the invitation.
 * @param {{ inviteDelivery: InviteDelivery, logger: LoggerLike | null }} deps
 * @param {{ _id: import('mongoose').Types.ObjectId, email: string, role: string, expiresAt: Date }} invite
 * @param {string} inviteUrl
 */
async function deliverInvite({ inviteDelivery, logger }, invite, inviteUrl) {
  try {
    await inviteDelivery.deliver({
      inviteId: invite._id.toString(),
      email: invite.email,
      role: invite.role,
      inviteUrl,
      expiresAt: invite.expiresAt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger?.warn({ err: msg, inviteId: invite._id.toString() }, 'Invitation delivery failed');
  }
}

/**
 * @param {{ config: AppConfig, inviteDelivery: InviteDelivery, logger: LoggerLike | null }} deps
 * @param {CreateInviteParams} params
 */
async function executeCreateInvite(
  { config, inviteDelivery, logger },
  { orgId, actorUserId, actorRole, email, role, requestId }
) {
  assertCanGrant(actorRole, role);
  const existingUser = await authRepository.findUserByEmail(email);
  if (existingUser) {
    throw new AppError(409, 'EMAIL_EXISTS', 'A user with this email already exists');
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const invite = await withTransaction(async (session) => {
    const created = await rbacRepository.createInvite(
      { orgId, email, role, tokenHash, invitedBy: actorUserId, expiresAt },
      session
    );
    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: 'user.invite',
        resource: 'users',
        resourceId: created._id,
        details: { email, role },
      },
      session
    );
    return created;
  });

  // The token goes in the fragment: browsers never send it to a server or in a Referer header.
  const invitePath = `/accept-invite#token=${rawToken}`;
  const inviteUrl = `${config.CORS_ORIGIN}${invitePath}`;
  await deliverInvite({ inviteDelivery, logger }, invite, inviteUrl);

  return {
    invite: {
      id: invite._id.toString(),
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt,
    },
    // Returned in every environment: the inviter shares the link when no mailer is wired.
    inviteToken: rawToken,
    invitePath,
    inviteUrl,
  };
}

/**
 * @param {AppConfig} config
 * @param {{
 *   inviteDelivery?: InviteDelivery | undefined,
 *   logger?: LoggerLike | null,
 *   userSocketEvents?: import('./userStatus.js').UserSocketEventsPort | null | undefined
 * }} [deps]
 */
export function createRbacService(
  config,
  { inviteDelivery, logger = null, userSocketEvents = null } = {}
) {
  const delivery = inviteDelivery ?? { deliver: async () => undefined };
  return {
    getPermissionsMatrix() {
      return PERMISSIONS;
    },

    /** @param {{ orgId: IdLike, page: number, limit: number }} params */
    async listUsers({ orgId, page, limit }) {
      const { items, total } = await authRepository.listUsersByOrg({ orgId, page, limit });
      return {
        items: items.map((u) => ({
          id: u._id.toString(),
          orgId: u.orgId.toString(),
          name: u.name,
          email: u.email,
          role: u.role,
          isActive: u.isActive,
          createdAt: u.createdAt,
        })),
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },

    /** @param {{ orgId: IdLike, page: number, limit: number }} params */
    async listInvites({ orgId, page, limit }) {
      const { items, total } = await rbacRepository.findPendingInvitesByOrg({ orgId, page, limit });
      return {
        items,
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },

    /** @param {CreateInviteParams} params */
    createInvite: (params) =>
      executeCreateInvite({ config, inviteDelivery: delivery, logger }, params),
    ...createUserChangeService(userSocketEvents),
  };
}
