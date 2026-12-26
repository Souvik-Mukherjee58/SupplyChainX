// Purpose: A1. Sends the password reset link by email through an SMTP transport behind the PasswordResetDelivery port, and picks that delivery or the logging one from the SMTP configuration. Errors it raises never carry the link.
// @ts-check
import { createSmtpTransport } from '../../integrations/smtpTransport.js';
import { createLoggingPasswordResetDelivery } from './passwordResetDelivery.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../../integrations/smtpTransport.js').MailTransport} MailTransport */
/** @typedef {import('../../integrations/smtpTransport.js').SmtpSettings} SmtpSettings */
/** @typedef {import('./passwordResetDelivery.js').PasswordResetDelivery} PasswordResetDelivery */
/** @typedef {import('./passwordResetDelivery.js').PasswordResetMessage} PasswordResetMessage */

/** SMTP and socket error codes are short upper-case words (ECONNECTION, EAUTH, ETIMEDOUT). */
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,31}$/;

/** @param {string} value */
const escapeHtml = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** @param {PasswordResetMessage} message */
function buildResetEmail({ resetUrl, expiresAt }) {
  const expiry = expiresAt.toUTCString();
  const text = [
    'Someone asked to reset the password of your SupplyChainX account.',
    '',
    `Open this link to choose a new password: ${resetUrl}`,
    '',
    `The link works once and expires at ${expiry}.`,
    'If you did not ask for this, ignore this email: your password stays the same.',
  ].join('\n');
  const url = escapeHtml(resetUrl);
  const html = [
    '<p>Someone asked to reset the password of your SupplyChainX account.</p>',
    `<p><a href="${url}">Choose a new password</a></p>`,
    `<p>Or paste this link into your browser:<br>${url}</p>`,
    `<p>The link works once and expires at ${escapeHtml(expiry)}.</p>`,
    '<p>If you did not ask for this, ignore this email: your password stays the same.</p>',
  ].join('\n');
  return { subject: 'Reset your SupplyChainX password', text, html };
}

/**
 * A transport error may quote the message it failed to send, so only its code is kept.
 * @param {unknown} err
 */
function deliveryError(err) {
  const code = /** @type {{ code?: unknown } | null} */ (err)?.code;
  const safe = typeof code === 'string' && SAFE_CODE.test(code);
  return new Error(safe ? `SMTP delivery failed (${code})` : 'SMTP delivery failed');
}

/**
 * @param {{ transport: MailTransport, from: string }} params
 * @returns {PasswordResetDelivery}
 */
export function createSmtpPasswordResetDelivery({ transport, from }) {
  return {
    async deliver(message) {
      try {
        await transport.sendMail({ from, to: message.email, ...buildResetEmail(message) });
      } catch (err) {
        throw deliveryError(err);
      }
    },
  };
}

/**
 * SMTP when SMTP_HOST is set (validated at startup by loadConfig), otherwise the logging delivery.
 * @param {AppConfig} config
 * @param {LoggerLike | null} logger
 * @param {{ createTransport?: (settings: SmtpSettings) => MailTransport }} [deps]
 * @returns {PasswordResetDelivery}
 */
export function createPasswordResetDelivery(
  config,
  logger,
  { createTransport = createSmtpTransport } = {}
) {
  if (!config.SMTP_HOST) return createLoggingPasswordResetDelivery(logger);
  /** @type {SmtpSettings} */
  const settings = { host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE };
  if (config.SMTP_USER) settings.auth = { user: config.SMTP_USER, pass: config.SMTP_PASSWORD };
  return createSmtpPasswordResetDelivery({
    transport: createTransport(settings),
    from: config.SMTP_FROM,
  });
}
