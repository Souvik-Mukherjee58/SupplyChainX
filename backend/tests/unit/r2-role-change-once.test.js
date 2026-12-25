// Purpose: overnight-5 L6/R2. A role change reaches the user's sockets once on the replica that made it: the event it publishes names that replica, so when it comes back over pub/sub that replica does not move the sockets or announce the change again (it already did, and dropped the token state, directly); other replicas still apply it.
import { describe, expect, it, vi } from 'vitest';
import { relayNotificationMessage } from '../../src/realtime/socket.js';
import { createUserSocketEvents } from '../../src/realtime/userSockets.js';

/** A Socket.IO server double that records what is emitted to which room. */
function fakeIo() {
  const emitted = /** @type {Array<[string, string]>} */ ([]);
  return {
    emitted,
    in: () => ({ fetchSockets: async () => [], disconnectSockets: () => {} }),
    to: (/** @type {string} */ room) => ({
      emit: (/** @type {string} */ name) => void emitted.push([room, name]),
    }),
  };
}

const event = /** @type {const} */ ({
  kind: 'role_changed',
  orgId: 'o1',
  userId: 'u1',
  role: 'analyst',
});

describe('role change delivered once on its own replica (R2)', () => {
  it('announces once although its own pub/sub message comes back', async () => {
    const io = fakeIo();
    /** @type {string[]} */
    const published = [];
    const events = createUserSocketEvents({
      getIo: () => /** @type {any} */ (io),
      redisClient: /** @type {any} */ ({
        status: 'ready',
        publish: async (/** @type {string} */ _channel, /** @type {string} */ raw) => {
          published.push(raw);
          return 1;
        },
      }),
    });
    await events.emit(event);
    expect(published).toHaveLength(1);
    // The message comes back to the replica that sent it.
    expect(relayNotificationMessage(/** @type {any} */ (io), published[0])).toBe(false);
    await Promise.resolve();
    const announced = io.emitted.filter(([, name]) => name === 'session:role_changed');
    expect(announced).toEqual([['org:o1:user:u1', 'session:role_changed']]);
  });

  it('another replica still applies and announces the change', async () => {
    const io = fakeIo();
    const raw = JSON.stringify({ origin: 'other-replica', userEvent: event });
    expect(relayNotificationMessage(/** @type {any} */ (io), raw, null, 'this-replica')).toBe(true);
    await vi.waitFor(() => expect(io.emitted).toHaveLength(1));
    expect(io.emitted).toEqual([['org:o1:user:u1', 'session:role_changed']]);
  });
});
