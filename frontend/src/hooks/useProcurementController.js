// Purpose: Procurement page state (tabs, dialogs, selected rows) kept out of the page component.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { buildPoColumns, buildRequisitionColumns } from '../components/ProcurementTables.jsx';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { requisitionSchema } from '../schemas/index.js';
import { initialReceiptQuantities } from '../utils/receiptLines.js';
import { useProcurementMutations, useProcurementQueries } from './useProcurementQueries.js';

/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */
/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/api.js').RequisitionDto} RequisitionDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */

/** @returns {'requisitions' | 'purchase-orders'} */
const initialProcTab = () => 'requisitions';
/** @returns {RequisitionDto | null} */
const nullReq = () => null;
/** @returns {PurchaseOrderDto | null} */
const nullPo = () => null;
/** @returns {Record<string, number>} */
const emptyQtyMap = () => ({});

/**
 * @param {{
 *   userId: string | undefined,
 *   permissions: PermissionsMap | null,
 *   suppliers: SupplierDto[],
 *   muts: ReturnType<typeof useProcurementMutations>,
 *   onSelectPoModal: (row: RequisitionDto, defaultSupplierId: string) => void,
 *   onSelectReceiveModal: (row: PurchaseOrderDto, initQty: Record<string, number>) => void
 * }} params
 */
function buildProcurementTabColumns({
  userId,
  permissions,
  suppliers,
  muts,
  onSelectPoModal,
  onSelectReceiveModal,
}) {
  const reqColumns = buildRequisitionColumns({
    userId,
    canCreateReq: hasPermission(permissions, 'requisitions', 'create'),
    canApproveReq: hasPermission(permissions, 'requisitions', 'approve'),
    canCreatePo: hasPermission(permissions, 'purchase_orders', 'create'),
    onAction: (args) => muts.reqActionMut.mutate(args),
    onOpenPo: (row) => onSelectPoModal(row, row.supplierId?._id ?? suppliers[0]?._id ?? ''),
  });
  const poColumns = buildPoColumns({
    canReceivePo: hasPermission(permissions, 'purchase_orders', 'receive'),
    canClosePo: hasPermission(permissions, 'purchase_orders', 'close'),
    onReceive: (row) => onSelectReceiveModal(row, initialReceiptQuantities(row)),
    onClose: (row) =>
      muts.poActionMut.mutate({ id: row._id, action: 'close', body: { version: row.version } }),
    onCancel: (row) =>
      muts.poActionMut.mutate({ id: row._id, action: 'cancel', body: { version: row.version } }),
  });
  return { reqColumns, poColumns };
}

function useProcurementModalsState() {
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [poModalReq, setPoModalReq] = useState(nullReq);
  const [receivePo, setReceivePo] = useState(nullPo);
  const [receiveQty, setReceiveQty] = useState(emptyQtyMap);
  const [receiveError, setReceiveError] = useState('');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState(() =>
    new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
  );
  const [actionError, setActionError] = useState('');
  return {
    reqModalOpen,
    setReqModalOpen,
    poModalReq,
    setPoModalReq,
    receivePo,
    setReceivePo,
    receiveQty,
    receiveError,
    setReceiveError,
    setReceiveQty,
    poSupplierId,
    setPoSupplierId,
    poExpectedDate,
    setPoExpectedDate,
    actionError,
    setActionError,
  };
}

export function useProcurementController() {
  const { user, permissions } = useAuth();
  const [tab, setTab] = useState(initialProcTab);
  const [page, setPage] = useState(1);
  const state = useProcurementModalsState();
  const form = useForm({
    resolver: zodResolver(requisitionSchema),
    defaultValues: { quantity: 10, submit: true },
  });
  const queries = useProcurementQueries({ tab, page });
  const muts = useProcurementMutations({
    onCreateSuccess: () => {
      form.reset({ quantity: 10, submit: true });
      state.setReqModalOpen(false);
    },
    onReqActionSuccess: () => {
      state.setActionError('');
      state.setPoModalReq(null);
    },
    onPoActionSuccess: () => {
      state.setActionError('');
      state.setReceivePo(null);
    },
    onError: (err) => state.setActionError(err.message),
  });
  const suppliers = queries.suppliersQuery.data?.data ?? [];
  const cols = buildProcurementTabColumns({
    userId: user?.id,
    permissions,
    suppliers,
    muts,
    onSelectPoModal: (row, sup) => {
      state.setPoSupplierId(sup);
      state.setPoModalReq(row);
    },
    onSelectReceiveModal: (row, init) => {
      state.setReceiveError('');
      state.setReceiveQty(init);
      state.setReceivePo(row);
    },
  });
  return { permissions, tab, setTab, setPage, form, queries, muts, suppliers, ...state, ...cols };
}
