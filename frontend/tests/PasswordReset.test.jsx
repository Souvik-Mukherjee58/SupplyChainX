import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, fail, ok, renderAppAt } from './harness.jsx';

// J3 (overnight-1 F16, left partial): the web app can request a reset link and set a new
// password from the link the backend sends (/reset-password#token=...).
const anonymous = http.post(`${API}/auth/refresh`, () => fail(401, 'UNAUTHORIZED', 'No session'));

describe('ForgotPasswordPage', () => {
  it('is linked from the login page', async () => {
    renderAppAt('/login', { handlers: [anonymous] });
    await userEvent.click(await screen.findByRole('link', { name: 'Forgot password?' }));
    expect(await screen.findByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
  });

  it('requests a link and shows the same message whether or not the email exists', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/forgot-password', {
      handlers: [
        anonymous,
        http.post(`${API}/auth/password-reset/request`, async ({ request }) => {
          posted.push(await request.json());
          return ok({ requested: true });
        }),
      ],
    });
    await userEvent.type(await screen.findByLabelText('Email'), 'pia@acme.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(posted).toEqual([{ email: 'pia@acme.test' }]));
    expect(
      await screen.findByText('If that email has an account, a reset link is on its way.')
    ).toBeInTheDocument();
  });

  it('validates the email locally', async () => {
    renderAppAt('/forgot-password', { handlers: [anonymous] });
    await userEvent.click(await screen.findByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
  });
});

describe('ResetPasswordPage', () => {
  const TOKEN = 'resettoken0123456789abcdef';

  it('sets a new password from the link token and sends the user to sign in', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt(`/reset-password#token=${TOKEN}`, {
      handlers: [
        anonymous,
        http.post(`${API}/auth/password-reset/confirm`, async ({ request }) => {
          posted.push(await request.json());
          return ok({ reset: true });
        }),
      ],
    });
    await userEvent.type(await screen.findByLabelText('New password'), 'BrandNewPass123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    await waitFor(() => expect(posted).toEqual([{ token: TOKEN, password: 'BrandNewPass123' }]));
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(
      await screen.findByText('Password updated. Sign in with your new password.')
    ).toBeInTheDocument();
  });

  it('shows the API error for a used or expired link', async () => {
    renderAppAt(`/reset-password#token=${TOKEN}`, {
      handlers: [
        anonymous,
        http.post(`${API}/auth/password-reset/confirm`, () =>
          fail(400, 'INVALID_RESET_TOKEN', 'Password reset link is invalid, used or expired')
        ),
      ],
    });
    await userEvent.type(await screen.findByLabelText('New password'), 'BrandNewPass123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(
      await screen.findByText('Password reset link is invalid, used or expired')
    ).toBeInTheDocument();
  });

  it('without a token in the link, says so instead of showing the form', async () => {
    renderAppAt('/reset-password', { handlers: [anonymous] });
    expect(
      await screen.findByText('This reset link is incomplete. Request a new one.')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });
});

describe('password reset calls never try to refresh a session', () => {
  it.each([
    {
      route: '/forgot-password',
      path: 'password-reset/request',
      label: 'Email',
      value: 'pia@acme.test',
      button: 'Send reset link',
    },
    {
      route: '/reset-password#token=resettoken0123456789abcdef',
      path: 'password-reset/confirm',
      label: 'New password',
      value: 'BrandNewPass123',
      button: 'Set new password',
    },
  ])(
    '$route: a 401 is shown, not retried after a refresh',
    async ({ route, path, label, value, button }) => {
      let refreshes = 0;
      let calls = 0;
      renderAppAt(route, {
        handlers: [
          http.post(`${API}/auth/refresh`, () => {
            refreshes += 1;
            return fail(401, 'UNAUTHORIZED', 'No session');
          }),
          http.post(`${API}/auth/${path}`, () => {
            calls += 1;
            return fail(401, 'UNAUTHORIZED', 'Not allowed');
          }),
        ],
      });
      await userEvent.type(await screen.findByLabelText(label), value);
      const before = refreshes;
      await userEvent.click(screen.getByRole('button', { name: button }));
      expect(await screen.findByText('Not allowed')).toBeInTheDocument();
      expect(calls).toBe(1);
      expect(refreshes).toBe(before);
    }
  );
});
