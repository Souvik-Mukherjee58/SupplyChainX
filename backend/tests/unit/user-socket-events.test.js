// Purpose: G2. A user socket event is applied on this replica and published for the others when Redis is ready; when Redis is not ready it is applied locally only; and a failure is logged, never thrown into the request that made the (already committed) change.
import { describe, expect, it, vi } from 'vitest';
import { REPLICA_ID } from '../../src/realtime/rooms.js';
import { createUserSocketEvents } from '../../src/realtime/userSockets.js';

const event = /** @type {const} */ ({ kind: 'sessions_revoked', orgId: 'o1', userId: 'u1' });

/** A Socket.IO server double that records disconnects. */
function fakeIo() {
  const disconnects = /** @type {string[]} */ ([]);
  return {
    disconnects,
    in: (/** @type {string} */ room) => ({
      disconnectSockets: () => void disconnects.push(room),
      fetchSockets: async () => [],
    }),
  };
}

describe('createUserSocketEvents (G2)', () => {
  it('applies locally and publishes for other replicas when Redis is ready', async () => {
    const io = fakeIo();
    const publish = vi.fn(async () => 1);
    const events = createUserSocketEvents({
      getIo: () => /** @type {any} */ (io),
      redisClient: /** @type {any} */ ({ status: 'ready', publish }),
    });
    await events.emit(event);
    expect(io.disconnects).toEqual(['org:o1:user:u1']);
    expect(publish).toHaveBeenCalledWith(
      'supplychainx:org_notifications',
      JSON.stringify({ origin: REPLICA_ID, userEvent: event })
    );
  });

  it('applies locally only when Redis is not ready', async () => {
    const io = fakeIo();
    const publish = vi.fn(async () => 1);
    const events = createUserSocketEvents({
      getIo: () => /** @type {any} */ (io),
      redisClient: /** @type {any} */ ({ status: 'reconnecting', publish }),
    });
    await events.emit(event);
    expect(io.disconnects).toHaveLength(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('logs a failure instead of throwing', async () => {
    const warn = vi.fn();
    const events = createUserSocketEvents({
      getIo: () => /** @type {any} */ (fakeIo()),
      redisClient: /** @type {any} */ ({
        status: 'ready',
        publish: async () => {
          throw new Error('redis down');
        },
      }),
      logger: /** @type {any} */ ({ warn }),
    });
    await expect(events.emit(event)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      { err: 'redis down', kind: 'sessions_revoked' },
      'User socket event failed'
    );
  });
});
