import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { requisitionSchema } from '../schemas/index.js';
import { formatDate, formatPaise } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function ProcurementPage() {
  const { user, permissions } = useAuth();
  const queryClient = useQueryClient();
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
  const canApproveReq = hasPermission(permissions, 'requisitions', 'approve');
  const canCreatePo = hasPermission(permissions, 'purchase_orders', 'create');
  const canReceivePo = hasPermission(permissions, 'purchase_orders', 'receive');
  const canClosePo = hasPermission(permissions, 'purchase_orders', 'close');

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

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(requisitionSchema),
    defaultValues: { quantity: 10, unitCostPaise: 1000, submit: true },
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

  const onCreateReq = (values) => {
    setActionError('');
    return createReqMut.mutateAsync({
      warehouseId: values.warehouseId,
      supplierId: values.supplierId || null,
      notes: values.notes,
      submit: values.submit,
      items: [
        {
          productId: values.productId,
          quantity: Number(values.quantity),
          unitCostPaise: Number(values.unitCostPaise),
        },
      ],
    });
  };

  const reqColumns = [
    { key: 'reqNumber', header: 'Req #' },
    { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '—' },
    { key: 'requester', header: 'Requester', render: (r) => r.requesterId?.name || '—' },
    { key: 'totalAmountPaise', header: 'Total', render: (r) => formatPaise(r.totalAmountPaise) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'version', header: 'Ver' },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => {
        const isRequester = (r.requesterId?._id || r.requesterId) === user?.id;
        return (
          <div className="flex flex-wrap gap-2">
            {r.status === 'DRAFT' && canCreateReq && (
              <button
                type="button"
                onClick={() =>
                  reqActionMut.mutate({ id: r._id, action: 'submit', body: { version: r.version } })
                }
                className="text-xs font-semibold text-sky-600 hover:underline"
              >
                Submit
              </button>
            )}
            {r.status === 'SUBMITTED' && canApproveReq && !isRequester && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    reqActionMut.mutate({
                      id: r._id,
                      action: 'approve',
                      body: { version: r.version },
                    })
                  }
                  className="text-xs font-semibold text-emerald-600 hover:underline"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() =>
                    reqActionMut.mutate({
                      id: r._id,
                      action: 'reject',
                      body: { version: r.version, reason: 'Rejected in review' },
                    })
                  }
                  className="text-xs font-semibold text-rose-600 hover:underline"
                >
                  Reject
                </button>
              </>
            )}
            {r.status === 'SUBMITTED' && canApproveReq && isRequester && (
              <span className="text-xs text-slate-400">Awaiting another approver</span>
            )}
            {r.status === 'APPROVED' && canCreatePo && (
              <button
                type="button"
                onClick={() => {
                  setPoSupplierId(r.supplierId?._id || suppliersQuery.data?.data?.[0]?._id || '');
                  setPoModalReq(r);
                }}
                className="text-xs font-semibold text-sky-600 hover:underline"
              >
                Convert to PO
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const poColumns = [
    { key: 'poNumber', header: 'PO #' },
    { key: 'supplier', header: 'Supplier', render: (r) => r.supplierId?.name || '—' },
    { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '—' },
    { key: 'totalAmountPaise', header: 'Amount', render: (r) => formatPaise(r.totalAmountPaise) },
    {
      key: 'expectedDeliveryDate',
      header: 'Expected Delivery',
      render: (r) => formatDate(r.expectedDeliveryDate),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <div className="flex gap-2">
          {(r.status === 'OPEN' || r.status === 'PARTIALLY_RECEIVED') && canReceivePo && (
            <button
              type="button"
              onClick={() => {
                const init = {};
                for (const item of r.items) {
                  init[item.productId] = item.orderedQty - item.receivedQty;
                }
                setReceiveQty(init);
                setReceivePo(r);
              }}
              className="text-xs font-semibold text-emerald-600 hover:underline"
            >
              Receive Goods
            </button>
          )}
          {(r.status === 'PARTIALLY_RECEIVED' || r.status === 'RECEIVED') && canClosePo && (
            <button
              type="button"
              onClick={() =>
                poActionMut.mutate({ id: r._id, action: 'close', body: { version: r.version } })
              }
              className="text-xs font-semibold text-slate-600 hover:underline dark:text-slate-300"
            >
              Close PO
            </button>
          )}
        </div>
      ),
    },
  ];

  const activeQuery = tab === 'requisitions' ? reqQuery : poQuery;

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
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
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
          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
            tab === 'requisitions'
              ? 'bg-sky-600 text-white'
              : 'border border-slate-300 dark:border-slate-700'
          }`}
        >
          Requisitions
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('purchase-orders');
            setPage(1);
          }}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
            tab === 'purchase-orders'
              ? 'bg-sky-600 text-white'
              : 'border border-slate-300 dark:border-slate-700'
          }`}
        >
          Purchase Orders
        </button>
      </div>

      {activeQuery.isLoading && <LoadingState message="Loading procurement records..." />}
      {activeQuery.isError && (
        <ErrorState message={activeQuery.error.message} onRetry={() => activeQuery.refetch()} />
      )}
      {!activeQuery.isLoading && !activeQuery.isError && activeQuery.data.data.length === 0 && (
        <EmptyState
          title={`No ${tab === 'requisitions' ? 'requisitions' : 'purchase orders'} yet`}
          description="Create a requisition and submit it for approval to initiate procurement."
        />
      )}
      {!activeQuery.isLoading && !activeQuery.isError && activeQuery.data.data.length > 0 && (
        <DataTable
          columns={tab === 'requisitions' ? reqColumns : poColumns}
          rows={activeQuery.data.data}
          meta={activeQuery.data.meta}
          onPageChange={setPage}
        />
      )}

      <Modal open={reqModalOpen} title="New Requisition" onClose={() => setReqModalOpen(false)}>
        <form onSubmit={handleSubmit(onCreateReq)} className="space-y-3" noValidate>
          <div>
            <label htmlFor="req-wh" className="block text-sm font-medium">
              Warehouse
            </label>
            <select
              id="req-wh"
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
          <div>
            <label htmlFor="req-sup" className="block text-sm font-medium">
              Preferred Supplier (Optional)
            </label>
            <select
              id="req-sup"
              {...register('supplierId')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">None</option>
              {(suppliersQuery.data?.data || []).map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="req-prod" className="block text-sm font-medium">
              Product
            </label>
            <select
              id="req-prod"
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="req-qty" className="block text-sm font-medium">
                Quantity
              </label>
              <input
                id="req-qty"
                type="number"
                {...register('quantity')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="req-cost" className="block text-sm font-medium">
                Unit Cost (Paise)
              </label>
              <input
                id="req-cost"
                type="number"
                {...register('unitCostPaise')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register('submit')} />
            Submit immediately for approval
          </label>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
          >
            {isSubmitting ? 'Creating...' : 'Create Requisition'}
          </button>
        </form>
      </Modal>

      <Modal
        open={Boolean(poModalReq)}
        title={`Convert ${poModalReq?.reqNumber || ''} to Purchase Order`}
        onClose={() => setPoModalReq(null)}
      >
        <div className="space-y-3">
          <div>
            <label htmlFor="po-sup" className="block text-sm font-medium">
              Supplier
            </label>
            <select
              id="po-sup"
              value={poSupplierId}
              onChange={(e) => setPoSupplierId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select supplier...</option>
              {(suppliersQuery.data?.data || []).map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="po-eta" className="block text-sm font-medium">
              Expected Delivery Date
            </label>
            <input
              id="po-eta"
              type="date"
              value={poExpectedDate}
              onChange={(e) => setPoExpectedDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              reqActionMut.mutate({
                id: poModalReq._id,
                action: 'convert-to-po',
                body: {
                  version: poModalReq.version,
                  supplierId: poSupplierId,
                  expectedDeliveryDate: new Date(poExpectedDate).toISOString(),
                },
              });
              setTab('purchase-orders');
            }}
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
          >
            Issue Purchase Order
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(receivePo)}
        title={`Receive Goods for ${receivePo?.poNumber || ''}`}
        onClose={() => setReceivePo(null)}
      >
        {receivePo && (
          <div className="space-y-3">
            {receivePo.items.map((item) => {
              const remaining = item.orderedQty - item.receivedQty;
              return (
                <div key={item.productId} className="flex items-center justify-between gap-3">
                  <div className="text-sm">
                    <p className="font-medium">
                      {item.sku} — {item.name}
                    </p>
                    <p className="text-xs text-slate-500">Remaining: {remaining}</p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={remaining}
                    aria-label={`Receive quantity for ${item.sku}`}
                    value={receiveQty[item.productId] ?? remaining}
                    onChange={(e) =>
                      setReceiveQty((prev) => ({
                        ...prev,
                        [item.productId]: Number(e.target.value),
                      }))
                    }
                    className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              );
            })}
            <button
              type="button"
              onClick={() =>
                poActionMut.mutate({
                  id: receivePo._id,
                  action: 'receive',
                  body: {
                    version: receivePo.version,
                    items: receivePo.items
                      .map((item) => ({
                        productId: item.productId,
                        quantityReceived: Number(receiveQty[item.productId] || 0),
                      }))
                      .filter((i) => i.quantityReceived > 0),
                  },
                })
              }
              className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Confirm Goods Receipt
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
