// Purpose: Process start-up plumbing: .env loading, runtime config, the Mongo connect/disconnect lifecycle and readiness, and what the access log records.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDbReady, connectDb, disconnectDb } from '../../src/config/db.js';
import { loadEnvFileIfPresent, loadRuntimeConfig } from '../../src/config/env.js';
import { createRequestLogger } from '../../src/middleware/requestLogger.js';

const created = [];
afterEach(() => {
  for (const key of created.splice(0)) delete process.env[key];
});

/** @param {string} body */
function dirWithEnv(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scx-env-'));
  const child = path.join(dir, 'child');
  fs.mkdirSync(child);
  fs.writeFileSync(path.join(dir, '.env'), body);
  return { dir, child };
}

describe('loadEnvFileIfPresent', () => {
  it('loads .env from the working directory, or else its parent', () => {
    const key = `SCX_ENV_PROBE_${Date.now()}`;
    created.push(key);
    const { dir, child } = dirWithEnv(`${key}=from-parent\n`);
    loadEnvFileIfPresent(child);
    expect(process.env[key]).toBe('from-parent');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('never overrides a variable that is already set', () => {
    const key = `SCX_ENV_KEEP_${Date.now()}`;
    created.push(key);
    process.env[key] = 'already-set';
    const { dir } = dirWithEnv(`${key}=from-file\n`);
    loadEnvFileIfPresent(dir);
    expect(process.env[key]).toBe('already-set');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('does nothing when there is no .env', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scx-noenv-'));
    expect(() => loadEnvFileIfPresent(path.join(dir))).not.toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('loadRuntimeConfig validates the process environment', () => {
    const config = loadRuntimeConfig();
    expect(config.NODE_ENV).toBe('test');
    expect(config.MONGO_URI).toBe(process.env['MONGO_URI']);
  });
});

describe('Mongo lifecycle', () => {
  it('readiness fails while disconnected and recovers after reconnecting', async () => {
    const uri = String(process.env['MONGO_URI']);
    await expect(checkDbReady()).resolves.toEqual({ db: 'up' });
    await disconnectDb();
    try {
      await expect(checkDbReady()).rejects.toThrow('MongoDB not connected');
    } finally {
      const connection = await connectDb(uri);
      expect(connection.readyState).toBe(1);
    }
    await expect(checkDbReady()).resolves.toEqual({ db: 'up' });
  });
});

describe('access log', () => {
  it('records request id, method, url and status for each request', async () => {
    /** @type {any[]} */
    const lines = [];
    const sink = new Writable({
      write(chunk, _enc, done) {
        lines.push(JSON.parse(String(chunk)));
        done();
      },
    });
    const app = express();
    app.use((req, _res, next) => {
      /** @type {any} */ (req).id = 'req-abc-123';
      next();
    });
    app.use(createRequestLogger(pino({ level: 'info' }, sink)));
    app.get('/thing', (_req, res) => res.status(201).json({ ok: true }));

    await request(app).get('/thing?x=1');
    const entry = lines.find((l) => l.req?.url === '/thing?x=1');
    expect(entry).toMatchObject({
      requestId: 'req-abc-123',
      req: { id: 'req-abc-123', method: 'GET', url: '/thing?x=1' },
      res: { statusCode: 201 },
    });
    expect(Object.keys(entry.res)).toEqual(['statusCode']); // no response headers leak into logs
  });
});
