import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

const USERS = [
  {
    _id: 'u1',
    name: 'Owner One',
    email: 'owner@acme.test',
    role: 'owner',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    _id: 'u2',
    name: 'Pia',
    email: 'pia@acme.test',
    role: 'procurement_manager',
    createdAt: '2026-01-02T00:00:00Z',
  },
];
const AUDIT = [
  {
    _id: 'a1',
    createdAt: '2026-01-03T00:00:00Z',
    action: 'product.create',
    resource: 'products',
    actorRole: 'owner',
    resourceId: 'p1',
  },
];

describe('TeamPage', () => {
  it('lists members with role labels and the audit log', async () => {
    renderAppAt('/team', {
      handlers: [
        http.get(`${API}/rbac/users`, () => ok(USERS)),
        http.get(`${API}/audit`, () => ok(AUDIT)),
      ],
    });
    expect(await screen.findByText('pia@acme.test')).toBeInTheDocument();
    expect(screen.getByText('Procurement Manager')).toBeInTheDocument();
    expect(await screen.findByText('product.create')).toBeInTheDocument();
  });

  it('invites a user and shows the copyable invite link', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/team', {
      handlers: [
        http.post(`${API}/rbac/invites`, async ({ request }) => {
          posted.push(await request.json());
          return ok({
            invite: { email: 'new@acme.test' },
            inviteUrl: 'https://app.acme.test/accept-invite#token=abc',
          });
        }),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite Team Member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite User' });
    await userEvent.type(within(dialog).getByLabelText('Email'), 'new@acme.test');
    await userEvent.selectOptions(within(dialog).getByLabelText('Role'), 'analyst');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Invite' }));

    await waitFor(() => expect(posted).toEqual([{ email: 'new@acme.test', role: 'analyst' }]));
    expect(
      await screen.findByText(
        'Invitation created for new@acme.test. Copy this link and send it to them: https://app.acme.test/accept-invite#token=abc'
      )
    ).toBeInTheDocument();
  });

  it('confirms the invited email when no link is returned', async () => {
    renderAppAt('/team', {
      handlers: [
        http.post(`${API}/rbac/invites`, () => ok({ invite: { email: 'prod@acme.test' } })),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite Team Member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite User' });
    await userEvent.type(within(dialog).getByLabelText('Email'), 'prod@acme.test');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Invite' }));
    expect(await screen.findByText('Invitation created for prod@acme.test')).toBeInTheDocument();
  });

  it('keeps the dialog open with the API error', async () => {
    renderAppAt('/team', {
      handlers: [
        http.post(`${API}/rbac/invites`, () =>
          fail(409, 'EMAIL_EXISTS', 'A user with this email already exists')
        ),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite Team Member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite User' });
    await userEvent.type(within(dialog).getByLabelText('Email'), 'pia@acme.test');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Invite' }));
    expect(
      await within(dialog).findByText('A user with this email already exists')
    ).toBeInTheDocument();
  });

  it.each([
    [
      'owner',
      [
        'owner',
        'supply_chain_manager',
        'procurement_manager',
        'inventory_manager',
        'warehouse_manager',
        'analyst',
      ],
    ],
    [
      'supply_chain_manager',
      ['procurement_manager', 'inventory_manager', 'warehouse_manager', 'analyst'],
    ],
  ])('a %s is offered only the roles they can grant', async (role, expected) => {
    renderAppAt('/team', { role, handlers: [http.get(`${API}/rbac/users`, () => ok(USERS))] });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite Team Member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite User' });
    const options = within(within(dialog).getByLabelText('Role'))
      .getAllByRole('option')
      .map((o) => /** @type {HTMLOptionElement} */ (o).value);
    expect(options).toEqual(expected);
  });

  it('hides the invite button without users:invite', async () => {
    renderAppAt('/team', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/rbac/users`, () => ok(USERS))],
    });
    expect(await screen.findByText('pia@acme.test')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite Team Member' })).not.toBeInTheDocument();
  });
});

describe('AcceptInvitePage', () => {
  const anonymous = http.post(`${API}/auth/refresh`, () => fail(401, 'UNAUTHORIZED', 'No session'));

  it('reads the token from the link fragment, which is never sent to a server', async () => {
    renderAppAt('/accept-invite#token=fragmenttoken0123456789', { handlers: [anonymous] });
    expect(await screen.findByLabelText('Invite Token')).toHaveValue('fragmenttoken0123456789');
  });

  it('prefills the token from the link, joins the workspace and lands on the dashboard', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/accept-invite?token=0123456789abcdef0123', {
      handlers: [
        anonymous,
        http.post(`${API}/auth/accept-invite`, async ({ request }) => {
          posted.push(await request.json());
          return ok({
            accessToken: 'tok-new',
            user: { id: 'u9', orgId: 'o1', name: 'Nia', email: 'nia@acme.test', role: 'analyst' },
            organization: { id: 'o1', name: 'Acme', slug: 'acme' },
            permissions: READ_ONLY_PERMISSIONS,
          });
        }),
      ],
    });
    expect(await screen.findByLabelText('Invite Token')).toHaveValue('0123456789abcdef0123');
    await userEvent.type(screen.getByLabelText('Full Name'), 'Nia');
    await userEvent.type(screen.getByLabelText('Password'), 'LongEnough123');
    await userEvent.click(screen.getByRole('button', { name: 'Accept Invite' }));

    await waitFor(() =>
      expect(posted).toEqual([
        { token: '0123456789abcdef0123', name: 'Nia', password: 'LongEnough123' },
      ])
    );
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('validates locally before calling the API', async () => {
    renderAppAt('/accept-invite', { handlers: [anonymous] });
    await userEvent.click(await screen.findByRole('button', { name: 'Accept Invite' }));
    expect(await screen.findByText('Valid invite token is required')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();
  });

  it('shows the API error for an expired invite', async () => {
    renderAppAt('/accept-invite?token=0123456789abcdef0123', {
      handlers: [
        anonymous,
        http.post(`${API}/auth/accept-invite`, () =>
          fail(400, 'INVALID_INVITE', 'Invitation is invalid or expired')
        ),
      ],
    });
    await userEvent.type(await screen.findByLabelText('Full Name'), 'Nia');
    await userEvent.type(screen.getByLabelText('Password'), 'LongEnough123');
    await userEvent.click(screen.getByRole('button', { name: 'Accept Invite' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invitation is invalid or expired');
  });
});
