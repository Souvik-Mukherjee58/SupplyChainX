// Purpose: F16. The default password-reset delivery sends nothing and logs only the user id and expiry, never the reset link or its token.
import { describe, expect, it, vi } from 'vitest';
import { createLoggingPasswordResetDelivery } from '../../src/modules/auth/passwordResetDelivery.js';

describe('default password reset delivery', () => {
  it('logs the user id and expiry only', async () => {
    const info = vi.fn();
    const delivery = createLoggingPasswordResetDelivery(/** @type {any} */ ({ info }));
    const expiresAt = new Date('2026-12-24T10:00:00Z');
    await delivery.deliver({
      userId: 'u1',
      email: 'a@b.dev',
      resetUrl: 'https://app.test/reset-password#token=SECRET-TOKEN',
      expiresAt,
    });
    expect(info).toHaveBeenCalledWith(
      { userId: 'u1', expiresAt },
      'Password reset requested; no delivery configured, link not sent'
    );
    expect(JSON.stringify(info.mock.calls)).not.toContain('SECRET-TOKEN');
  });

  it('works without a logger', async () => {
    const delivery = createLoggingPasswordResetDelivery(null);
    await expect(
      delivery.deliver({ userId: 'u1', email: 'a@b.dev', resetUrl: 'x', expiresAt: new Date() })
    ).resolves.toBeUndefined();
  });
});
