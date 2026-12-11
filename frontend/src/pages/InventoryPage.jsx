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
import { Modal } from '../components/Modal.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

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
    const payload = {
      type: values.type,
      productId: values.productId,
      warehouseId: values.warehouseId,
      notes: values.notes,
    };
    if (values.type === 'transfer') {
      payload.destinationWarehouseId = values.destinationWarehouseId;
      payload.quantity = Number(values.quantity);
    } else if (values.type === 'adjustment') {
      payload.quantityDelta = Number(values.quantityDelta);
      if (values.unitCostPaise !== undefined && values.unitCostPaise !== '') {
        payload.unitCostPaise = Number(values.unitCostPaise);
      }
    } else {
      payload.quantity = Number(values.quantity);
      if (
        values.type === 'receipt' &&
        values.unitCostPaise !== undefined &&
        values.unitCostPaise !== ''
      ) {
        payload.unitCostPaise = Number(values.unitCostPaise);
      }
    }
    return moveMut.mutateAsync(payload);
  };

  const balanceColumns = [
    { key: 'sku', header: 'SKU', render: (r) => r.product?.sku },
    { key: 'name', header: 'Product', render: (r) => r.product?.name },
    {
      key: 'warehouse',
      header: 'Warehouse',
      render: (r) => `${r.warehouse?.code} — ${r.warehouse?.name}`,
    },
    { key: 'quantity', header: 'Qty On Hand' },
    {
      key: 'avgCostPaise',
      header: 'Weighted Avg Cost',
      render: (r) => formatPaise(r.avgCostPaise),
    },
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

  const movementColumns = [
    { key: 'createdAt', header: 'Timestamp', render: (r) => formatDateTime(r.createdAt) },
    { key: 'type', header: 'Type' },
    { key: 'product', header: 'SKU', render: (r) => r.productId?.sku || '—' },
    { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '—' },
    { key: 'quantityDelta', header: 'Delta' },
    { key: 'totalCostPaise', header: 'Value', render: (r) => formatPaise(r.totalCostPaise) },
    { key: 'balanceAfter', header: 'Balance After' },
    { key: 'referenceType', header: 'Ref' },
  ];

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
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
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
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === 'balances'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-300 dark:border-slate-700'
            }`}
          >
            Balances
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('movements');
              setPage(1);
            }}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === 'movements'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-300 dark:border-slate-700'
            }`}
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

      {activeQuery.isLoading && <LoadingState message="Loading inventory..." />}
      {activeQuery.isError && (
        <ErrorState message={activeQuery.error.message} onRetry={() => activeQuery.refetch()} />
      )}
      {!activeQuery.isLoading && !activeQuery.isError && activeQuery.data.data.length === 0 && (
        <EmptyState
          title="No inventory records yet"
          description="Record a stock receipt or receive a purchase order to populate balances."
        />
      )}
      {!activeQuery.isLoading && !activeQuery.isError && activeQuery.data.data.length > 0 && (
        <DataTable
          columns={tab === 'balances' ? balanceColumns : movementColumns}
          rows={activeQuery.data.data}
          meta={activeQuery.data.meta}
          onPageChange={setPage}
        />
      )}

      <Modal open={modalOpen} title="Record Stock Movement" onClose={() => setModalOpen(false)}>
        {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
          <div>
            <label htmlFor="mov-type" className="block text-sm font-medium">
              Movement Type
            </label>
            <select
              id="mov-type"
              {...register('type')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="receipt">Receipt</option>
              <option value="issue">Issue</option>
              <option value="transfer">Transfer</option>
              <option value="adjustment">Adjustment</option>
            </select>
          </div>
          <div>
            <label htmlFor="mov-prod" className="block text-sm font-medium">
              Product
            </label>
            <select
              id="mov-prod"
              {...register('productId')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select product...</option>
              {(productsQuery.data?.data || []).map((p) => (
                <option key={p._id} value={p._id}>
                  {p.sku} — {p.name}
                </option>
              ))}
            </select>
            {errors.productId && (
              <p className="text-xs text-rose-600">{errors.productId.message}</p>
            )}
          </div>
          <div>
            <label htmlFor="mov-wh" className="block text-sm font-medium">
              {moveType === 'transfer' ? 'Source Warehouse' : 'Warehouse'}
            </label>
            <select
              id="mov-wh"
              {...register('warehouseId')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select warehouse...</option>
              {(warehousesQuery.data?.data || []).map((w) => (
                <option key={w._id} value={w._id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
            {errors.warehouseId && (
              <p className="text-xs text-rose-600">{errors.warehouseId.message}</p>
            )}
          </div>
          {moveType === 'transfer' && (
            <div>
              <label htmlFor="mov-dwh" className="block text-sm font-medium">
                Destination Warehouse
              </label>
              <select
                id="mov-dwh"
                {...register('destinationWarehouseId')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">Select destination...</option>
                {(warehousesQuery.data?.data || []).map((w) => (
                  <option key={w._id} value={w._id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {moveType === 'adjustment' ? (
            <div>
              <label htmlFor="mov-delta" className="block text-sm font-medium">
                Quantity Delta (positive or negative integer)
              </label>
              <input
                id="mov-delta"
                type="number"
                {...register('quantityDelta')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="mov-qty" className="block text-sm font-medium">
                Quantity (Integer)
              </label>
              <input
                id="mov-qty"
                type="number"
                {...register('quantity')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          )}
          {(moveType === 'receipt' || moveType === 'adjustment') && (
            <div>
              <label htmlFor="mov-cost" className="block text-sm font-medium">
                Unit Cost (Paise, optional)
              </label>
              <input
                id="mov-cost"
                type="number"
                {...register('unitCostPaise')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          )}
          <div>
            <label htmlFor="mov-notes" className="block text-sm font-medium">
              Notes
            </label>
            <input
              id="mov-notes"
              {...register('notes')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
          >
            {isSubmitting ? 'Posting movement...' : 'Submit Movement'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
