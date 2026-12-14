// Purpose: Inventory balances and movement history, with movement recording for permitted roles.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { DataTable } from '../components/DataTable.jsx';
import { MovementModal } from '../components/MovementModal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuth } from '../context/hooks.js';
import { useInventoryQueries, useRecordMovementMutation } from '../hooks/useInventoryQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { movementSchema } from '../schemas/index.js';
import { formatDateTime, formatPaise } from '../utils/formatters.js';
import { settleHandled } from '../utils/mutations.js';

/** @typedef {import('../schemas/index.js').MovementFormValues} MovementFormValues */
/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').InventoryBalanceDto} InventoryBalanceDto */
/** @typedef {import('../types/api.js').StockMovementDto} StockMovementDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/** @param {MovementFormValues} values */
function buildMovementPayload(values) {
  const base = {
    type: values.type,
    productId: values.productId,
    warehouseId: values.warehouseId,
    notes: values.notes,
  };
  if (values.type === 'transfer') {
    return {
      ...base,
      destinationWarehouseId: values.destinationWarehouseId,
      quantity: Number(values.quantity),
    };
  }
  if (values.type === 'adjustment') {
    return {
      ...base,
      quantityDelta: Number(values.quantityDelta),
      ...(values.unitCostPaise !== undefined
        ? { unitCostPaise: Number(values.unitCostPaise) }
        : {}),
    };
  }
  return {
    ...base,
    quantity: Number(values.quantity),
    ...(values.type === 'receipt' && values.unitCostPaise !== undefined
      ? { unitCostPaise: Number(values.unitCostPaise) }
      : {}),
  };
}

/** @type {TableColumn<InventoryBalanceDto>[]} */
const BALANCE_COLUMNS = [
  { key: 'sku', header: 'SKU', render: (r) => r.product?.sku },
  { key: 'name', header: 'Product', render: (r) => r.product?.name },
  {
    key: 'warehouse',
    header: 'Warehouse',
    render: (r) => `${r.warehouse?.code ?? ''} — ${r.warehouse?.name ?? ''}`,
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

/** @type {TableColumn<StockMovementDto>[]} */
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

/**
 * @template {Record<string, unknown>} T
 * @param {{
 *   query: import('@tanstack/react-query').UseQueryResult<ApiEnvelope<T[]>, Error>,
 *   columns: TableColumn<T>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function InventoryTableView({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading inventory..." />;
  if (query.isError) {
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  }
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No inventory records yet"
        description="Record a stock receipt or receive a purchase order to populate balances."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

/**
 * @param {{
 *   tab: 'balances' | 'movements',
 *   setTab: (t: 'balances' | 'movements') => void,
 *   lowStockOnly: boolean,
 *   setLowStockOnly: (v: boolean) => void,
 *   setPage: (p: number) => void
 * }} props
 */
function InventoryToolbar({ tab, setTab, lowStockOnly, setLowStockOnly, setPage }) {
  const cls = (/** @type {boolean} */ active) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium ${active ? 'bg-sky-700 text-white' : 'border border-slate-300 dark:border-slate-700'}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('balances');
            setPage(1);
          }}
          className={cls(tab === 'balances')}
        >
          Balances
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('movements');
            setPage(1);
          }}
          className={cls(tab === 'movements')}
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
  );
}

/** @returns {'balances' | 'movements'} */
const initialInventoryTab = () => 'balances';

/** @param {{ canMove: boolean, tab: 'balances' | 'movements', page: number, lowStockOnly: boolean }} opts */
function useInventoryModalForm({ canMove, tab, page, lowStockOnly }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const queries = useInventoryQueries({ tab, page, lowStockOnly, canMove });
  const form = useForm({
    resolver: zodResolver(movementSchema),
    defaultValues: { type: 'receipt', quantity: 10 },
  });
  const moveType = useWatch({ control: form.control, name: 'type' });
  const moveMut = useRecordMovementMutation({
    onSuccess: () => {
      form.reset({ type: 'receipt', quantity: 10 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });
  return { modalOpen, setModalOpen, formError, setFormError, queries, form, moveType, moveMut };
}

/** @param {{ canMove: boolean, onOpenModal: () => void }} props */
function InventoryHeader({ canMove, onOpenModal }) {
  return (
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
          onClick={onOpenModal}
          className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          Record Movement
        </button>
      )}
    </div>
  );
}

export function InventoryPage() {
  const { permissions } = useAuth();
  const [tab, setTab] = useState(initialInventoryTab);
  const [page, setPage] = useState(1);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const canMove = hasPermission(permissions, 'inventory', 'move');
  const ctrl = useInventoryModalForm({ canMove, tab, page, lowStockOnly });

  return (
    <div className="space-y-4">
      <InventoryHeader canMove={canMove} onOpenModal={() => ctrl.setModalOpen(true)} />
      <InventoryToolbar
        tab={tab}
        setTab={setTab}
        lowStockOnly={lowStockOnly}
        setLowStockOnly={setLowStockOnly}
        setPage={setPage}
      />
      {tab === 'balances' ? (
        <InventoryTableView
          query={ctrl.queries.balancesQuery}
          columns={BALANCE_COLUMNS}
          onPageChange={setPage}
        />
      ) : (
        <InventoryTableView
          query={ctrl.queries.movementsQuery}
          columns={MOVEMENT_COLUMNS}
          onPageChange={setPage}
        />
      )}
      <MovementModal
        open={ctrl.modalOpen}
        onClose={() => ctrl.setModalOpen(false)}
        formError={ctrl.formError}
        handleSubmit={ctrl.form.handleSubmit}
        onSubmit={(values) => {
          ctrl.setFormError('');
          return settleHandled(ctrl.moveMut.mutateAsync(buildMovementPayload(values)));
        }}
        register={ctrl.form.register}
        errors={ctrl.form.formState.errors}
        isSubmitting={ctrl.form.formState.isSubmitting}
        moveType={ctrl.moveType}
        products={ctrl.queries.productsQuery.data?.data || []}
        warehouses={ctrl.queries.warehousesQuery.data?.data || []}
      />
    </div>
  );
}
