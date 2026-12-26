// Purpose: A2 (client side, ADR-055). A refresh whose reply is lost in transit (a network error, no response) is retried once inside the same cross-tab lock, so the server's grace window keeps the user signed in; a second loss gives up.
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
} from '../../src/api/client.js';
import { server } from '../setup.js';

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('a lost refresh reply (A2)', () => {
  it('is retried once, inside one hold of the refresh lock', async () => {
    const request = vi.fn((/** @type {string} */ _name, /** @type {() => Promise<unknown>} */ cb) =>
      cb()
    );
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks: { request } });
    let calls = 0;
    server.use(
      http.post(`${API_BASE}/auth/refresh`, () => {
        calls += 1;
        if (calls === 1) return HttpResponse.error();
        return HttpResponse.json({
          success: true,
          data: { accessToken: 'tok-retry' },
          error: null,
          meta: {},
        });
      })
    );
    await expect(refreshAccessToken()).resolves.toBe('tok-retry');
    expect(calls).toBe(2);
    expect(request).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBe('tok-retry');
  });

  it('gives up after the second network error', async () => {
    let calls = 0;
    server.use(
      http.post(`${API_BASE}/auth/refresh`, () => {
        calls += 1;
        return HttpResponse.error();
      })
    );
    await expect(refreshAccessToken()).rejects.toBeInstanceOf(TypeError);
    expect(calls).toBe(2);
  });

  it('does not retry an answer the server gave, such as reuse detection', async () => {
    let calls = 0;
    server.use(
      http.post(`${API_BASE}/auth/refresh`, () => {
        calls += 1;
        return HttpResponse.json(
          { success: false, error: { code: 'TOKEN_REUSE_DETECTED', message: 'Reuse' } },
          { status: 401 }
        );
      })
    );
    await expect(refreshAccessToken()).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(calls).toBe(1);
  });
});
