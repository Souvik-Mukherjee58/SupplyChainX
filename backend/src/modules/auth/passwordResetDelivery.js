// Purpose: The port through which password reset links reach users (SMTP when configured: smtpPasswordResetDelivery.js), and the logging delivery used without SMTP, which sends nothing and logs only that a reset was requested, never the link or token.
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
 * Used when SMTP_HOST is not set: nobody receives the link, so a reset cannot be completed.
 * Logs the user id and expiry for tracing, nothing more.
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
