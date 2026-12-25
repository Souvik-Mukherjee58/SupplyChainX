// Purpose: J5 / audit-1 F32. A client X-Request-Id is kept only when it looks like a correlation id (1 to 64 letters, digits, '.', '_', ':' or '-'); anything else (too long, spaces, quotes, control characters) is replaced with a server-made UUID before it reaches logs, audit rows or the ML service.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('X-Request-Id format (F32)', () => {
  it('keeps well-formed ids and replaces the rest', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const idOf = async (/** @type {string} */ sent) =>
      (await request(app).get('/health').set('X-Request-Id', sent)).headers['x-request-id'];
    expect(await idOf('trace-chain-999')).toBe('trace-chain-999');
    expect(await idOf('svc.gw:4f2_a-1')).toBe('svc.gw:4f2_a-1');
    for (const bad of ['x'.repeat(65), 'has space', 'quote"d', '<script>', 'semi;colon']) {
      expect(await idOf(bad)).toMatch(UUID);
    }
  });
});
