// Purpose: A1. Password reset end to end through the SMTP delivery: one email with a working link per request, following it resets the password and ends every session; a failed delivery still answers 202, is logged without the link, and is counted.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createSmtpPasswordResetDelivery } from '../../src/modules/auth/smtpPasswordResetDelivery.js';
import { metricsRegistry } from '../../src/observability/metrics.js';

const PASSWORD = 'StrongPassword123!';
const NEW_PASSWORD = 'EvenStrongerPassword456!';
const FAILURES_METRIC = 'supplychainx_password_reset_delivery_failures_total';

/** @type {string[]} */
let logLines;

/** @param {{ sendMail: (mail: any) => Promise<unknown> }} transport */
function buildApp(transport) {
  logLines = [];
  const logger = pino({ level: 'trace' }, { write: (line) => logLines.push(String(line)) });
  return createApp({
    config: loadConfig(process.env),
    authRateLimitMax: 1000,
    logger: /** @type {any} */ (logger),
    passwordResetDelivery: createSmtpPasswordResetDelivery({
      transport,
      from: 'SupplyChainX <no-reply@supplychainx.test>',
    }),
  });
}

/**
 * @param {import('express').Express} app
 * @param {string} email
 * @param {string} password
 */
async function loginCookie(app, email, password) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { status: res.status, cookie: String(res.headers['set-cookie']?.[0] ?? '').split(';')[0] };
}

/** @param {import('express').Express} app */
async function registerUser(app) {
  const email = `smtp-${crypto.randomUUID()}@test.dev`;
  await request(app)
    .post('/api/v1/auth/register')
    .send({ orgName: `Smtp ${crypto.randomUUID()}`, name: 'Owner', email, password: PASSWORD });
  return email;
}

const failureCount = async () =>
  (await metricsRegistry.getSingleMetric(FAILURES_METRIC)?.get())?.values[0]?.value ?? 0;

describe('password reset through SMTP (A1)', () => {
  /** @type {Array<{ to: Array<{ address: string }>, text: string, html: string, subject: string }>} */
  let sent;
  /** @type {import('express').Express} */
  let app;

  beforeEach(() => {
    sent = [];
    // Real nodemailer composes the message; the JSON transport stands in for the network.
    const json = nodemailer.createTransport({ jsonTransport: true });
    app = buildApp({
      sendMail: async (mail) => {
        const info = await json.sendMail(mail);
        sent.push(JSON.parse(String(info.message)));
        return info;
      },
    });
  });

  it('one request sends exactly one email whose link resets the password and ends every session', async () => {
    const email = await registerUser(app);
    const sessionA = await loginCookie(app, email, PASSWORD);
    const sessionB = await loginCookie(app, email, PASSWORD);

    const res = await request(app).post('/api/v1/auth/password-reset/request').send({ email });
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(1);

    const mail = sent[0];
    expect(mail?.to.map((t) => t.address)).toEqual([email]);
    const link = /(http\S+\/reset-password#token=\S+)/.exec(mail?.text ?? '')?.[1] ?? '';
    expect(link.startsWith(`${process.env.CORS_ORIGIN}/reset-password#token=`)).toBe(true);
    expect(mail?.html).toContain(`href="${link}"`);
    expect(mail?.text).toMatch(/expires/i);

    const token = decodeURIComponent(link.split('#token=')[1] ?? '');
    const confirm = await request(app)
      .post('/api/v1/auth/password-reset/confirm')
      .send({ token, password: NEW_PASSWORD });
    expect(confirm.status).toBe(200);

    for (const session of [sessionA, sessionB]) {
      const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', session.cookie);
      expect(refresh.status).toBe(401);
    }
    expect((await loginCookie(app, email, PASSWORD)).status).toBe(401);
    expect((await loginCookie(app, email, NEW_PASSWORD)).status).toBe(200);
    expect(logLines.filter((line) => line.includes(token))).toEqual([]);
  });

  it('an unknown address answers the same and sends nothing', async () => {
    const res = await request(app)
      .post('/api/v1/auth/password-reset/request')
      .send({ email: `nobody-${crypto.randomUUID()}@test.dev` });
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ accepted: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
  });
});

describe('a failed SMTP delivery (A1)', () => {
  it('still answers 202, logs the failure without the link, and counts it', async () => {
    /** @type {string[]} */
    const attempted = [];
    const failing = buildApp({
      sendMail: async (mail) => {
        attempted.push(String(mail.text));
        throw Object.assign(new Error(`421 refused: ${mail.text}`), { code: 'ECONNECTION' });
      },
    });
    const email = await registerUser(failing);
    const before = await failureCount();

    const known = await request(failing)
      .post('/api/v1/auth/password-reset/request')
      .send({ email });
    const unknown = await request(failing)
      .post('/api/v1/auth/password-reset/request')
      .send({ email: `nobody-${crypto.randomUUID()}@test.dev` });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(unknown.body.data).toEqual(known.body.data);

    await vi.waitFor(async () => expect(await failureCount()).toBe(before + 1));
    expect(attempted).toHaveLength(1);
    const failureLines = logLines.filter((l) => l.includes('Password reset delivery failed'));
    expect(failureLines).toHaveLength(1);
    expect(failureLines[0]).toContain('ECONNECTION');
    expect(logLines.filter((l) => l.includes('#token=') || l.includes('reset-password'))).toEqual(
      []
    );
  });
});
