import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { movementSchema } from '../schemas/index.js';
import { formatDateTime, formatPaise } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import { MovementModal } from '../components/MovementModal.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

function buildMovementPayload(values) {
  const payload = {
    type: values.type,
    productId: values.productId,
    warehouseId: values.warehouseId,
    notes: values.notes,
  };
  if (values.type === 'transfer') {
    payload.destinationWarehouseId = values.destinationWarehouseId;
    payload.quantity = Number(values.quantity);
    return payload;
  }
  if (values.type === 'adjustment') {
    payload.quantityDelta = Number(values.quantityDelta);
    if (values.unitCostPaise !== undefined && values.unitCostPaise !== '') {
      payload.unitCostPaise = Number(values.unitCostPaise);
    }
    return payload;
  }
  payload.quantity = Number(values.quantity);
  if (
    values.type === 'receipt' &&
    values.unitCostPaise !== undefined &&
    values.unitCostPaise !== ''
  ) {
    payload.unitCostPaise = Number(values.unitCostPaise);
  }
  return payload;
}

const BALANCE_COLUMNS = [
  { key: 'sku', header: 'SKU', render: (r) => r.product?.sku },
  { key: 'name', header: 'Product', render: (r) => r.product?.name },
  {
    key: 'warehouse',
    header: 'Warehouse',
    render: (r) => `${r.warehouse?.code} — ${r.warehouse?.name}`,
  },
  { key: 'quantity', header: 'Qty On Hand' },
  { key: 'avgCostPaise', header: 'Weighted Avg Cost', render: (r) => formatPaise(r.avgCostPaise) },
  { key: 'totalValuePaise', header: 'Valuation', render: (r) => formatPaise(r.totalValuePaise) },
  {
    key: 'status',
    header: 'Stock Status',
    render: (r) => (
      <StatusBadge
        status={r.isLowStock ? 'LOW_STOCK' : 'OK'}
        label={r.isLowStock ? `Low (<= ${r.product?.reorderPoint})` : 'Healthy'}
      />
    ),
  },
];

const MOVEMENT_COLUMNS = [
  { key: 'createdAt', header: 'Timestamp', render: (r) => formatDateTime(r.createdAt) },
  { key: 'type', header: 'Type' },
  { key: 'product', header: 'SKU', render: (r) => r.productId?.sku || '—' },
  { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '—' },
  { key: 'quantityDelta', header: 'Delta' },
  { key: 'totalCostPaise', header: 'Value', render: (r) => formatPaise(r.totalCostPaise) },
  { key: 'balanceAfter', header: 'Balance After' },
  { key: 'referenceType', header: 'Ref' },
];

function InventoryContentSection({ activeQuery, tab, onPageChange }) {
  if (activeQuery.isLoading) return <LoadingState message="Loading inventory..." />;
  if (activeQuery.isError) {
    return <ErrorState message={activeQuery.error.message} onRetry={() => activeQuery.refetch()} />;
  }
  const rows = activeQuery.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No inventory records yet"
        description="Record a stock receipt or receive a purchase order to populate balances."
      />
    );
  }
  return (
    <DataTable
      columns={tab === 'balances' ? BALANCE_COLUMNS : MOVEMENT_COLUMNS}
      rows={rows}
      meta={activeQuery.data.meta}
      onPageChange={onPageChange}
    />
  );
}

export function InventoryPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('balances');
  const [page, setPage] = useState(1);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const canMove = hasPermission(permissions, 'inventory', 'move');

  const balancesQuery = useQuery({
    queryKey: ['inventory', 'balances', page, lowStockOnly],
    queryFn: () =>
      apiRequest(`/inventory/balances?page=${page}&limit=10&lowStockOnly=${lowStockOnly}`),
    enabled: tab === 'balances',
  });
  const movementsQuery = useQuery({
    queryKey: ['inventory', 'movements', page],
    queryFn: () => apiRequest(`/inventory/movements?page=${page}&limit=10`),
    enabled: tab === 'movements',
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'all'],
    queryFn: () => apiRequest('/products?page=1&limit=100'),
    enabled: canMove,
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'all'],
    queryFn: () => apiRequest('/warehouses?page=1&limit=100'),
    enabled: canMove,
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(movementSchema),
    defaultValues: { type: 'receipt', quantity: 10 },
  });

  const moveType = useWatch({ control, name: 'type' });

  const moveMut = useMutation({
    mutationFn: (body) => apiRequest('/inventory/movements', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      reset({ type: 'receipt', quantity: 10 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const onSubmit = (values) => {
    setFormError('');
    return moveMut.mutateAsync(buildMovementPayload(values));
  };

  const activeQuery = tab === 'balances' ? balancesQuery : movementsQuery;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Inventory &amp; Stock Movements</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Weighted average cost valuation and transactional stock ledger
          </p>
        </div>
        {canMove && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Record Movement
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('balances');
              setPage(1);
            }}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'balances' ? 'bg-sky-700 text-white' : 'border border-slate-300 dark:border-slate-700'}`}
          >
            Balances
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('movements');
              setPage(1);
            }}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'movements' ? 'bg-sky-700 text-white' : 'border border-slate-300 dark:border-slate-700'}`}
          >
            Movement History
          </button>
        </div>

        {tab === 'balances' && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => {
                setLowStockOnly(e.target.checked);
                setPage(1);
              }}
            />
            Low-stock only
          </label>
        )}
      </div>

      <InventoryContentSection activeQuery={activeQuery} tab={tab} onPageChange={setPage} />

      <MovementModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        formError={formError}
        handleSubmit={handleSubmit}
        onSubmit={onSubmit}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
        moveType={moveType}
        products={productsQuery.data?.data || []}
        warehouses={warehousesQuery.data?.data || []}
      />
    </div>
  );
}
