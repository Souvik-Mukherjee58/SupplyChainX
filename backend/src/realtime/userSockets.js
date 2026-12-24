// Purpose: Live delivery to the right users (G2): a notification reaches only its recipients' rooms, and a user's open sockets follow a role change or are disconnected when their sessions are revoked, on every replica.
// @ts-check
import { NOTIFICATIONS_CHANNEL, notificationRooms, roleRoom, userRoom } from './rooms.js';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../types/events.js').SocketServerLike} SocketServerLike */

/**
 * @param {unknown} value
 * @returns {{ orgId?: unknown, recipientUserId?: unknown, recipientRoles?: unknown } | null}
 */
const asNotification = (value) => (value && typeof value === 'object' ? value : null);

/**
 * Push a new notification to the sockets of its recipients only.
 * @param {SocketServerLike | null | undefined} io
 * @param {unknown} payload the notification
 * @param {unknown} [orgIdOverride] the org, when the payload does not carry it
 */
export function emitNotification(io, payload, orgIdOverride = undefined) {
  const notification = asNotification(payload);
  const orgId = orgIdOverride ?? notification?.orgId;
  if (!io || !notification || !orgId) return;
  io.to(notificationRooms(String(orgId), notification)).emit('notification:created', payload);
}

/**
 * @typedef {{ kind: 'role_changed', orgId: string, userId: string, role: string }
 *   | { kind: 'sessions_revoked', orgId: string, userId: string }} UserSocketEvent
 */

/**
 * Bring one user's open sockets in line with a change: a new role moves them to that role's
 * room; revoked sessions disconnect them. Idempotent, so applying it twice (locally, and again
 * when it comes back over pub/sub) is harmless.
 * @param {import('socket.io').Server | null | undefined} io
 * @param {UserSocketEvent} event
 */
export async function applyUserSocketEvent(io, event) {
  if (!io) return;
  const room = userRoom(event.orgId, event.userId);
  if (event.kind === 'sessions_revoked') {
    io.in(room).disconnectSockets(true);
    return;
  }
  const rolePrefix = `org:${event.orgId}:role:`;
  for (const socket of await io.in(room).fetchSockets()) {
    for (const r of [...socket.rooms].filter((name) => name.startsWith(rolePrefix))) {
      socket.leave(r);
    }
    socket.join(roleRoom(event.orgId, event.role));
    socket.data.user = { ...socket.data.user, role: event.role };
  }
}

/**
 * A change to a user's sockets, applied on this replica and published so every replica applies
 * it (G2). A failure is logged, never thrown: the change itself is already committed.
 * @param {{
 *   getIo: () => import('socket.io').Server | null | undefined,
 *   redisClient?: RedisClientLike | null | undefined,
 *   logger?: LoggerLike | null | undefined
 * }} deps
 */
export function createUserSocketEvents({ getIo, redisClient = null, logger = null }) {
  return {
    /** @param {UserSocketEvent} event */
    async emit(event) {
      try {
        await applyUserSocketEvent(getIo(), event);
        if (redisClient && redisClient.status === 'ready') {
          await redisClient.publish(NOTIFICATIONS_CHANNEL, JSON.stringify({ userEvent: event }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger?.warn({ err: msg, kind: event.kind }, 'User socket event failed');
      }
    },
  };
}
