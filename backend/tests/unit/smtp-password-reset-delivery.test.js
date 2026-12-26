// Purpose: A1. The SMTP password-reset delivery: one message with the link and the expiry in plain text and HTML, a transport failure that rejects without the link, and the choice of delivery from the SMTP configuration.
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createSmtpTransport } from '../../src/integrations/smtpTransport.js';
import {
  createPasswordResetDelivery,
  createSmtpPasswordResetDelivery,
} from '../../src/modules/auth/smtpPasswordResetDelivery.js';

const BASE_ENV = {
  MONGO_URI: 'mongodb://localhost:27017/x',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  ML_INTERNAL_TOKEN: 'ml-token-123',
};
const RESET_URL = 'https://app.test/reset-password#token=SECRET-TOKEN&x=<b>';
const EXPIRES_AT = new Date('2026-12-24T10:00:00Z');
const message = {
  userId: 'u1',
  email: 'user@test.dev',
  resetUrl: RESET_URL,
  expiresAt: EXPIRES_AT,
};

/** @param {(mail: any) => Promise<unknown>} sendMail */
const fakeTransport = (sendMail) => ({ sendMail: vi.fn(sendMail) });

describe('SMTP password reset delivery (A1)', () => {
  it('sends one message to the user with the link and the expiry, as text and as HTML', async () => {
    const transport = fakeTransport(async () => ({ messageId: 'm1' }));
    const delivery = createSmtpPasswordResetDelivery({
      transport,
      from: 'App <no-reply@app.test>',
    });
    await delivery.deliver(message);

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const mail = transport.sendMail.mock.calls[0]?.[0];
    expect(mail.to).toBe('user@test.dev');
    expect(mail.from).toBe('App <no-reply@app.test>');
    expect(mail.subject).toMatch(/reset/i);
    expect(mail.text).toContain(RESET_URL);
    expect(mail.text).toContain(EXPIRES_AT.toUTCString());
    // The HTML carries the same link, escaped, and the same expiry.
    expect(mail.html).toContain(
      'href="https://app.test/reset-password#token=SECRET-TOKEN&amp;x=&lt;b&gt;"'
    );
    expect(mail.html).not.toContain('<b>');
    expect(mail.html).toContain(EXPIRES_AT.toUTCString());
  });

  it('a transport failure rejects with an error that carries the SMTP code but not the link', async () => {
    const transport = fakeTransport(async (mail) => {
      throw Object.assign(new Error(`could not send ${mail.text}`), { code: 'ECONNECTION' });
    });
    const delivery = createSmtpPasswordResetDelivery({ transport, from: 'no-reply@app.test' });
    const err = await delivery.deliver(message).then(
      () => null,
      (e) => e
    );
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('SMTP delivery failed (ECONNECTION)');
    expect(JSON.stringify({ m: err.message, s: err.stack })).not.toContain('SECRET-TOKEN');
  });

  it('a failure without a usable code still rejects without the link', async () => {
    const transport = fakeTransport(async () => {
      throw Object.assign(new Error(RESET_URL), { code: `bad ${RESET_URL}` });
    });
    const delivery = createSmtpPasswordResetDelivery({ transport, from: 'no-reply@app.test' });
    await expect(delivery.deliver(message)).rejects.toThrow(/^SMTP delivery failed$/);
  });
});

