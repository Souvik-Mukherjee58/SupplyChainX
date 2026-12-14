// Purpose: Shipment list, creation, tracking sync and delay prediction.
// @ts-check
import { useState } from 'react';
import { DataTable } from '../components/DataTable.jsx';
import { CreateShipmentModal } from '../components/ShipmentModals.jsx';
import {
  DelayPredictionPanel,
  ShipmentTimelineModal,
} from '../components/ShipmentTimelineModal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuth } from '../context/hooks.js';
import { useShipmentMutations, useShipmentQueries } from '../hooks/useShipmentQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { formatDate } from '../utils/formatters.js';

/** @typedef {import('../components/ShipmentModals.jsx').ShipmentFormState} ShipmentFormState */
/** @typedef {import('../types/operations.js').DelayPredictionDto} DelayPredictionDto */
/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @param {{
 *   row: ShipmentDto,
 *   canUpdate: boolean,
 *   onTrack: (args: { id: string, action: string, delayHours?: number }) => void,
 *   onPredict: (id: string) => void,
 *   onShowHistory: (row: ShipmentDto) => void
 * }} props
 */
function ShipmentActionButtons({ row, canUpdate, onTrack, onPredict, onShowHistory }) {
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
 *   shipmentsQuery: ReturnType<typeof useShipmentQueries>['shipmentsQuery'],
 *   columns: TableColumn<ShipmentDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function ShipmentsListSection({ shipmentsQuery, columns, onPageChange }) {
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

/**
 * @param {{
 *   canUpdate: boolean,
 *   onTrack: (args: { id: string, action: string, delayHours?: number }) => void,
 *   onPredict: (id: string) => void,
 *   onShowHistory: (row: ShipmentDto) => void
 * }} params
 * @returns {TableColumn<ShipmentDto>[]}
 */
function buildShipmentColumns({ canUpdate, onTrack, onPredict, onShowHistory }) {
  return [
    { key: 'shipmentNumber', header: 'Shipment #' },
    { key: 'po', header: 'Purchase Order', render: (r) => r.purchaseOrderId?.poNumber || '-' },
    {
      key: 'carrier',
      header: 'Carrier (Simulated)',
      render: (r) => `${r.carrierCode} · ${r.trackingNumber}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <StatusBadge status={r.status} />
          {r.delayed && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              DELAYED
            </span>
          )}
        </div>
      ),
    },
    { key: 'eta', header: 'ETA', render: (r) => formatDate(r.eta) },
    {
      key: 'actions',
      header: 'Actions & ML Delay Risk',
      render: (r) => (
        <ShipmentActionButtons
          row={r}
          canUpdate={canUpdate}
          onTrack={onTrack}
          onPredict={onPredict}
          onShowHistory={onShowHistory}
        />
      ),
    },
  ];
}

/** @returns {DelayPredictionDto | null} */
const nullPrediction = () => null;
/** @returns {ShipmentDto | null} */
const nullShipment = () => null;
/** @returns {ShipmentFormState} */
const initialShipmentForm = () => ({
  purchaseOrderId: '',
  carrierCode: 'SIM-EXPRESS',
  origin: '',
  distanceKm: 450,
  simulatedDelayHours: 0,
});

function useShipmentsController() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedPrediction, setSelectedPrediction] = useState(nullPrediction);
  const [selectedTimeline, setSelectedTimeline] = useState(nullShipment);
  const [formState, setFormState] = useState(initialShipmentForm);
  const [actionError, setActionError] = useState('');

  const { shipmentsQuery, posQuery } = useShipmentQueries(page, modalOpen);
  const { createMut, trackMut, predictMut } = useShipmentMutations({
    onCreateSuccess: () => {
      setModalOpen(false);
      setActionError('');
    },
    onPredicted: (pred) => setSelectedPrediction(pred),
    onError: (err) => setActionError(err.message),
  });

  const handleCreateSubmit = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    setActionError('');
    createMut.mutate({
      purchaseOrderId: formState.purchaseOrderId,
      carrierCode: formState.carrierCode,
      ...(formState.origin.trim() ? { origin: formState.origin.trim() } : {}),
      distanceKm: Number(formState.distanceKm) || 450,
      simulatedDelayHours: Number(formState.simulatedDelayHours) || 0,
    });
  };

  const columns = buildShipmentColumns({
    canUpdate: hasPermission(permissions, 'shipments', 'update'),
    onTrack: (args) => trackMut.mutate(args),
    onPredict: (id) => predictMut.mutate(id),
    onShowHistory: setSelectedTimeline,
  });

  return {
    permissions,
    setPage,
    modalOpen,
    setModalOpen,
    selectedPrediction,
    setSelectedPrediction,
    selectedTimeline,
    setSelectedTimeline,
    formState,
    setFormState,
    actionError,
    shipmentsQuery,
    posQuery,
    createMut,
    handleCreateSubmit,
    columns,
  };
}

export function ShipmentsPage() {
  const ctrl = useShipmentsController();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Shipments & Delivery Delay ML</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Simulated carrier tracking with calibrated ML delivery-delay scoring
          </p>
        </div>
        {hasPermission(ctrl.permissions, 'shipments', 'create') && (
          <button
            type="button"
            onClick={() => ctrl.setModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Create Shipment
          </button>
        )}
      </div>
      {ctrl.actionError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {ctrl.actionError}
        </div>
      )}
      <DelayPredictionPanel
        prediction={ctrl.selectedPrediction}
        onDismiss={() => ctrl.setSelectedPrediction(null)}
      />
      <ShipmentsListSection
        shipmentsQuery={ctrl.shipmentsQuery}
        columns={ctrl.columns}
        onPageChange={ctrl.setPage}
      />
      <CreateShipmentModal
        open={ctrl.modalOpen}
        onClose={() => ctrl.setModalOpen(false)}
        formState={ctrl.formState}
        setFormState={ctrl.setFormState}
        onSubmit={ctrl.handleCreateSubmit}
        isPending={ctrl.createMut.isPending}
        purchaseOrders={ctrl.posQuery.data?.data || []}
      />
      <ShipmentTimelineModal
        shipment={ctrl.selectedTimeline}
        onClose={() => ctrl.setSelectedTimeline(null)}
      />
    </div>
  );
}
