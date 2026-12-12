import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken } from '../api/client.js';
import { useAuth } from '../context/hooks.js';

function getSocketBaseUrl() {
  const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';
  if (apiBase.startsWith('/')) {
    return window.location.origin;
  }
  try {
    return new URL(apiBase).origin;
  } catch {
    return 'http://localhost:4000';
  }
}

function NotificationsPanel({ notifications, unreadCount, onMarkAll, onMarkOne }) {
  return (
    <div
      role="dialog"
      aria-label="Organization Notifications"
      className="absolute right-0 z-40 mt-2 w-96 rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Live Organization Alerts</h2>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAll}
            className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
          >
            Mark all read
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
          No notifications yet.
        </p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {notifications.map((n) => (
            <li
              key={n._id}
              className={`rounded-lg border p-2.5 text-xs ${
                n.isRead
                  ? 'border-slate-200 bg-slate-50/50 opacity-75 dark:border-slate-800 dark:bg-slate-950/30'
                  : 'border-sky-200 bg-sky-50/60 dark:border-sky-900 dark:bg-sky-950/30'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => onMarkOne(n._id)}
                    className="shrink-0 text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-400"
                  >
                    Mark read
                  </button>
                )}
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-300">{n.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NotificationsBell() {
  const { isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest('/notifications?page=1&limit=15'),
    enabled: isAuthenticated,
    refetchInterval: 30000,
  });

  const markReadMut = useMutation({
    mutationFn: (id) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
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

  const notifications = notifQuery.data?.data?.notifications || [];
  const unreadCount = notifQuery.data?.data?.unreadCount || 0;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="relative rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        Alerts
        {unreadCount > 0 && (
          <span
            data-testid="unread-notifications-badge"
            className="ml-1.5 inline-flex items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white"
          >
            {unreadCount}
            <span className="sr-only"> unread notifications</span>
          </span>
        )}
      </button>

      {open && (
        <NotificationsPanel
          notifications={notifications}
          unreadCount={unreadCount}
          onMarkAll={() => markAllMut.mutate()}
          onMarkOne={(id) => markReadMut.mutate(id)}
        />
      )}
    </div>
  );
}
