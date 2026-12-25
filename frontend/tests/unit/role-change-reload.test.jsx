// Overnight-5 L4/G11: a role change pushed over the socket makes the web app reload the session
// (new token, new permissions) instead of keeping the old role's permissions until a reload.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../src/api/client.js';
import { useNotificationFeed } from '../../src/hooks/useNotificationFeed.js';
import { server } from '../setup.js';

const handlers = new Map();
vi.mock('socket.io-client', () => ({
  io: () => ({
    auth: {},
    on: (/** @type {string} */ e, /** @type {Function} */ fn) => handlers.set(e, fn),
    connect: () => undefined,
    disconnect: () => undefined,
  }),
}));

function wrapper({ children }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => {
  handlers.clear();
  setAccessToken(null);
});

describe('role change over the socket (G11)', () => {
  it('calls the session reload when the server reports a new role', async () => {
    server.use(
      http.get('http://localhost:4000/api/v1/notifications', () =>
        HttpResponse.json({ success: true, data: [], error: null, meta: {} })
      )
    );
    setAccessToken('tok');
    const onRoleChanged = vi.fn();
    renderHook(() => useNotificationFeed(true, { onRoleChanged }), { wrapper });
    await waitFor(() => expect(handlers.has('session:role_changed')).toBe(true));
    handlers.get('session:role_changed')({ role: 'analyst' });
    expect(onRoleChanged).toHaveBeenCalledTimes(1);
  });

  it('calls the latest callback after a re-render, without reconnecting', async () => {
    server.use(
      http.get('http://localhost:4000/api/v1/notifications', () =>
        HttpResponse.json({ success: true, data: [], error: null, meta: {} })
      )
    );
    setAccessToken('tok');
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ cb }) => useNotificationFeed(true, { onRoleChanged: cb }), {
      wrapper,
      initialProps: { cb: first },
    });
    await waitFor(() => expect(handlers.has('session:role_changed')).toBe(true));
    const handler = handlers.get('session:role_changed');
    rerender({ cb: second });
    handler({ role: 'analyst' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('without a callback the socket does not listen for role changes', async () => {
    setAccessToken('tok');
    renderHook(() => useNotificationFeed(true), { wrapper });
    await waitFor(() => expect(handlers.has('notification:created')).toBe(true));
    expect(handlers.has('session:role_changed')).toBe(false);
  });
});
