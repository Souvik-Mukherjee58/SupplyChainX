// Purpose: Shipment row actions and the list section (loading/error/empty/table), kept apart from the page's state wiring.
// @ts-check
import { DataTable } from './DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */
/** @typedef {ReturnType<typeof import('../hooks/useShipmentQueries.js').useShipmentQueries>} ShipmentQueries */

/**
 * @param {{
 *   row: ShipmentDto,
 *   canUpdate: boolean,
 *   onTrack: (args: { id: string, action: string, delayHours?: number }) => void,
 *   onPredict: (id: string) => void,
 *   onShowHistory: (row: ShipmentDto) => void
 * }} props
 */
export function ShipmentActionButtons({ row, canUpdate, onTrack, onPredict, onShowHistory }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {canUpdate && row.status !== 'DELIVERED' && (
        <>
          <button
            type="button"
            onClick={() => onTrack({ id: row._id, action: 'advance' })}
            className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Advance
          </button>
          <button
            type="button"
            onClick={() => onTrack({ id: row._id, action: 'delay', delayHours: 48 })}
            className="rounded border border-amber-300 px-2 py-1 text-xs text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300 dark:hover:bg-amber-950/40"
          >
            Simulate Delay
          </button>
          <button
            type="button"
            onClick={() => onTrack({ id: row._id, action: 'deliver' })}
            className="rounded border border-emerald-300 px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
          >
            Mark Delivered
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => onPredict(row._id)}
        className="rounded bg-sky-700 px-2 py-1 text-xs font-medium text-white hover:bg-sky-800"
      >
        Predict Delay Risk
      </button>
      <button
        type="button"
        onClick={() => onShowHistory(row)}
        className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        History ({row.statusHistory?.length || 0})
      </button>
    </div>
  );
}

/**
 * @param {{
 *   shipmentsQuery: ShipmentQueries['shipmentsQuery'],
 *   columns: TableColumn<ShipmentDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
export function ShipmentsListSection({ shipmentsQuery, columns, onPageChange }) {
  if (shipmentsQuery.isLoading) return <LoadingState message="Loading shipments..." />;
  if (shipmentsQuery.isError) {
    return (
      <ErrorState
        message={shipmentsQuery.error?.message || 'Failed to load shipments'}
        onRetry={() => shipmentsQuery.refetch()}
      />
    );
  }
  const rows = shipmentsQuery.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No shipments tracked yet"
        description="Create a simulated carrier shipment against an approved purchase order."
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      rows={rows}
      meta={shipmentsQuery.data?.meta}
      onPageChange={onPageChange}
    />
  );
}
