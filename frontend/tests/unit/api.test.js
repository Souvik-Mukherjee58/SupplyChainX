import { http, HttpResponse, delay } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  acceptInviteRequest,
  fetchMeRequest,
  loginRequest,
  logoutRequest,
  registerRequest,
} from '../../src/api/auth.js';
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
const okBody = (data) => ({ success: true, data, error: null, meta: {} });

afterEach(() => {
  setAccessToken(null);
  setOnAuthFailure(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('token store', () => {
  it('keeps the access token in memory only and treats empty as none', () => {
    setAccessToken('abc');
    expect(getAccessToken()).toBe('abc');
    setAccessToken('');
    expect(getAccessToken()).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });
});

describe('apiRequest', () => {
  it('sends JSON with the bearer token and returns the success envelope', async () => {
    setAccessToken('tok-1');
    /** @type {Request | null} */
    let seen = null;
    server.use(
      http.post(`${API}/things`, async ({ request }) => {
        seen = request.clone();
        return HttpResponse.json(okBody({ id: 1 }));
      })
    );
    const res = await apiRequest('/things', {
      method: 'POST',
      body: { a: 1 },
      headers: { 'X-Extra': 'y' },
    });
    expect(res.data).toEqual({ id: 1 });
    expect(seen?.headers.get('authorization')).toBe('Bearer tok-1');
    expect(seen?.headers.get('content-type')).toBe('application/json');
    expect(seen?.headers.get('x-extra')).toBe('y');
    expect(await seen?.json()).toEqual({ a: 1 });
  });

  it('omits Content-Type and Authorization when there is no body or token', async () => {
    /** @type {Request | null} */
    let seen = null;
    server.use(
      http.get(`${API}/plain`, ({ request }) => {
        seen = request;
        return HttpResponse.json(okBody([]));
      })
    );
    await apiRequest('/plain');
    expect(seen?.headers.get('content-type')).toBeNull();
    expect(seen?.headers.get('authorization')).toBeNull();
  });

  it('turns an error envelope into an ApiError with status, code, message and details', async () => {
    server.use(
      http.get(`${API}/fail`, () =>
        HttpResponse.json(
          {
            success: false,
            data: null,
            error: { code: 'CONFLICT', message: 'Taken', details: { f: 1 } },
          },
          { status: 409 }
        )
      )
    );
    await expect(apiRequest('/fail')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'CONFLICT',
      message: 'Taken',
      details: { f: 1 },
    });
  });

  it('falls back to REQUEST_FAILED with the status when the body is not an envelope', async () => {
    server.use(http.get(`${API}/html`, () => new HttpResponse('<html>', { status: 502 })));
    await expect(apiRequest('/html')).rejects.toMatchObject({
      status: 502,
      code: 'REQUEST_FAILED',
      message: 'Request failed (502)',
      details: null,
    });
  });

  it('rejects a 200 whose envelope says success: false', async () => {
    server.use(
      http.get(`${API}/odd`, () => HttpResponse.json({ success: false, data: null, error: null }))
    );
    await expect(apiRequest('/odd')).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 200 });
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    setAccessToken('expired');
    let calls = 0;
    let refreshes = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshes += 1;
        return HttpResponse.json(okBody({ accessToken: 'fresh' }));
      }),
      http.get(`${API}/secure`, ({ request }) => {
        calls += 1;
        return request.headers.get('authorization') === 'Bearer fresh'
          ? HttpResponse.json(okBody('ok'))
          : HttpResponse.json(
              { success: false, error: { code: 'UNAUTHORIZED', message: 'x' } },
              { status: 401 }
            );
      })
    );
    const [a, b] = await Promise.all([apiRequest('/secure'), apiRequest('/secure')]);
    expect(a.data).toBe('ok');
    expect(b.data).toBe('ok');
    expect(refreshes).toBe(1);
    expect(calls).toBe(4);
    expect(getAccessToken()).toBe('fresh');
  });

  it('calls the auth-failure hook and clears the token when refresh fails', async () => {
    setAccessToken('expired');
    const onFail = vi.fn();
    setOnAuthFailure(onFail);
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'TOKEN_REUSE_DETECTED', message: 'Reuse' } },
          { status: 401 }
        )
      ),
      http.get(`${API}/secure`, () => HttpResponse.json({ success: false }, { status: 401 }))
    );
    await expect(apiRequest('/secure')).rejects.toMatchObject({
      code: 'TOKEN_REUSE_DETECTED',
      message: 'Reuse',
    });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('uses UNAUTHORIZED / Session expired when the refresh body is empty', async () => {
    server.use(http.post(`${API}/auth/refresh`, () => new HttpResponse(null, { status: 500 })));
    await expect(refreshAccessToken()).rejects.toMatchObject({
      status: 500,
      code: 'UNAUTHORIZED',
      message: 'Session expired',
    });
  });

  it.each(['/auth/login', '/auth/register'])('never refreshes for %s', async (path) => {
    let refreshes = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshes += 1;
        return HttpResponse.json(okBody({ accessToken: 'x' }));
      }),
      http.post(`${API}${path}`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Bad' } },
          { status: 401 }
        )
      )
    );
    await expect(apiRequest(path, { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(refreshes).toBe(0);
  });

  it('does not refresh when skipAuthRetry is set', async () => {
    let refreshes = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshes += 1;
        return HttpResponse.json(okBody({ accessToken: 'x' }));
      }),
      http.get(`${API}/me-ish`, () => HttpResponse.json({ success: false }, { status: 401 }))
    );
    await expect(apiRequest('/me-ish', { skipAuthRetry: true })).rejects.toMatchObject({
      status: 401,
    });
    expect(refreshes).toBe(0);
  });

  it('aborts after the timeout', async () => {
    server.use(
      http.get(`${API}/slow`, async () => {
        await delay(200);
        return HttpResponse.json(okBody(1));
      })
    );
    await expect(apiRequest('/slow', { timeoutMs: 20 })).rejects.toThrow();
  });

  it('honours an external abort signal', async () => {
    server.use(
      http.get(`${API}/slow2`, async () => {
        await delay(200);
        return HttpResponse.json(okBody(1));
      })
    );
    const controller = new AbortController();
    const pending = apiRequest('/slow2', { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});

describe('createLinkedSignal', () => {
  it('starts aborted when the external signal already is', () => {
    const external = new AbortController();
    external.abort('gone');
    const linked = createLinkedSignal(external.signal, 0);
    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe('gone');
    linked.cleanup();
  });

  it('follows a later external abort, and stops following after cleanup', () => {
    const external = new AbortController();
    const linked = createLinkedSignal(external.signal, 0);
    expect(linked.signal.aborted).toBe(false);
    external.abort('later');
    expect(linked.signal.reason).toBe('later');

    const other = new AbortController();
    const linked2 = createLinkedSignal(other.signal, 0);
    linked2.cleanup();
    other.abort();
    expect(linked2.signal.aborted).toBe(false);
  });

  it('times out with an AbortError and clears the timer on cleanup', () => {
    vi.useFakeTimers();
    const timed = createLinkedSignal(undefined, 50);
    vi.advanceTimersByTime(49);
    expect(timed.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(timed.signal.aborted).toBe(true);
    expect(timed.signal.reason).toMatchObject({ name: 'AbortError', message: 'Request timeout' });

    const cleared = createLinkedSignal(undefined, 50);
    cleared.cleanup();
    vi.advanceTimersByTime(100);
    expect(cleared.signal.aborted).toBe(false);
  });
});

describe('parseApiJson', () => {
  it('returns the envelope for an OK success body', async () => {
    const res = new Response(JSON.stringify(okBody(5)), { status: 200 });
    await expect(parseApiJson(res, 'REQUEST_FAILED', 'Request failed')).resolves.toMatchObject({
      data: 5,
    });
  });

  it('uses the server code but the fallback message when only a code is sent', async () => {
    const res = new Response(JSON.stringify({ success: false, error: { code: 'FORBIDDEN' } }), {
      status: 403,
    });
    await expect(parseApiJson(res, 'REQUEST_FAILED', 'Request failed')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Request failed (403)',
    });
  });
});

describe('upload and raw download', () => {
  it('uploads multipart form data with the doc type and file name', async () => {
    setAccessToken('tok-up');
    let raw = '';
    /** @type {Headers | null} */
    let headers = null;
    server.use(
      http.post(`${API}/suppliers/s1/documents`, async ({ request }) => {
        headers = request.headers;
        raw = await request.text();
        return HttpResponse.json(okBody({ ok: true }));
      })
    );
    const file = new File(['%PDF'], 'cert.pdf', { type: 'application/pdf' });
    // jsdom's File serialises as "blob", so check the name the client hands to FormData.
    const append = vi.spyOn(FormData.prototype, 'append');
    await apiUploadFile('/suppliers/s1/documents', { file, docType: 'iso' });
    expect(append).toHaveBeenCalledWith('file', file, 'cert.pdf');
    expect(raw).toContain('name="docType"');
    expect(raw).toContain('iso');
    expect(headers?.get('authorization')).toBe('Bearer tok-up');
    expect(headers?.get('content-type')).toMatch(/^multipart\/form-data/);
  });

  it('defaults the doc type to compliance and reports upload failures', async () => {
    /** @type {FormData | null} */
    let form = null;
    server.use(
      http.post(`${API}/up`, async ({ request }) => {
        form = await request.formData();
        return new HttpResponse('nope', { status: 500 });
      })
    );
    await expect(apiUploadFile('/up', { file: new File(['x'], 'a.png') })).rejects.toMatchObject({
      code: 'UPLOAD_FAILED',
      message: 'Upload failed (500)',
    });
    expect(form?.get('docType')).toBe('compliance');
  });

  it('returns the raw response for downloads and throws DOWNLOAD_FAILED otherwise', async () => {
    server.use(
      http.get(`${API}/file`, () => new HttpResponse('a,b\n1,2', { status: 200 })),
      http.get(`${API}/missing`, () => new HttpResponse(null, { status: 404 }))
    );
    const res = await apiFetchRaw('/file');
    expect(await res.text()).toBe('a,b\n1,2');
    await expect(apiFetchRaw('/missing')).rejects.toMatchObject({
      status: 404,
      code: 'DOWNLOAD_FAILED',
      message: 'Download failed with status 404',
    });
  });
});

describe('auth API wrappers', () => {
  it('posts credentials without auth retry and unwraps session payloads', async () => {
    /** @type {Array<{ path: string, body: unknown }>} */
    const calls = [];
    const session = { accessToken: 't', user: { id: 'u' }, organization: null, permissions: {} };
    server.use(
      http.post(`${API}/auth/:action`, async ({ request, params }) => {
        const text = await request.text();
        calls.push({ path: String(params.action), body: text ? JSON.parse(text) : null });
        return HttpResponse.json(okBody(params.action === 'logout' ? null : session));
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json(okBody({ user: { id: 'u' } })))
    );
    await expect(loginRequest({ email: 'a@b.c', password: 'p' })).resolves.toEqual(session);
    await expect(
      registerRequest({ orgName: 'O', name: 'N', email: 'a@b.c', password: 'p' })
    ).resolves.toEqual(session);
    await expect(acceptInviteRequest({ token: 't', name: 'N', password: 'p' })).resolves.toEqual(
      session
    );
    await expect(fetchMeRequest()).resolves.toEqual({ user: { id: 'u' } });
    await expect(logoutRequest()).resolves.toBeUndefined();
    expect(calls.map((c) => c.path)).toEqual(['login', 'register', 'accept-invite', 'logout']);
    expect(calls[0]?.body).toEqual({ email: 'a@b.c', password: 'p' });
  });
});
