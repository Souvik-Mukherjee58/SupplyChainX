// Purpose: F6 (client side, ADR-037). Refreshes from different tabs must not race: the refresh request runs inside a browser-wide Web Lock, so a second tab waits and then refreshes with the cookie the first tab just received.
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
} from '../../src/api/client.js';
import { server } from '../setup.js';

/** A minimal LockManager: grants one holder per name at a time, in request order. */
function fakeLockManager() {
  /** @type {string[]} */
  const log = [];
  let tail = Promise.resolve();
  return {
    log,
    request: vi.fn((/** @type {string} */ name, /** @type {() => Promise<unknown>} */ callback) => {
      const run = tail.then(async () => {
        log.push(`acquire ${name}`);
        try {
          return await callback();
        } finally {
          log.push(`release ${name}`);
        }
      });
      tail = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('refresh is serialised across tabs (F6)', () => {
  it('runs the refresh request inside the shared lock', async () => {
    const locks = fakeLockManager();
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks });
    server.use(
      http.post(`${API_BASE}/auth/refresh`, () => {
        locks.log.push('fetch');
        return HttpResponse.json({
          success: true,
          data: { accessToken: 'tok-1' },
          error: null,
          meta: {},
        });
      })
    );
    await expect(refreshAccessToken()).resolves.toBe('tok-1');
    expect(locks.request).toHaveBeenCalledWith('supplychainx-auth-refresh', expect.any(Function));
    expect(locks.log).toEqual([
      'acquire supplychainx-auth-refresh',
      'fetch',
      'release supplychainx-auth-refresh',
    ]);
    expect(getAccessToken()).toBe('tok-1');
  });

  it('a second refresh (as from another tab) starts only after the first released the lock', async () => {
    const locks = fakeLockManager();
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks });
    let n = 0;
    server.use(
      http.post(`${API_BASE}/auth/refresh`, async () => {
        n += 1;
        locks.log.push(`fetch ${n}`);
        await new Promise((r) => setTimeout(r, 20));
        return HttpResponse.json({
          success: true,
          data: { accessToken: `tok-${n}` },
          error: null,
          meta: {},
        });
      })
    );
    const first = refreshAccessToken();
    await first;
    const second = refreshAccessToken();
    await second;
    expect(locks.log).toEqual([
      'acquire supplychainx-auth-refresh',
      'fetch 1',
      'release supplychainx-auth-refresh',
      'acquire supplychainx-auth-refresh',
      'fetch 2',
      'release supplychainx-auth-refresh',
    ]);
  });

  it('without the Web Locks API it still refreshes (one request per tab, as before)', async () => {
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks: undefined });
    server.use(
      http.post(`${API_BASE}/auth/refresh`, () =>
        HttpResponse.json({ success: true, data: { accessToken: 'tok-x' }, error: null, meta: {} })
      )
    );
    await expect(refreshAccessToken()).resolves.toBe('tok-x');
  });
});