describe('choosing the password reset delivery from config (A1)', () => {
  it('without SMTP_HOST keeps the logging delivery and builds no transport', async () => {
    const createTransport = vi.fn();
    const info = vi.fn();
    const delivery = createPasswordResetDelivery(
      loadConfig(BASE_ENV),
      /** @type {any} */ ({ info }),
      {
        createTransport,
      }
    );
    await delivery.deliver(message);
    expect(createTransport).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(info.mock.calls)).not.toContain('SECRET-TOKEN');
  });

  it('with SMTP_HOST builds the transport from the SMTP settings and sends through it', async () => {
    const sendMail = vi.fn(async () => ({}));
    const createTransport = vi.fn(() => ({ sendMail }));
    const config = loadConfig({
      ...BASE_ENV,
      SMTP_HOST: 'smtp.app.test',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_FROM: 'no-reply@app.test',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'mailer-secret',
    });
    const delivery = createPasswordResetDelivery(config, null, { createTransport });
    await delivery.deliver(message);
    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.app.test',
      port: 465,
      secure: true,
      auth: { user: 'mailer', pass: 'mailer-secret' },
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('without credentials the transport gets no auth (a local relay such as Mailpit)', () => {
    const createTransport = vi.fn(() => ({ sendMail: vi.fn() }));
    const config = loadConfig({
      ...BASE_ENV,
      SMTP_HOST: 'mailpit',
      SMTP_PORT: '1025',
      SMTP_FROM: 'no-reply@supplychainx.local',
    });
    createPasswordResetDelivery(config, null, { createTransport });
    expect(createTransport).toHaveBeenCalledWith({ host: 'mailpit', port: 1025, secure: false });
  });
});

describe('SMTP configuration is validated at startup (A1)', () => {
  it('defaults: no SMTP host, port 587, not secure', () => {
    const config = loadConfig(BASE_ENV);
    expect(config.SMTP_HOST).toBe('');
    expect(config.SMTP_PORT).toBe(587);
    expect(config.SMTP_SECURE).toBe(false);
  });

  it.each([
    [{ SMTP_HOST: 'smtp.app.test' }, /SMTP_FROM/],
    [{ SMTP_HOST: 'smtp.app.test', SMTP_FROM: 'not-an-address' }, /SMTP_FROM/],
    [{ SMTP_HOST: 'smtp.app.test', SMTP_FROM: 'a@b.test', SMTP_USER: 'u' }, /SMTP_PASSWORD/],
    [{ SMTP_HOST: 'smtp.app.test', SMTP_FROM: 'a@b.test', SMTP_PASSWORD: 'p' }, /SMTP_USER/],
    [{ SMTP_HOST: 'smtp.app.test', SMTP_FROM: 'a@b.test', SMTP_PORT: '70000' }, /SMTP_PORT/],
    [{ SMTP_HOST: 'smtp.app.test', SMTP_FROM: 'a@b.test', SMTP_SECURE: 'yes' }, /SMTP_SECURE/],
    [{ SMTP_FROM: 'a@b.test' }, /SMTP_HOST/],
  ])('refuses an incomplete or invalid SMTP setup %o', (smtp, problem) => {
    expect(() => loadConfig({ ...BASE_ENV, ...smtp })).toThrow(problem);
  });

  it('accepts a display name around the from address', () => {
    const config = loadConfig({
      ...BASE_ENV,
      SMTP_HOST: 'smtp.app.test',
      SMTP_FROM: 'SupplyChainX <no-reply@app.test>',
    });
    expect(config.SMTP_FROM).toBe('SupplyChainX <no-reply@app.test>');
  });
});

describe('the SMTP transport (A1)', () => {
  /** @param {import('../../src/integrations/smtpTransport.js').SmtpSettings} settings */
  const optionsOf = (settings) =>
    /** @type {any} */ (createSmtpTransport(settings)).transporter.options;

  it('requires STARTTLS when it logs in without TLS from the first byte', () => {
    const options = optionsOf({
      host: 'smtp.app.test',
      port: 587,
      secure: false,
      auth: { user: 'u', pass: 'p' },
    });
    expect(options.requireTLS).toBe(true);
    expect(options.auth).toEqual({ user: 'u', pass: 'p' });
  });

  it('does not require STARTTLS on implicit TLS, or for an unauthenticated local relay', () => {
    expect(
      optionsOf({ host: 'smtp.app.test', port: 465, secure: true, auth: { user: 'u', pass: 'p' } })
        .requireTLS
    ).toBe(false);
    const relay = optionsOf({ host: 'mailpit', port: 1025, secure: false });
    expect(relay.requireTLS).toBe(false);
    expect(relay.auth).toBeUndefined();
  });
});
