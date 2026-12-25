// J5 / audit-1 F6: the notification socket must not keep the access token it was opened with.
// A reconnect sends the current token and the time it was last connected (`since`, so the
// server replays what was missed); a reconnect the server rejects as UNAUTHORIZED refreshes the
// token once and connects again, instead of leaving live notifications off for the session.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken, setAccessToken } from '../../src/api/client.js';
import { useNotificationFeed } from '../../src/hooks/useNotificationFeed.js';
import { server } from '../setup.js';

const handlers = new Map();
const socketMock = {
  /** @type {Record<string, unknown>} */
  auth: {},
  on: vi.fn((event, fn) => handlers.set(event, fn)),
  connect: vi.fn(),
  disconnect: vi.fn(),
};
const ioMock = vi.fn((_url, opts) => {
  socketMock.auth = opts.auth;
  return socketMock;
});
vi.mock('socket.io-client', () => ({ io: (...args) => ioMock(...args) }));

const API = 'http://localhost:4000/api/v1';

function wrapper({ children }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

let refreshes = 0;
beforeEach(() => {
  handlers.clear();
  refreshes = 0;
  socketMock.connect.mockClear();
  server.use(
    http.get(`${API}/notifications`, () =>
      HttpResponse.json({ success: true, data: [], error: null, meta: {} })
    ),
    http.post(`${API}/auth/refresh`, () => {
      refreshes += 1;
      return HttpResponse.json({
        success: true,
        data: { accessToken: `fresh-${refreshes}` },
        error: null,
        meta: {},
      });
    })
  );
});
afterEach(() => setAccessToken(null));

describe('notification socket auth (F6)', () => {
  it('a reconnect sends the current token and the time it was last connected', async () => {
    setAccessToken('tok-old');
    renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(ioMock).toHaveBeenCalled());
    handlers.get('connect')?.();
    setAccessToken('tok-new');
    expect(socketMock.auth).toEqual({ token: 'tok-old' });
    handlers.get('disconnect')?.('transport close');
    expect(socketMock.auth).toMatchObject({ token: 'tok-new' });
    expect(Date.parse(String(socketMock.auth['since']))).not.toBeNaN();
  });

  it('an UNAUTHORIZED rejection refreshes the token once and connects again', async () => {
    setAccessToken('tok-expired');
    renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(ioMock).toHaveBeenCalled());
    await handlers.get('connect_error')?.(new Error('UNAUTHORIZED'));
    await waitFor(() => expect(socketMock.connect).toHaveBeenCalledTimes(1));
    expect(refreshes).toBe(1);
    expect(getAccessToken()).toBe('fresh-1');
    expect(socketMock.auth).toMatchObject({ token: 'fresh-1' });
  });

  it('ignores other connection errors, and a failed refresh leaves the socket closed', async () => {
    setAccessToken('tok-a');
    renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(ioMock).toHaveBeenCalled());
    await handlers.get('connect_error')?.(new Error('xhr poll error'));
    await handlers.get('connect_error')?.(undefined);
    expect(refreshes).toBe(0);
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshes += 1;
        return HttpResponse.json(
          { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No session' } },
          { status: 401 }
        );
      })
    );
    await handlers.get('connect_error')?.(new Error('UNAUTHORIZED'));
    expect(refreshes).toBe(1);
    expect(socketMock.connect).not.toHaveBeenCalled();
    expect(socketMock.auth).toEqual({ token: 'tok-a' });
  });

  it('does not loop when the refreshed token is rejected too', async () => {
    setAccessToken('tok-expired');
    renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(ioMock).toHaveBeenCalled());
    await handlers.get('connect_error')?.(new Error('UNAUTHORIZED'));
    await waitFor(() => expect(socketMock.connect).toHaveBeenCalledTimes(1));
    handlers.get('connect')?.();
    await handlers.get('connect_error')?.(new Error('UNAUTHORIZED'));
    await handlers.get('connect_error')?.(new Error('UNAUTHORIZED'));
    await new Promise((r) => setTimeout(r, 20));
    expect(socketMock.connect).toHaveBeenCalledTimes(2);
    expect(refreshes).toBe(2);
  });
});
