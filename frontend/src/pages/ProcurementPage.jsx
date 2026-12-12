import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { requisitionSchema } from '../schemas/index.js';
import { ProcurementModals, ProcurementTableSection } from '../components/ProcurementHelpers.jsx';
import { buildPoColumns, buildRequisitionColumns } from '../components/ProcurementTables.jsx';

function useProcurementState({
  tab,
  page,
  setActionError,
  setReqModalOpen,
  setPoModalReq,
  setReceivePo,
  reset,
}) {
  const queryClient = useQueryClient();

  const reqQuery = useQuery({
    queryKey: ['procurement', 'requisitions', page],
    queryFn: () => apiRequest(`/procurement/requisitions?page=${page}&limit=10`),
    enabled: tab === 'requisitions',
  });
  const poQuery = useQuery({
    queryKey: ['procurement', 'purchase-orders', page],
    queryFn: () => apiRequest(`/procurement/purchase-orders?page=${page}&limit=10`),
    enabled: tab === 'purchase-orders',
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'proc'],
    queryFn: () => apiRequest('/warehouses?page=1&limit=100'),
  });
  const suppliersQuery = useQuery({
    queryKey: ['suppliers', 'proc'],
    queryFn: () => apiRequest('/suppliers?page=1&limit=100'),
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'proc'],
    queryFn: () => apiRequest('/products?page=1&limit=100'),
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['procurement'] });
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const createReqMut = useMutation({
    mutationFn: (body) => apiRequest('/procurement/requisitions', { method: 'POST', body }),
    onSuccess: () => {
      invalidateAll();
      reset({ quantity: 10, unitCostPaise: 1000, submit: true });
      setReqModalOpen(false);
    },
    onError: (err) => setActionError(err.message),
  });

  const reqActionMut = useMutation({
    mutationFn: ({ id, action, body }) =>
      apiRequest(`/procurement/requisitions/${id}/${action}`, { method: 'POST', body }),
    onSuccess: () => {
      setActionError('');
      setPoModalReq(null);
      invalidateAll();
    },
    onError: (err) => setActionError(err.message),
  });

  const poActionMut = useMutation({
    mutationFn: ({ id, action, body }) =>
      apiRequest(`/procurement/purchase-orders/${id}/${action}`, { method: 'POST', body }),
    onSuccess: () => {
      setActionError('');
      setReceivePo(null);
      invalidateAll();
    },
    onError: (err) => setActionError(err.message),
  });

  return {
    reqQuery,
    poQuery,
    warehousesQuery,
    suppliersQuery,
    productsQuery,
    createReqMut,
    reqActionMut,
    poActionMut,
  };
}

function buildProcurementTabsClass(isActive) {
  const base = 'rounded-lg px-3 py-1.5 text-sm font-medium ';
  return (
    base + (isActive ? 'bg-sky-700 text-white' : 'border border-slate-300 dark:border-slate-700')
  );
}

function buildColumnsForTab({
  tab,
  user,
  permissions,
  suppliers,
  state,
  setPoSupplierId,
  setPoModalReq,
  setReceiveQty,
  setReceivePo,
}) {
  if (tab === 'requisitions') {
    return buildRequisitionColumns({
      userId: user?.id,
      canCreateReq: hasPermission(permissions, 'requisitions', 'create'),
      canApproveReq: hasPermission(permissions, 'requisitions', 'approve'),
      canCreatePo: hasPermission(permissions, 'purchase_orders', 'create'),
      onAction: (args) => state.reqActionMut.mutate(args),
      onOpenPo: (row) => {
        setPoSupplierId(row.supplierId?._id ?? suppliers[0]?._id ?? '');
        setPoModalReq(row);
      },
    });
  }
  return buildPoColumns({
    canReceivePo: hasPermission(permissions, 'purchase_orders', 'receive'),
    canClosePo: hasPermission(permissions, 'purchase_orders', 'close'),
    onReceive: (row) => {
      const init = {};
      for (const item of row.items) init[item.productId] = item.orderedQty - item.receivedQty;
      setReceiveQty(init);
      setReceivePo(row);
    },
    onClose: (row) =>
      state.poActionMut.mutate({ id: row._id, action: 'close', body: { version: row.version } }),
  });
}

export function ProcurementPage() {
  const { user, permissions } = useAuth();
  const [tab, setTab] = useState('requisitions');
  const [page, setPage] = useState(1);
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [poModalReq, setPoModalReq] = useState(null);
  const [receivePo, setReceivePo] = useState(null);
  const [receiveQty, setReceiveQty] = useState({});
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState(() =>
    new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
  );
  const [actionError, setActionError] = useState('');

  const canCreateReq = hasPermission(permissions, 'requisitions', 'create');
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(requisitionSchema),
    defaultValues: { quantity: 10, unitCostPaise: 1000, submit: true },
  });

  const state = useProcurementState({
    tab,
    page,
    setActionError,
    setReqModalOpen,
    setPoModalReq,
    setReceivePo,
    reset,
  });

  const suppliers = state.suppliersQuery.data?.data ?? [];
  const columns = buildColumnsForTab({
    tab,
    user,
    permissions,
    suppliers,
    state,
    setPoSupplierId,
    setPoModalReq,
    setReceiveQty,
    setReceivePo,
  });

  const activeQuery = tab === 'requisitions' ? state.reqQuery : state.poQuery;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Procurement</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Requisitions, dual-control approvals, purchase orders, and atomic goods receipts
          </p>
        </div>
        {canCreateReq && (
          <button
            type="button"
            onClick={() => setReqModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            New Requisition
          </button>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700"
        >
          {actionError}
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('requisitions');
            setPage(1);
          }}
          className={buildProcurementTabsClass(tab === 'requisitions')}
        >
          Requisitions
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('purchase-orders');
            setPage(1);
          }}
          className={buildProcurementTabsClass(tab === 'purchase-orders')}
        >
          Purchase Orders
        </button>
      </div>

      <ProcurementTableSection
        activeQuery={activeQuery}
        tab={tab}
        columns={columns}
        onPageChange={setPage}
      />

      <ProcurementModals
        reqModalOpen={reqModalOpen}
        setReqModalOpen={setReqModalOpen}
        handleSubmit={handleSubmit}
        setActionError={setActionError}
        createReqMut={state.createReqMut}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
        warehouses={state.warehousesQuery.data?.data ?? []}
        suppliers={suppliers}
        products={state.productsQuery.data?.data ?? []}
        poModalReq={poModalReq}
        setPoModalReq={setPoModalReq}
        poSupplierId={poSupplierId}
        setPoSupplierId={setPoSupplierId}
        poExpectedDate={poExpectedDate}
        setPoExpectedDate={setPoExpectedDate}
        reqActionMut={state.reqActionMut}
        setTab={setTab}
        receivePo={receivePo}
        setReceivePo={setReceivePo}
        receiveQty={receiveQty}
        setReceiveQty={setReceiveQty}
        poActionMut={state.poActionMut}
      />
    </div>
  );
}
