// Purpose: Socket.IO server with JWT handshake and Redis fan-out so notifications reach every API replica; sockets sit in org, role and user rooms so a notification reaches only its recipients (G2).
// @ts-check
import jwt from 'jsonwebtoken';
import { Server as SocketIOServer } from 'socket.io';
import { createRedisClient } from '../config/redis.js';
import { assertTokenCurrent } from '../middleware/authenticate.js';
import { invalidateTokenState } from '../modules/auth/tokenVersionService.js';
import { notificationRepository } from '../modules/notifications/repository.js';
import { NOTIFICATIONS_CHANNEL, REPLICA_ID, orgRoom, roleRoom, userRoom } from './rooms.js';
import { applyUserSocketEvent, emitNotification } from './userSockets.js';

export { deliverNotification, emitNotification } from './userSockets.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../types/events.js').SocketServerLike} SocketServerLike */

/**
 * @param {import('socket.io').Socket} socket
 * @returns {string | null}
 */
function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.['token'];
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
  }
  const header = socket.handshake.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

/**
 * @param {import('socket.io').Socket} socket
 * @param {string} secret
 */
function authenticateSocketHandshake(socket, secret) {
  const token = extractSocketToken(socket);
  if (!token) {
    throw new Error('UNAUTHORIZED');
  }
  try {
    const payload = jwt.verify(token, secret);
    if (!payload || typeof payload === 'string') {
      throw new Error('UNAUTHORIZED');
    }
    return {
      userId: String(payload.sub ?? ''),
      orgId: String(payload['orgId'] ?? ''),
      role: String(payload['role'] ?? ''),
      email: String(payload['email'] ?? ''),
      tokenVersion: Number(payload['tv'] ?? 0),
    };
  } catch {
    throw new Error('UNAUTHORIZED');
  }
}

/**
 * @param {import('socket.io').Socket} socket
 * @param {LoggerLike | null} logger
 */
async function handleSocketConnection(socket, logger) {
  const { orgId, userId, role } = socket.data.user;
  await socket.join([orgRoom(orgId), roleRoom(orgId, role), userRoom(orgId, userId)]);
  logger?.debug({ userId, orgId, socketId: socket.id }, 'Socket connected and joined its rooms');

  const since = socket.handshake.auth?.['since'];
  if (since) {
    try {
      const missed = await notificationRepository.findSince({ orgId, role, userId, since });
      socket.emit('notifications:synced', { notifications: missed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger?.warn({ err: msg }, 'Socket reconnect catchup failed');
    }
  }

  socket.on(
    'notifications:sync',
    async (
      /** @type {{ since?: string | null | undefined }} */ data = {},
      /** @type {((res: { success: boolean, count?: number, error?: string }) => void) | undefined} */ ack
    ) => {
      try {
        // The role as it is now: a role change updates socket.data.user (G2), and a sync must
        // follow it rather than the role at connect (audit A2).
        const missed = await notificationRepository.findSince({
          orgId,
          role: socket.data.user.role,
          userId,
          since: data?.since || null,
        });
        socket.emit('notifications:synced', { notifications: missed });
        if (typeof ack === 'function') ack({ success: true, count: missed.length });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (typeof ack === 'function') ack({ success: false, error: msg });
      }
    }
  );
}

/**
 * @param {import('node:http').Server} httpServer
 * @param {AppConfig} config
 * @param {LoggerLike | null} [logger]
 * @returns {SocketIOServer}
 */
export function attachSocketServer(httpServer, config, logger = null) {
  const io = new SocketIOServer(httpServer, {
    cors: { origin: config.CORS_ORIGIN, credentials: true },
  });

  io.use(async (socket, next) => {
    try {
      const user = authenticateSocketHandshake(socket, config.JWT_ACCESS_SECRET);
      // G3: a revoked access token cannot open a socket. A socket only receives, so if the
      // version cannot be read it is treated as a read (allowed), as for HTTP.
      await assertTokenCurrent('GET', /** @type {any} */ (user), user.tokenVersion);
      socket.data.user = user;
      return next();
    } catch (err) {
      return next(err instanceof Error ? err : new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => handleSocketConnection(socket, logger));
  return io;
}

/**
 * @param {SocketServerLike | null | undefined} io
 * @param {string | import('mongoose').Types.ObjectId | null | undefined} orgId
 * @param {string} eventName
 * @param {unknown} payload
 */
export function emitToOrg(io, orgId, eventName, payload) {
  if (!io || !orgId) return;
  io.to(orgRoom(orgId)).emit(eventName, payload);
}

/**
 * @param {string} redisUrl
 * @param {SocketServerLike} io
 * @param {LoggerLike | null} [logger]
 * @returns {Promise<RedisClientLike>}
 */
export async function subscribeRedisNotifications(redisUrl, io, logger = null) {
  const subscriber = await createRedisClient(redisUrl, logger);
  await subscriber.subscribe(NOTIFICATIONS_CHANNEL);
  subscriber.on('message', (_channel, raw) => relayNotificationMessage(io, raw, logger));
  return subscriber;
}

/**
 * Relay one pub/sub message from another replica to this replica's sockets in the org's room.
 * Messages without an org or event name are dropped; malformed JSON is logged and dropped; a
 * message this replica published itself (it already delivered it locally, F5) is skipped.
 * @param {SocketServerLike | null | undefined} io
 * @param {unknown} raw
 * @param {LoggerLike | null} [logger]
 * @param {string} [selfId] this replica's id on the channel
 * @returns {boolean} whether it was relayed
 */
export function relayNotificationMessage(io, raw, logger = null, selfId = REPLICA_ID) {
  try {
    const msg = JSON.parse(String(raw ?? ''));
    if (msg?.origin && msg.origin === selfId) return false;
    return routeRelayedMessage(io, msg);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger?.warn({ err: msg }, 'Invalid pubsub notification payload');
    return false;
  }
}

/**
 * A user socket event goes to that user's sockets; a notification to its recipients (G2);
 * any other event to the org.
 * @param {SocketServerLike | null | undefined} io
 * @param {any} msg
 * @returns {boolean} whether it was relayed
 */
function routeRelayedMessage(io, msg) {
  if (msg?.userEvent) {
    // Another replica changed this user: drop the cached token state (G3), move sockets (G2).
    invalidateTokenState(msg.userEvent.userId);
    if (io) void applyUserSocketEvent(/** @type {any} */ (io), msg.userEvent);
    return Boolean(io);
  }
  if (!msg?.orgId || !msg?.eventName) return false;
  if (msg.eventName === 'notification:created' && msg.payload) {
    emitNotification(io, msg.payload, msg.orgId);
  } else {
    emitToOrg(io, msg.orgId, msg.eventName, msg.payload);
  }
  return Boolean(io);
}

/**
 * @param {RedisClientLike | null | undefined} redisPublisher
 * @param {string | import('mongoose').Types.ObjectId} orgId
 * @param {string} eventName
 * @param {unknown} payload
 * @returns {Promise<boolean>}
 */
export async function publishOrgNotification(redisPublisher, orgId, eventName, payload) {
  if (!redisPublisher || redisPublisher.status !== 'ready') return false;
  await redisPublisher.publish(
    NOTIFICATIONS_CHANNEL,
    JSON.stringify({
      orgId: String(orgId),
      eventName,
      payload,
    })
  );
  return true;
}
