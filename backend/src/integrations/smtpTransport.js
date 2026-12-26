// Purpose: The one place nodemailer is used: builds an SMTP transport from plain settings, so the delivery code depends only on a `sendMail` port and tests pass a fake.
// @ts-check
import nodemailer from 'nodemailer';

/**
 * @typedef {object} MailMessage
 * @property {string} from
 * @property {string} to
 * @property {string} subject
 * @property {string} text
 * @property {string} html
 */

/**
 * @typedef {object} MailTransport
 * @property {(mail: MailMessage) => Promise<unknown>} sendMail
 */

/**
 * @typedef {object} SmtpSettings
 * @property {string} host
 * @property {number} port
 * @property {boolean} secure true: TLS from the first byte (port 465); false: STARTTLS (required when logging in)
 * @property {{ user: string, pass: string }} [auth]
 */

/**
 * @param {SmtpSettings} settings
 * @returns {MailTransport}
 */
export function createSmtpTransport({ host, port, secure, auth }) {
  return nodemailer.createTransport({
    host,
    port,
    secure,
    // Credentials never cross the wire in clear: with a login and no TLS from the first byte,
    // STARTTLS is required, and the send fails if the server does not offer it. Only an
    // unauthenticated local relay (Mailpit in Compose) is spoken to in plain text.
    requireTLS: !secure && auth !== undefined,
    ...(auth ? { auth } : {}),
  });
}
