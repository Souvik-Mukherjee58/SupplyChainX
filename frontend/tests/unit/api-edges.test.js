// Purpose: Pin the API client's failure paths: refresh parsing, retry-once, opt-outs for auth calls, timers and signals, and envelope checks.
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMeRequest, loginRequest, logoutRequest } from '../../src/api/auth.js';
import {
  apiFetchRaw,
  apiRequest,
  apiUploadFile,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  setOnAuthFailure,
} from '../../src/api/client.js';
import { createLinkedSignal, parseApiJson } from '../../src/api/http.js';
import { server } from '../setup.js';

const API = 'http://localhost:4000/api/v1';
const okBody = (/** @type {unknown} */ data) => ({ success: true, data, error: null, meta: {} });
const fail = (/** @type {number} */ status, /** @type {unknown} */ body) =>
  HttpResponse.json(body, { status });

afterEach(() => {
  setAccessToken(null);
  setOnAuthFailure(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Count refresh calls and answer them with `respond`. */
function onRefresh(/** @type {() => Response} */ respond) {
  const calls = { n: 0 };
  server.use(
    http.post(`${API}/auth/refresh`, () => {
      calls.n += 1;
      return respond();
    })
  );
  return calls;
}

describe('refreshAccessToken failure parsing', () => {
  it('rejects a 200 whose envelope is not a success, and clears the token', async () => {
    setAccessToken('old');
    onRefresh(() => HttpResponse.json({ success: false, data: null }));
    await expect(refreshAccessToken()).rejects.toMatchObject({
      status: 200,
      code: 'UNAUTHORIZED',
      message: 'Session expired',
    });
    expect(getAccessToken()).toBeNull();
  });

  it('uses fallbacks for a non-JSON or error-less failure body', async () => {
    onRefresh(() => new HttpResponse('gateway down', { status: 502 }));
    await expect(refreshAccessToken()).rejects.toMatchObject({
      status: 502,
      code: 'UNAUTHORIZED',
      message: 'Session expired',
    });
    onRefresh(() => fail(401, { success: false }));
    await expect(refreshAccessToken()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('passes the server error code and message through', async () => {
    onRefresh(() =>
      fail(401, { success: false, error: { code: 'REFRESH_REUSED', message: 'Token reuse' } })
    );
    await expect(refreshAccessToken()).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
      message: 'Token reuse',
    });
  });
});

describe('401 handling', () => {
  it('refreshes once and retries once; a second 401 is returned, not looped', async () => {
    const refresh = onRefresh(() => HttpResponse.json(okBody({ accessToken: 'new' })));
    let hits = 0;
    server.use(
      http.get(`${API}/stubborn`, () => {
        hits += 1;
        return fail(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'no' } });
      })
    );
    await expect(apiRequest('/stubborn')).rejects.toMatchObject({ status: 401 });
    expect(refresh.n).toBe(1);
    expect(hits).toBe(2);
  });

  it('a failed refresh without a callback rethrows the refresh error', async () => {
    onRefresh(() =>
      fail(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'gone' } })
    );
    server.use(http.get(`${API}/private`, () => fail(401, { success: false })));
    await expect(apiRequest('/private')).rejects.toMatchObject({ message: 'gone' });
  });

  it.each([
    ['fetchMeRequest', () => fetchMeRequest(), 'get', '/auth/me'],
    ['loginRequest', () => loginRequest({ email: 'a@b.c', password: 'x' }), 'post', '/auth/login'],
    ['logoutRequest', () => logoutRequest(), 'post', '/auth/logout'],
  ])('%s never triggers a refresh on 401', async (_name, call, method, path) => {
    const refresh = onRefresh(() => HttpResponse.json(okBody({ accessToken: 'new' })));
    server.use(
      http[/** @type {'get' | 'post'} */ (method)](`${API}${path}`, () =>
        fail(401, { success: false, error: { code: 'INVALID_CREDENTIALS', message: 'bad' } })
      )
    );
    await expect(call()).rejects.toMatchObject({ status: 401 });
    expect(refresh.n).toBe(0);
  });

  it('uploads and raw downloads do refresh and retry on 401', async () => {
    setAccessToken('stale');
    onRefresh(() => HttpResponse.json(okBody({ accessToken: 'fresh' })));
    /** @type {string[]} */
    const uploadAuth = [];
    server.use(
      http.post(`${API}/docs`, ({ request }) => {
        uploadAuth.push(String(request.headers.get('authorization')));
        return uploadAuth.length === 1
          ? fail(401, { success: false })
          : HttpResponse.json(okBody({ ok: true }));
      })
    );
    const up = await apiUploadFile('/docs', { file: new File(['x'], 'a.pdf') });
    expect(up.data).toEqual({ ok: true });
    expect(uploadAuth).toEqual(['Bearer stale', 'Bearer fresh']);

    setAccessToken('stale');
    let rawHits = 0;
    server.use(
      http.get(`${API}/export`, () => {
        rawHits += 1;
        return rawHits === 1 ? fail(401, { success: false }) : new HttpResponse('a,b');
      })
    );
    const raw = await apiFetchRaw('/export');
    expect(await raw.text()).toBe('a,b');
  });

  it('upload and raw honour skipAuthRetry and the caller signal', async () => {
    const refresh = onRefresh(() => HttpResponse.json(okBody({ accessToken: 'n' })));
    server.use(
      http.post(`${API}/docs`, () => fail(401, { success: false })),
      http.get(`${API}/export`, () => fail(401, { success: false }))
    );
    await expect(
      apiUploadFile('/docs', { file: new File(['x'], 'a.pdf'), skipAuthRetry: true })
    ).rejects.toMatchObject({ status: 401 });
    await expect(apiFetchRaw('/export', { skipAuthRetry: true })).rejects.toMatchObject({
      code: 'DOWNLOAD_FAILED',
      message: 'Download failed with status 401',
    });
    expect(refresh.n).toBe(0);

    const aborted = AbortSignal.abort();
    await expect(
      apiUploadFile('/docs', { file: new File(['x'], 'a.pdf'), signal: aborted })
    ).rejects.toThrow();
    await expect(apiFetchRaw('/export', { signal: aborted })).rejects.toThrow();
  });
});

