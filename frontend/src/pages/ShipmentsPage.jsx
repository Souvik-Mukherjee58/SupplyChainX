import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { formatDate } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import {
  CreateShipmentModal,
  DelayPredictionPanel,
  ShipmentTimelineModal,
} from '../components/ShipmentModals.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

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

export function ShipmentsPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedPrediction, setSelectedPrediction] = useState(null);
  const [selectedTimeline, setSelectedTimeline] = useState(null);
  const [formState, setFormState] = useState({
    purchaseOrderId: '',
    carrierCode: 'SIM-EXPRESS',
    origin: '',
    distanceKm: 450,
    simulatedDelayHours: 0,
  });
  const [actionError, setActionError] = useState('');

  const canCreate = hasPermission(permissions, 'shipments', 'create');
  const canUpdate = hasPermission(permissions, 'shipments', 'update');

  const shipmentsQuery = useQuery({
    queryKey: ['shipments', page],
    queryFn: () => apiRequest(`/shipments?page=${page}&limit=10`),
  });

  const posQuery = useQuery({
    queryKey: ['purchase-orders-for-shipment'],
    queryFn: () => apiRequest('/procurement/purchase-orders?page=1&limit=50'),
    enabled: modalOpen,
  });

  const createMut = useMutation({
    mutationFn: (body) =>
      apiRequest('/shipments', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': `ui-shp-${crypto.randomUUID()}` },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      setModalOpen(false);
      setActionError('');
    },
    onError: (err) => setActionError(err.message),
  });

  const trackMut = useMutation({
    mutationFn: ({ id, action, delayHours }) =>
      apiRequest(`/shipments/${id}/track`, {
        method: 'POST',
        body: { action, ...(delayHours ? { delayHours } : {}) },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (err) => setActionError(err.message),
  });

  const predictMut = useMutation({
    mutationFn: (id) =>
      apiRequest(`/shipments/${id}/predict-delay`, {
        method: 'POST',
        body: { weatherRiskScore: 0.45 },
      }),
    onSuccess: (res) => {
      setSelectedPrediction(res.data);
      queryClient.invalidateQueries({ queryKey: ['shipments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => setActionError(err.message),
  });

  const handleCreateSubmit = (e) => {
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

  const columns = [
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
          onTrack={(args) => trackMut.mutate(args)}
          onPredict={(id) => predictMut.mutate(id)}
          onShowHistory={setSelectedTimeline}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Shipments & Delivery Delay ML</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Simulated carrier tracking with calibrated ML delivery-delay scoring
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Create Shipment
          </button>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {actionError}
        </div>
      )}

      <DelayPredictionPanel
        prediction={selectedPrediction}
        onDismiss={() => setSelectedPrediction(null)}
      />

      <ShipmentsListSection
        shipmentsQuery={shipmentsQuery}
        columns={columns}
        onPageChange={setPage}
      />

      <CreateShipmentModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        formState={formState}
        setFormState={setFormState}
        onSubmit={handleCreateSubmit}
        isPending={createMut.isPending}
        purchaseOrders={posQuery.data?.data || []}
      />
      <ShipmentTimelineModal
        shipment={selectedTimeline}
        onClose={() => setSelectedTimeline(null)}
      />
    </div>
  );
}
