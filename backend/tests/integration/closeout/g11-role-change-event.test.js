// Purpose: overnight-5 L4/G11. When a user's role changes, their open sockets are told (session:role_changed with the new role), so the web app reloads its permissions instead of showing the old role's until a reload.
import { describe, expect, it, vi } from 'vitest';
import { applyUserSocketEvent } from '../../../src/realtime/userSockets.js';

describe('role change reaches the user (G11)', () => {
  it('emits session:role_changed to the user room', async () => {
    const emit = vi.fn();
    const io = /** @type {any} */ ({
      in: () => ({ fetchSockets: async () => [] }),
      to: vi.fn(() => ({ emit })),
    });
    await applyUserSocketEvent(io, {
      kind: 'role_changed',
      orgId: 'o1',
      userId: 'u1',
      role: 'analyst',
    });
    expect(io.to).toHaveBeenCalledWith('org:o1:user:u1');
    expect(emit).toHaveBeenCalledWith('session:role_changed', { role: 'analyst' });
  });
});
