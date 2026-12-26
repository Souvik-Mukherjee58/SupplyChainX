// Purpose: A3. Login does the same password work whether or not the account exists: unknown, inactive and wrong-password logins each run exactly one bcrypt comparison, against a hash of the same cost, and answer the same error.
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { User } from '../../src/modules/auth/model.js';

const PASSWORD = 'StrongPassword123!';

/** @type {import('express').Express} */
let app;
/** @type {import('vitest').MockInstance} */
let compare;

beforeEach(() => {
  app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function registerUser() {
  const email = `timing-${crypto.randomUUID()}@test.dev`;
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ orgName: `Timing ${crypto.randomUUID()}`, name: 'Owner', email, password: PASSWORD });
  expect(res.status).toBe(201);
  const user = await User.findOne({ email }).lean();
  return { email, passwordHash: String(user?.passwordHash) };
}

/** @param {string} email @param {string} password */
async function loginCounting(email, password) {
  compare = vi.spyOn(bcrypt, 'compare');
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { res, calls: compare.mock.calls.map((c) => ({ password: c[0], hash: String(c[1]) })) };
}

describe('login timing does not reveal accounts (A3)', () => {
  it('unknown, inactive and wrong-password logins each run one comparison and answer the same', async () => {
    const real = await registerUser();
    const inactive = await registerUser();
    await User.updateOne({ email: inactive.email }, { $set: { isActive: false } });

    const unknown = await loginCounting(`nobody-${crypto.randomUUID()}@test.dev`, PASSWORD);
    vi.restoreAllMocks();
    const disabled = await loginCounting(inactive.email, PASSWORD);
    vi.restoreAllMocks();
    const wrong = await loginCounting(real.email, 'WrongPassword999!');

    for (const attempt of [unknown, disabled, wrong]) {
      expect(attempt.res.status).toBe(401);
      expect(attempt.res.body.error).toEqual(wrong.res.body.error);
      expect(attempt.calls).toHaveLength(1);
    }
    expect(wrong.res.body.error).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
    // Same work: every comparison is against a hash of the cost real hashes use.
    const realCost = bcrypt.getRounds(real.passwordHash);
    for (const attempt of [unknown, disabled, wrong]) {
      expect(bcrypt.getRounds(attempt.calls[0]?.hash ?? '')).toBe(realCost);
    }
    // An inactive account is compared against the dummy too, never its own hash, so a correct
    // password for a disabled account cannot be told apart either.
    expect(disabled.calls[0]?.hash).not.toBe(inactive.passwordHash);
    expect(disabled.calls[0]?.hash).toBe(unknown.calls[0]?.hash);
  });

  it('a correct login still runs exactly one comparison and succeeds', async () => {
    const real = await registerUser();
    const ok = await loginCounting(real.email, PASSWORD);
    expect(ok.res.status).toBe(200);
    expect(ok.calls).toHaveLength(1);
    expect(ok.calls[0]?.hash).toBe(real.passwordHash);
  });

  it('the dummy hash is made once, not per request', async () => {
    const first = await loginCounting(`a-${crypto.randomUUID()}@test.dev`, PASSWORD);
    vi.restoreAllMocks();
    const hash = vi.spyOn(bcrypt, 'hash');
    const second = await loginCounting(`b-${crypto.randomUUID()}@test.dev`, PASSWORD);
    expect(hash).not.toHaveBeenCalled();
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]?.hash).toBe(first.calls[0]?.hash);
  });
});
