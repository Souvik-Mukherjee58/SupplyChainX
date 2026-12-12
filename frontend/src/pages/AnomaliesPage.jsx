import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { formatDate } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function AnomaliesPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');

  const canAck = hasPermission(permissions, 'anomalies', 'acknowledge');

  const query = useQuery({
    queryKey: ['anomalies', page, statusFilter],
    queryFn: () =>
      apiRequest(
        `/anomalies?page=${page}&limit=10${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`
      ),
  });

  const ackMut = useMutation({
    mutationFn: (id) =>
      apiRequest(`/anomalies/${id}/acknowledge`, {
        method: 'POST',
        body: { notes: 'Reviewed by manager' },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['anomalies'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const columns = [
    {
      key: 'product',
      header: 'Product SKU',
      render: (r) => (r.productId ? `${r.productId.sku} (${r.productId.name})` : '-'),
    },
    {
      key: 'warehouse',
      header: 'Warehouse',
      render: (r) => r.warehouseId?.code || '-',
    },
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
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    { key: 'createdAt', header: 'Detected At', render: (r) => formatDate(r.createdAt) },
    ...(canAck
      ? [
          {
            key: 'actions',
            header: 'Actions',
            render: (r) =>
              r.status === 'OPEN' ? (
                <button
                  type="button"
                  onClick={() => ackMut.mutate(r._id)}
                  className="rounded bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-800"
                >
                  Acknowledge
                </button>
              ) : (
                <span className="text-xs text-slate-500">Acknowledged</span>
              ),
          },
        ]
      : []),
  ];

  const rows = query.data?.data || [];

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
        </select>
      </div>

      {query.isLoading ? (
        <LoadingState message="Loading anomaly alerts..." />
      ) : query.isError ? (
        <ErrorState
          message={query.error?.message || 'Failed to load anomaly alerts'}
          onRetry={() => query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No inventory anomalies detected"
          description="Stock movements are operating within baseline statistical thresholds."
        />
      ) : (
        <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={setPage} />
      )}
    </div>
  );
}
