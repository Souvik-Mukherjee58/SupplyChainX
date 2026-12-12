import jwt from 'jsonwebtoken';
import { Server as SocketIOServer } from 'socket.io';
import { createRedisClient } from '../config/redis.js';
import { notificationRepository } from '../modules/notifications/repository.js';

export const NOTIFICATIONS_CHANNEL = 'supplychainx:org_notifications';

export function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
  }
  const header = socket.handshake.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function attachSocketServer(httpServer, config, logger = null) {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.CORS_ORIGIN,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token = extractSocketToken(socket);
    if (!token) {
      return next(new Error('UNAUTHORIZED'));
    }
    try {
      const payload = jwt.verify(token, config.JWT_ACCESS_SECRET);
      socket.data.user = {
        userId: payload.sub,
        orgId: String(payload.orgId),
        role: payload.role,
        email: payload.email,
      };
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', async (socket) => {
    const { orgId, userId } = socket.data.user;
    await socket.join(`org:${orgId}`);

    if (logger) {
      logger.debug({ userId, orgId, socketId: socket.id }, 'Socket connected and joined org room');
    }

    const since = socket.handshake.auth?.since;
    if (since) {
      try {
        const missed = await notificationRepository.findSince({ orgId, since });
        socket.emit('notifications:synced', { notifications: missed });
      } catch (err) {
        if (logger) logger.warn({ err: err.message }, 'Socket reconnect catchup failed');
      }
    }

    socket.on('notifications:sync', async (data = {}, ack) => {
      try {
        const missed = await notificationRepository.findSince({
          orgId,
          since: data?.since || null,
        });
        socket.emit('notifications:synced', { notifications: missed });
        if (typeof ack === 'function') {
          ack({ success: true, count: missed.length });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ success: false, error: err.message });
        }
      }
    });
  });

  return io;
}

export function emitToOrg(io, orgId, eventName, payload) {
  if (!io || !orgId) return;
  io.to(`org:${String(orgId)}`).emit(eventName, payload);
}

export async function subscribeRedisNotifications(redisUrl, io, logger = null) {
  const subscriber = await createRedisClient(redisUrl, logger);
  await subscriber.subscribe(NOTIFICATIONS_CHANNEL);
  subscriber.on('message', (_channel, raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg?.orgId && msg?.eventName) {
        emitToOrg(io, msg.orgId, msg.eventName, msg.payload);
      }
    } catch (err) {
      if (logger) logger.warn({ err: err.message }, 'Invalid pubsub notification payload');
    }
  });
  return subscriber;
}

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
