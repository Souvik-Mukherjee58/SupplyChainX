// Purpose: Pluggable delivery of invitation links (email, in a deployment that wires a mailer); the default only logs that an invite exists, never its link or token.
// @ts-check

/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */

/**
 * @typedef {object} InviteMessage
 * @property {string} inviteId
 * @property {string} email
 * @property {string} role
 * @property {string} inviteUrl contains the raw token: send it only to the invitee
 * @property {Date} expiresAt
 */

/**
 * @typedef {object} InviteDelivery
 * @property {(message: InviteMessage) => Promise<unknown>} deliver
 */

/**
 * Default delivery when no mailer is configured: the inviter copies the link from the API
 * response. It logs the invite's id, address and role so operators can trace it, and nothing that
 * would let a log reader accept the invite.
 * @param {LoggerLike} logger
 * @returns {InviteDelivery}
 */
export function createLoggingInviteDelivery(logger) {
  return {
    async deliver({ inviteId, email, role, expiresAt }) {
      logger.info(
        { inviteId, email, role, expiresAt },
        'Invitation created; link returned to inviter'
      );
    },
  };
}
