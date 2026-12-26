// Purpose: Live notification menu fed by the socket feed, with unread count and mark-as-read.
// @ts-check
import { useState } from 'react';
import { useAuth } from '../context/hooks.js';
import { useNotificationFeed } from '../hooks/useNotificationFeed.js';

/** @typedef {import('../types/operations.js').NotificationDto} NotificationDto */

/**
 * @param {{
 *   notifications: NotificationDto[],
 *   unreadCount: number,
 *   onMarkAll: () => void,
 *   onMarkOne: (id: string) => void
 * }} props
 */
function NotificationsPanel({ notifications, unreadCount, onMarkAll, onMarkOne }) {
  return (
    <div
      role="dialog"
      aria-label="Organization Notifications"
      className="absolute right-0 z-40 mt-2 w-96 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Live Organization Alerts</h2>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAll}
            className="text-xs font-medium text-primary-strong hover:underline"
          >
            Mark all read
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">No notifications yet.</p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {notifications.map((n) => (
            <li
              key={n._id}
              className={`rounded-lg border p-2.5 text-xs ${
                n.isRead
                  ? 'border-border bg-background opacity-75'
                  : 'border-primary/30 bg-primary-soft/40'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-foreground">{n.title}</span>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => onMarkOne(n._id)}
                    className="shrink-0 text-[11px] font-medium text-primary-strong hover:underline"
                  >
                    Mark read
                  </button>
                )}
              </div>
              <p className="mt-1 text-foreground">{n.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NotificationsBell() {
  const { isAuthenticated, reloadSession } = useAuth();
  const [open, setOpen] = useState(false);
  const { notifQuery, markReadMut, markAllMut } = useNotificationFeed(isAuthenticated, {
    onRoleChanged: () => void reloadSession?.().catch(() => undefined),
  });

  const notifications = notifQuery.data?.data?.notifications || [];
  const unreadCount = notifQuery.data?.data?.unreadCount || 0;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="relative rounded-lg border border-input px-3 py-1.5 text-xs font-medium hover:bg-accent"
      >
        Alerts
        {unreadCount > 0 && (
          <span
            data-testid="unread-notifications-badge"
            className="ml-1.5 inline-flex items-center justify-center rounded-full bg-danger-solid px-1.5 py-0.5 text-[10px] font-bold text-danger-foreground"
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
