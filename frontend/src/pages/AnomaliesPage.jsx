// Purpose: Inventory anomaly list with filters, acknowledgement and resolution.
// @ts-check
import { useState } from 'react';
import { ActionError } from '../components/ActionError.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuth } from '../context/hooks.js';
import {
  useAcknowledgeAnomaly,
  useAnomaliesList,
  useResolveAnomaly,
} from '../hooks/useOperationsQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { formatDate } from '../utils/formatters.js';

/** @typedef {import('../types/operations.js').AnomalyAlertDto} AnomalyAlertDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * The actions an alert still allows (L3): acknowledge while OPEN, resolve while OPEN or
 * ACKNOWLEDGED, none once RESOLVED.
 * @param {{ row: AnomalyAlertDto, onAcknowledge: (id: string) => void, onResolve: (id: string) => void }} props
 */
function AnomalyActions({ row, onAcknowledge, onResolve }) {
  if (row.status === 'RESOLVED') return <span className="text-xs text-slate-500">Resolved</span>;
  return (
    <div className="flex items-center gap-2">
      {row.status === 'OPEN' ? (
        <button
          type="button"
          onClick={() => onAcknowledge(row._id)}
          className="rounded bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-800"
        >
          Acknowledge
        </button>
      ) : (
        <span className="text-xs text-slate-500">Acknowledged</span>
      )}
      <button
        type="button"
        onClick={() => onResolve(row._id)}
        className="rounded border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
      >
        Resolve
      </button>
    </div>
  );
}

/**
 * @param {boolean} canAck
 * @param {(id: string) => void} onAcknowledge
 * @param {(id: string) => void} onResolve
 * @returns {TableColumn<AnomalyAlertDto>[]}
 */
function buildAnomalyColumns(canAck, onAcknowledge, onResolve) {
  /** @type {TableColumn<AnomalyAlertDto>[]} */
  const base = [
    {
      key: 'product',
      header: 'Product SKU',
      render: (r) => (r.productId ? `${r.productId.sku} (${r.productId.name})` : '-'),
    },
    { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '-' },
    {
      key: 'score',
      header: 'Score / Model (Synthetic)',
      render: (r) => (
        <div>
          <span className="font-semibold">{r.anomalyScore}</span>
          <div className="text-[11px] text-slate-500">
            {r.algorithm} ·{' '}
            <span className="text-amber-700 dark:text-amber-300">
              {r.datasetLabel || 'synthetic'}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      render: (r) => <StatusBadge status={r.severity?.toUpperCase() || 'WARNING'} />,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'createdAt', header: 'Detected At', render: (r) => formatDate(r.createdAt) },
  ];
  if (!canAck) return base;
  return [
    ...base,
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => <AnomalyActions row={r} onAcknowledge={onAcknowledge} onResolve={onResolve} />,
    },
  ];
}

/**
 * @param {{
 *   query: ReturnType<typeof useAnomaliesList>,
 *   columns: TableColumn<AnomalyAlertDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function AnomaliesTableSection({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading anomaly alerts..." />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error?.message || 'Failed to load anomaly alerts'}
        onRetry={() => query.refetch()}
      />
    );
  }
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No inventory anomalies detected"
        description="Stock movements are operating within baseline statistical thresholds."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

export function AnomaliesPage() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const canAck = hasPermission(permissions, 'anomalies', 'acknowledge');
  const query = useAnomaliesList(page, statusFilter);
  const ackMut = useAcknowledgeAnomaly();
  const resolveMut = useResolveAnomaly();
  const columns = buildAnomalyColumns(
    canAck,
    // F1: each action clears the other's error, so the page shows the latest refusal only.
    (id) => {
      resolveMut.reset();
      ackMut.mutate(id);
    },
    (id) => {
      ackMut.reset();
      resolveMut.mutate(id);
    }
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Inventory Anomaly Alerts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Automated stock-movement outlier detection (trained on{' '}
            <strong className="text-amber-700 dark:text-amber-300">synthetic</strong> baseline with
            injected anomalies)
          </p>
        </div>
        <select
          aria-label="Filter anomalies by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">All Statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
          <option value="RESOLVED">RESOLVED</option>
        </select>
      </div>
      <ActionError message={resolveMut.error?.message ?? ackMut.error?.message ?? ''} />
      <AnomaliesTableSection query={query} columns={columns} onPageChange={setPage} />
    </div>
  );
}
