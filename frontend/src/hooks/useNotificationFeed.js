// Purpose: Socket-driven notification feed with catch-up on reconnect so no event is missed.
// @ts-check
/// <reference types="vite/client" />
import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, apiRequest, getAccessToken } from '../api/client.js';
import { openNotificationSocket } from './notificationSocket.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/operations.js').NotificationsListDto} NotificationsListDto */

function getSocketBaseUrl() {
  const apiBase = API_BASE;
  if (apiBase.startsWith('/')) {
    return window.location.origin;
  }
  try {
    return new URL(apiBase).origin;
  } catch {
    return 'http://localhost:4000';
  }
}

/**
 * @param {boolean} isAuthenticated
 * @param {{ onRoleChanged?: () => void }} [options] G11: called when the server reports that
 *   this user's role changed, to reload the session's permissions
 */
export function useNotificationFeed(isAuthenticated, { onRoleChanged } = {}) {
  const queryClient = useQueryClient();
  // The latest callback, without reconnecting the socket when its identity changes.
  const roleChanged = useRef(onRoleChanged);
  useEffect(() => {
    roleChanged.current = onRoleChanged;
  }, [onRoleChanged]);
  const listensForRole = Boolean(onRoleChanged);

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: ({ signal }) => {
      /** @type {Promise<ApiEnvelope<NotificationsListDto>>} */
      const req = apiRequest('/notifications?page=1&limit=15', { signal });
      return req;
    },
    enabled: isAuthenticated,
    refetchInterval: 30000,
  });

  const markReadMut = useMutation({
    mutationFn: (/** @type {string} */ id) =>
      apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllMut = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  useEffect(() => {
    const token = getAccessToken();
    if (!isAuthenticated || !token) return undefined;

    const refreshAll = () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      // F21: the requisition lists live under ['procurement'] (an auto-reorder draft may be new).
      queryClient.invalidateQueries({ queryKey: ['procurement'] });
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
    };
    const socket = openNotificationSocket(getSocketBaseUrl(), token, {
      'notification:created': refreshAll,
      'notifications:synced': refreshAll,
      ...(listensForRole ? { 'session:role_changed': () => roleChanged.current?.() } : {}),
    });

    return () => {
      socket.disconnect();
    };
  }, [isAuthenticated, queryClient, listensForRole]);

  return { notifQuery, markReadMut, markAllMut };
}
