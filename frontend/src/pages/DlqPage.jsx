// Purpose: Dead-letter queue admin: inspect failed jobs and replay them.
// @ts-check
import { useState } from 'react';
import { DataTable } from '../components/DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuth } from '../context/hooks.js';
import { useDlqRecords, useReplayDlqMutation } from '../hooks/useOperationsQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { formatDate } from '../utils/formatters.js';

/** @typedef {import('../types/operations.js').DlqRecordDto} DlqRecordDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @param {{ row: DlqRecordDto, isPending: boolean, onReplay: (id: string) => void }} props
 */
function ReplayActionCell({ row, isPending, onReplay }) {
  if (row.status === 'REPLAYED') {
    return <span className="text-xs text-slate-500">Replayed</span>;
  }
  return (
    <button
      type="button"
      onClick={() => onReplay(row._id)}
      disabled={isPending}
      className="rounded bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-800 disabled:opacity-50"
    >
      Replay Job
    </button>
  );
}

/**
 * @param {boolean} canReplay
 * @param {boolean} isPending
 * @param {(id: string) => void} onReplay
 * @returns {TableColumn<DlqRecordDto>[]}
 */
function buildDlqColumns(canReplay, isPending, onReplay) {
  /** @type {TableColumn<DlqRecordDto>[]} */
  const base = [
    { key: 'jobName', header: 'Job Type' },
    { key: 'jobId', header: 'Job ID' },
    { key: 'attemptsMade', header: 'Attempts' },
    { key: 'errorMessage', header: 'Failure Reason' },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status || 'PENDING'} />,
    },
    { key: 'failedAt', header: 'Failed At', render: (r) => formatDate(r.failedAt) },
  ];
  if (!canReplay) return base;
  return [
    ...base,
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => <ReplayActionCell row={r} isPending={isPending} onReplay={onReplay} />,
    },
  ];
}

/**
 * @param {{
 *   query: ReturnType<typeof useDlqRecords>,
 *   columns: TableColumn<DlqRecordDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function DlqTableSection({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading dead-letter queue..." />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error?.message || 'Failed to load DLQ'}
        onRetry={() => query.refetch()}
      />
    );
  }
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="Dead-letter queue is empty"
        description="All background workflow jobs are executing without permanent failures."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

export function DlqPage() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [feedback, setFeedback] = useState('');
  const canReplay = hasPermission(permissions, 'dlq', 'replay');
  const query = useDlqRecords(page, statusFilter);
  const replayMut = useReplayDlqMutation({
    onSuccess: (id) => setFeedback(`Replayed dead-letter job ${id} cleanly.`),
    onError: (err) => setFeedback(err.message || 'Replay failed'),
  });
  const columns = buildDlqColumns(canReplay, replayMut.isPending, (id) => replayMut.mutate(id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Dead-Letter Queue (DLQ) Admin</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Inspect exhausted BullMQ worker jobs and safely trigger idempotent replays
          </p>
        </div>
        <select
          aria-label="Filter DLQ jobs by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">All DLQ Records</option>
          <option value="PENDING">PENDING</option>
          <option value="REPLAYED">REPLAYED</option>
        </select>
      </div>
      {feedback && (
        <p role="status" className="text-sm font-medium text-sky-700 dark:text-sky-300">
          {feedback}
        </p>
      )}
      <DlqTableSection query={query} columns={columns} onPageChange={setPage} />
    </div>
  );
}
