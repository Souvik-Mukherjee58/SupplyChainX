// Purpose: Socket-driven notification feed with catch-up on reconnect so no event is missed.
// @ts-check
/// <reference types="vite/client" />
import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken } from '../api/client.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/operations.js').NotificationsListDto} NotificationsListDto */

function getSocketBaseUrl() {
  const apiBase = import.meta.env['VITE_API_URL'] || 'http://localhost:4000/api/v1';
  if (apiBase.startsWith('/')) {
    return window.location.origin;
  }
  try {
    return new URL(apiBase).origin;
  } catch {
    return 'http://localhost:4000';
  }
}

/** @param {boolean} isAuthenticated */
export function useNotificationFeed(isAuthenticated) {
  const queryClient = useQueryClient();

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

    const socket = io(getSocketBaseUrl(), {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    const refreshAll = () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
    };

    socket.on('notification:created', refreshAll);
    socket.on('notifications:synced', refreshAll);

    return () => {
      socket.disconnect();
    };
  }, [isAuthenticated, queryClient]);

  return { notifQuery, markReadMut, markAllMut };
}
