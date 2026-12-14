// Purpose: Shared procurement table section (loading, error, empty, rows) used by both tabs.
// @ts-check
import { DataTable } from './DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @template {Record<string, unknown>} T
 * @param {{
 *   activeQuery: import('@tanstack/react-query').UseQueryResult<ApiEnvelope<T[]>, Error>,
 *   tab: 'requisitions' | 'purchase-orders',
 *   columns: TableColumn<T>[],
 *   onPageChange: (page: number) => void
 * }} props
 */
export function ProcurementTableSection({ activeQuery, tab, columns, onPageChange }) {
  if (activeQuery.isLoading) return <LoadingState message="Loading procurement records..." />;
  if (activeQuery.isError) {
    return <ErrorState message={activeQuery.error.message} onRetry={() => activeQuery.refetch()} />;
  }
  const rows = activeQuery.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title={`No ${tab === 'requisitions' ? 'requisitions' : 'purchase orders'} yet`}
        description="Create a requisition and submit it for approval to initiate procurement."
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      rows={rows}
      meta={activeQuery.data?.meta}
      onPageChange={onPageChange}
    />
  );
}
