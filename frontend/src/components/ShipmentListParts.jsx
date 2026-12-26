// Purpose: Shipment row actions and the list section (loading/error/empty/table), kept apart from the page's state wiring.
// @ts-check
import { DataTable } from './DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */

/** The statuses a shipment can be cancelled from (before its last leg). */
const CANCELLABLE = ['LABEL_CREATED', 'IN_TRANSIT', 'DELAYED'];
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */
/** @typedef {ReturnType<typeof import('../hooks/useShipmentQueries.js').useShipmentQueries>} ShipmentQueries */

/**
 * The simulated carrier's tracking events for an open shipment.
 * @param {{ row: ShipmentDto, onTrack: (args: { id: string, action: string, delayHours?: number, version?: number | undefined }) => void }} props
 */
function TrackButtons({ row, onTrack }) {
  return (
    <>
      <button
        type="button"
        onClick={() => onTrack({ id: row._id, action: 'advance', version: row.version })}
        className="rounded border border-input px-2 py-1 text-xs hover:bg-accent"
      >
        Advance
      </button>
      <button
        type="button"
        onClick={() =>
          onTrack({ id: row._id, action: 'delay', delayHours: 48, version: row.version })
        }
        className="rounded border border-warning/50 px-2 py-1 text-xs text-warning-strong hover:bg-warning-soft"
      >
        Simulate Delay
      </button>
      <button
        type="button"
        onClick={() => onTrack({ id: row._id, action: 'deliver', version: row.version })}
        className="rounded border border-success/50 px-2 py-1 text-xs text-success-strong hover:bg-success-soft"
      >
        Mark Delivered
      </button>
    </>
  );
}

/**
 * @param {{
 *   row: ShipmentDto,
 *   canUpdate: boolean,
 *   onTrack: (args: { id: string, action: string, delayHours?: number, version?: number | undefined }) => void,
 *   onPredict: (id: string) => void,
 *   onShowHistory: (row: ShipmentDto) => void,
 *   onCancel: (row: ShipmentDto) => void
 * }} props
 */
export function ShipmentActionButtons({
  row,
  canUpdate,
  onTrack,
  onPredict,
  onShowHistory,
  onCancel,
}) {
  const isFinal = row.status === 'DELIVERED' || row.status === 'CANCELLED';
  return (
    <div className="flex flex-wrap gap-1.5">
      {canUpdate && !isFinal && <TrackButtons row={row} onTrack={onTrack} />}
      {/* L2: cancellable until the last leg (the state machine's rule). */}
      {canUpdate && CANCELLABLE.includes(row.status) && (
        <button
          type="button"
          onClick={() => onCancel(row)}
          className="rounded border border-danger/40 px-2 py-1 text-xs text-danger-strong hover:bg-danger-soft"
        >
          Cancel Shipment
        </button>
      )}
      <button
        type="button"
        onClick={() => onPredict(row._id)}
        className="rounded bg-primary-solid px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary-solid-hover"
      >
        Predict Delay Risk
      </button>
      <button
        type="button"
        onClick={() => onShowHistory(row)}
        className="rounded border border-input px-2 py-1 text-xs hover:bg-accent"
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
