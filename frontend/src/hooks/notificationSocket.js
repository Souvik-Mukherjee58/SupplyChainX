// Purpose: Open the notification socket so it survives token refreshes (audit-1 F6): every reconnect sends the current access token and `since` (when it disconnected, so the server replays missed notifications), and a reconnect rejected as UNAUTHORIZED refreshes the token once and connects again.
// @ts-check
import { io } from 'socket.io-client';
import { getAccessToken, refreshAccessToken } from '../api/client.js';

/**
 * @param {string} url
 * @param {string} token the access token to open with
 * @param {Record<string, () => void>} events socket events to listen to
 */
export function openNotificationSocket(url, token, events) {
  const socket = io(url, { auth: { token }, transports: ['websocket', 'polling'] });
  /** @type {string | null} */
  let disconnectedAt = null;
  let refreshedSinceConnect = false;
  const prepareReconnect = () => {
    socket.auth = { token: getAccessToken(), ...(disconnectedAt ? { since: disconnectedAt } : {}) };
  };

  for (const [event, handler] of Object.entries(events)) socket.on(event, handler);
  socket.on('connect', () => {
    refreshedSinceConnect = false;
  });
  socket.on('disconnect', () => {
    disconnectedAt = new Date().toISOString();
    prepareReconnect();
  });
  socket.on('connect_error', async (/** @type {Error} */ err) => {
    // The server's middleware rejects an expired token; Socket.IO does not retry that itself.
    if (err?.message !== 'UNAUTHORIZED' || refreshedSinceConnect) return;
    refreshedSinceConnect = true;
    try {
      await refreshAccessToken();
    } catch {
      return; // the session is gone: the app signs the user out
    }
    prepareReconnect();
    socket.connect();
  });
  return socket;
}
