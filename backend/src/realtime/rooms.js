// Purpose: Socket.IO room names (org, role, user) and the pub/sub channel, shared by the socket server and the user socket events (G2).
// @ts-check

export const NOTIFICATIONS_CHANNEL = 'supplychainx:org_notifications';

/** @param {unknown} orgId */
export const orgRoom = (orgId) => `org:${String(orgId)}`;
/** @param {unknown} orgId @param {unknown} role */
export const roleRoom = (orgId, role) => `org:${String(orgId)}:role:${String(role)}`;
/** @param {unknown} orgId @param {unknown} userId */
export const userRoom = (orgId, userId) => `org:${String(orgId)}:user:${String(userId)}`;

/**
 * The rooms a notification goes to (G2): its one recipient user if it has one, otherwise the
 * rooms of its recipient roles. A notification with neither (older payloads) goes to the org.
 * @param {string} orgId
 * @param {{ recipientUserId?: unknown, recipientRoles?: unknown }} notification
 * @returns {string | string[]}
 */
export function notificationRooms(orgId, notification) {
  if (notification.recipientUserId) return [userRoom(orgId, notification.recipientUserId)];
  const roles = Array.isArray(notification.recipientRoles) ? notification.recipientRoles : [];
  return roles.length > 0 ? roles.map((role) => roleRoom(orgId, role)) : orgRoom(orgId);
}
