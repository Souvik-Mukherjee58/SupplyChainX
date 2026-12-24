// Purpose: Audit A7. Cached server data belongs to the signed-in user: logging out, and logging in as someone else, empties the query cache, so a shared browser never shows the previous user's data.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '../../src/context/AuthContext.jsx';
import { useAuth } from '../../src/context/hooks.js';
import { API, fail, FULL_PERMISSIONS, ok } from '../harness.jsx';
import { server } from '../setup.js';

const KEY = ['dashboard', 'summary'];

function Probe() {
  const { login, logout, bootstrapping } = useAuth();
  if (bootstrapping) return <p>loading</p>;
  return (
    <div>
      <button type="button" onClick={() => void logout()}>
        out
      </button>
      <button type="button" onClick={() => void login({ email: 'b@t.dev', password: 'x' })}>
        in
      </button>
    </div>
  );
}

function setup() {
  server.use(
    http.post(`${API}/auth/refresh`, () => fail(401, 'UNAUTHORIZED', 'no session')),
    http.post(`${API}/auth/logout`, () => ok({ loggedOut: true })),
    http.post(`${API}/auth/login`, () =>
      ok({
        accessToken: 'token-b',
        user: { id: 'u-b', name: 'B', email: 'b@t.dev', role: 'owner', orgId: 'org-b' },
        organization: { id: 'org-b', name: 'Org B', slug: 'org-b' },
        permissions: FULL_PERMISSIONS,
      })
    )
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>
  );
  return client;
}

describe('query cache follows the signed-in user (A7)', () => {
  it('is emptied on logout', async () => {
    const client = setup();
    await screen.findByRole('button', { name: 'out' });
    client.setQueryData(KEY, { org: 'A', inventoryValue: 123 });
    await userEvent.click(screen.getByRole('button', { name: 'out' }));
    await waitFor(() => expect(client.getQueryData(KEY)).toBeUndefined(), { timeout: 2000 });
  });

  it('is emptied when someone logs in', async () => {
    const client = setup();
    await screen.findByRole('button', { name: 'in' });
    client.setQueryData(KEY, { org: 'A', inventoryValue: 123 });
    await userEvent.click(screen.getByRole('button', { name: 'in' }));
    await waitFor(() => expect(client.getQueryData(KEY)).toBeUndefined(), { timeout: 2000 });
  });
});
