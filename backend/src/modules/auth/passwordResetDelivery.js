// Purpose: Pluggable delivery of password reset links (email, once an owner wires a mailer: docs/OWNER-TASKS.md). The default delivers nothing and logs only that a reset was requested, never the link or token.
// @ts-check

/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */

/**
 * @typedef {object} PasswordResetMessage
 * @property {string} userId
 * @property {string} email
 * @property {string} resetUrl contains the raw token: send it only to the user, never log it
 * @property {Date} expiresAt
 */

/**
 * @typedef {object} PasswordResetDelivery
 * @property {(message: PasswordResetMessage) => Promise<unknown>} deliver
 */

/**
 * Default when no mailer is configured: nobody receives the link, so a reset cannot be completed
 * until an owner wires a real delivery. Logs the user id and expiry for tracing, nothing more.
 * @param {LoggerLike | null} logger
 * @returns {PasswordResetDelivery}
 */
export function createLoggingPasswordResetDelivery(logger) {
  return {
    async deliver({ userId, expiresAt }) {
      logger?.info(
        { userId, expiresAt },
        'Password reset requested; no delivery configured, link not sent'
      );
    },
  };
}
