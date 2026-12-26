// Purpose: App shell (navigation filtered by permission, theme, notifications) around routed pages.
// @ts-check
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/hooks.js';
import { hasPermission, ROLE_LABELS } from '../permissions/rbac.js';
import { NotificationsBell } from './NotificationsBell.jsx';
import { ThemeControls } from './ThemeControls.jsx';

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
    <aside className="w-full border-b border-border bg-card md:w-64 md:border-b-0 md:border-r">
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <div>
          <span className="text-lg font-bold tracking-tight text-primary-strong">SupplyChainX</span>
          <p className="text-xs text-muted-foreground">{orgName}</p>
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
                isActive ? 'bg-primary-soft text-primary-strong' : 'text-foreground hover:bg-accent'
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
 *   onLogout: () => void
 * }} props
 */
function TopBar({ userName, roleLabel, onLogout }) {
  return (
    <header className="flex items-center justify-between border-b border-border bg-card px-6 py-3">
      <div className="text-sm text-muted-foreground">
        Signed in as <strong className="font-semibold">{userName}</strong> ({roleLabel})
      </div>
      <div className="flex items-center gap-3">
        <NotificationsBell />
        <ThemeControls />
        <button
          type="button"
          onClick={onLogout}
          className="rounded-lg bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/80"
        >
          Logout
        </button>
      </div>
    </header>
  );
}

export function Layout() {
  const { user, organization, permissions, logout } = useAuth();
  const roleLabel = user?.role ? ROLE_LABELS[user.role] || user.role : '';

  return (
    <div className="min-h-screen bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary-solid focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to main content
      </a>
      <div className="flex min-h-screen flex-col md:flex-row">
        <SidebarNav orgName={organization?.name || 'Workspace'} permissions={permissions} />
        <div className="flex flex-1 flex-col">
          <TopBar userName={user?.name || ''} roleLabel={roleLabel} onLogout={logout} />
          <main id="main-content" className="flex-1 p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