describe('request shape', () => {
  it('raw GET sends the bearer token and no JSON content type', async () => {
    setAccessToken('tok');
    /** @type {Request | null} */
    let seen = null;
    server.use(
      http.get(`${API}/export`, ({ request }) => {
        seen = request;
        return new HttpResponse('ok');
      })
    );
    await apiFetchRaw('/export');
    expect(seen?.method).toBe('GET');
    expect(seen?.headers.get('authorization')).toBe('Bearer tok');
    expect(seen?.headers.get('content-type')).toBeNull();
  });

  it('an unnamed blob is appended as "document" with the default docType', async () => {
    server.use(http.post(`${API}/docs`, () => HttpResponse.json(okBody({}))));
    const append = vi.spyOn(FormData.prototype, 'append');
    const blob = new Blob(['x']);
    await apiUploadFile('/docs', { file: /** @type {File} */ (blob) });
    expect(append.mock.calls).toEqual([
      ['file', blob, 'document'],
      ['docType', 'compliance'],
    ]);
  });

  it('leaves no timer behind once a request settles', async () => {
    server.use(http.get(`${API}/fast`, () => HttpResponse.json(okBody(1))));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await apiRequest('/fast');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('createLinkedSignal', () => {
  it('a zero timeout never aborts', () => {
    vi.useFakeTimers();
    const linked = createLinkedSignal(undefined, 0);
    vi.advanceTimersByTime(60_000);
    expect(linked.signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('follows the external signal and stops following after cleanup', () => {
    const outer = new AbortController();
    const linked = createLinkedSignal(outer.signal, 0);
    outer.abort('stop');
    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe('stop');

    const outer2 = new AbortController();
    const linked2 = createLinkedSignal(outer2.signal, 0);
    linked2.cleanup();
    outer2.abort('late');
    expect(linked2.signal.aborted).toBe(false);
  });

  it('an already aborted external signal aborts immediately with its reason', () => {
    const linked = createLinkedSignal(AbortSignal.abort('already'), 1000);
    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe('already');
    linked.cleanup();
  });
});

describe('parseApiJson', () => {
  it('an HTTP error is an error even if the body claims success', async () => {
    const res = new Response(JSON.stringify(okBody(1)), { status: 500 });
    await expect(parseApiJson(res, 'REQUEST_FAILED', 'Request failed')).rejects.toMatchObject({
      status: 500,
      code: 'REQUEST_FAILED',
      message: 'Request failed (500)',
    });
  });
});
