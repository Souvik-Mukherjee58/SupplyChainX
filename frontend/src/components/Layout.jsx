// Purpose: App shell (navigation filtered by permission, theme, notifications) around routed pages.
// @ts-check
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth, useTheme } from '../context/hooks.js';
import { hasPermission, ROLE_LABELS } from '../permissions/rbac.js';
import { NotificationsBell } from './NotificationsBell.jsx';

/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', resource: 'dashboard', action: 'read' },
  { to: '/warehouses', label: 'Warehouses', resource: 'warehouses', action: 'read' },
  { to: '/suppliers', label: 'Suppliers', resource: 'suppliers', action: 'read' },
  { to: '/products', label: 'Products & SKUs', resource: 'products', action: 'read' },
  { to: '/inventory', label: 'Inventory', resource: 'inventory', action: 'read' },
  { to: '/procurement', label: 'Procurement', resource: 'requisitions', action: 'read' },
  { to: '/shipments', label: 'Shipments', resource: 'shipments', action: 'read' },
  { to: '/anomalies', label: 'Anomalies', resource: 'anomalies', action: 'read' },
  { to: '/forecast', label: 'Demand Forecast', resource: 'forecasts', action: 'read' },
  { to: '/dlq', label: 'DLQ Admin', resource: 'dlq', action: 'read' },
  { to: '/team', label: 'Team & Audit', resource: 'users', action: 'read' },
];

/**
 * @param {{
 *   orgName: string,
 *   permissions: PermissionsMap | null
 * }} props
 */
function SidebarNav({ orgName, permissions }) {
  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.to === '/team') {
      return (
        hasPermission(permissions, 'users', 'read') || hasPermission(permissions, 'audit', 'read')
      );
    }
    return hasPermission(permissions, item.resource, item.action);
  });

  return (
    <aside className="w-full border-b border-slate-200 bg-white md:w-64 md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div>
          <span className="text-lg font-bold tracking-tight text-sky-700 dark:text-sky-400">
            SupplyChainX
          </span>
          <p className="text-xs text-slate-500 dark:text-slate-400">{orgName}</p>
        </div>
      </div>
      <nav aria-label="Primary Navigation" className="flex flex-wrap gap-1 p-3 md:flex-col">
        {visibleNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              `rounded-lg px-3 py-2 text-sm font-medium transition ${
                isActive
                  ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}

/**
 * @param {{
 *   userName: string,
 *   roleLabel: string,
 *   theme: 'light' | 'dark',
 *   onToggleTheme: () => void,
 *   onLogout: () => void
 * }} props
 */
function TopBar({ userName, roleLabel, theme, onToggleTheme, onLogout }) {
  return (
    <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="text-sm text-slate-600 dark:text-slate-300">
        Signed in as <strong className="font-semibold">{userName}</strong> ({roleLabel})
      </div>
      <div className="flex items-center gap-3">
        <NotificationsBell />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Light Mode (switch theme)' : 'Dark Mode (switch theme)'}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          Logout
        </button>
      </div>
    </header>
  );
}

export function Layout() {
  const { user, organization, permissions, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const roleLabel = user?.role ? ROLE_LABELS[user.role] || user.role : '';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-sky-700 focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to main content
      </a>
      <div className="flex min-h-screen flex-col md:flex-row">
        <SidebarNav orgName={organization?.name || 'Workspace'} permissions={permissions} />
        <div className="flex flex-1 flex-col">
          <TopBar
            userName={user?.name || ''}
            roleLabel={roleLabel}
            theme={theme}
            onToggleTheme={toggleTheme}
            onLogout={logout}
          />
          <main id="main-content" className="flex-1 p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
