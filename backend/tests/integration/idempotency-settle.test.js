// Purpose: Review R1 and R2 of the H2 Idempotency-Key leases. A client that disconnects mid-request does not free the key while the request can still commit, and a request whose completed record could not be stored at first keeps trying in the background: in both cases a retry with the same key replays the result instead of running the work again.
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { idempotencyKeyMiddleware } from '../../src/middleware/idempotencyKey.js';
import { idempotencyStore } from '../../src/middleware/idempotencyStore.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const USER = {
  orgId: String(new mongoose.Types.ObjectId()),
  userId: String(new mongoose.Types.ObjectId()),
};

/** An app whose handler counts runs and waits for `gate` before answering. */
function appWith(/** @type {{ gate?: Promise<void> }} */ opts = {}) {
  const state = { runs: 0 };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    /** @type {any} */ (req).user = USER;
    next();
  });
  app.post('/things', idempotencyKeyMiddleware(), async (_req, res) => {
    state.runs += 1;
    await opts.gate;
    res.status(201).json({ id: state.runs });
  });
  return { app, state };
}

/** @param {http.Server} server @param {string} key @returns {Promise<{ status: number, body: string, headers: http.IncomingHttpHeaders }>} */
function post(server, key, { abortAfterMs = 0 } = {}) {
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/things',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      }
    );
    req.on('error', (err) =>
      abortAfterMs ? resolve({ status: 0, body: '', headers: {} }) : reject(err)
    );
    req.end('{"a":1}');
    if (abortAfterMs) setTimeout(() => req.destroy(), abortAfterMs);
  });
}

/** @param {express.Express} app */
const listen = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });

/** @param {() => Promise<boolean>} check */
async function eventually(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

const statusOf = async (/** @type {string} */ key) =>
  (await idempotencyStore.find({ ...USER, key, method: 'POST', path: '/things' }))?.status;

describe('Idempotency-Key settling (review R1, R2)', () => {
  it('a client that disconnects does not free the key: the retry replays, the work runs once', async () => {
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => (release = () => r(undefined)));
    const { app, state } = appWith({ gate });
    const server = /** @type {http.Server} */ (await listen(app));
    try {
      const key = `r1-${crypto.randomUUID()}`;
      await post(server, key, { abortAfterMs: 100 });
      // The request is still running after the client left; its key stays taken.
      const early = await post(server, key);
      expect(early.status).toBe(409);
      release();
      expect(await eventually(async () => (await statusOf(key)) === 'COMPLETED')).toBe(true);
      const retry = await post(server, key);
      expect(retry.status).toBe(201);
      expect(retry.headers['x-idempotency-replayed']).toBe('true');
      expect(state.runs).toBe(1);
    } finally {
      server.close();
    }
  });

  it('a completed record that could not be stored at first is stored later, and the retry replays', async () => {
    const complete = idempotencyStore.complete.bind(idempotencyStore);
    let failures = 2;
    vi.spyOn(idempotencyStore, 'complete').mockImplementation(async (args) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('db blip');
      }
      return complete(args);
    });
    const { app, state } = appWith();
    const server = /** @type {http.Server} */ (await listen(app));
    try {
      const key = `r2-${crypto.randomUUID()}`;
      const first = await post(server, key);
      expect(first.status).toBe(201);
      expect(await eventually(async () => (await statusOf(key)) === 'COMPLETED')).toBe(true);
      const retry = await post(server, key);
      expect(retry.headers['x-idempotency-replayed']).toBe('true');
      expect(state.runs).toBe(1);
    } finally {
      server.close();
    }
  });
});
