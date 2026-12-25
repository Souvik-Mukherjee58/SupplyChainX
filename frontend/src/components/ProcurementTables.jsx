// Purpose: Column definitions for requisition and PO tables, kept declarative and testable.
// @ts-check
import { formatDate, formatPaise } from '../utils/formatters.js';
import { PoActionButtons, RequisitionActionButtons } from './ProcurementActionButtons.jsx';
import { StatusBadge } from './StatusBadge.jsx';

/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/api.js').RequisitionDto} RequisitionDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */
/** @typedef {import('./ProcurementActionButtons.jsx').ReqActionPayload} ReqActionPayload */

/**
 * @param {{
 *   userId: string | undefined,
 *   canCreateReq: boolean,
 *   canApproveReq: boolean,
 *   canRejectReq: boolean,
 *   canCreatePo: boolean,
 *   onAction: (args: ReqActionPayload) => void,
 *   onOpenPo: (row: RequisitionDto) => void
 * }} params
 * @returns {TableColumn<RequisitionDto>[]}
 */
export function buildRequisitionColumns({
  userId,
  canCreateReq,
  canApproveReq,
  canRejectReq,
  canCreatePo,
  onAction,
  onOpenPo,
}) {
  return [
    { key: 'reqNumber', header: 'Req #' },
    { key: 'warehouse', header: 'Warehouse', render: (r) => r.warehouseId?.code || '—' },
    {
      key: 'requester',
      header: 'Requester',
      render: (r) => (typeof r.requesterId === 'object' && r.requesterId?.name) || 'Auto Reorder',
    },
    { key: 'totalAmountPaise', header: 'Total', render: (r) => formatPaise(r.totalAmountPaise) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'version', header: 'Ver' },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <RequisitionActionButtons
          row={r}
          userId={userId}
          canCreateReq={canCreateReq}
          canApproveReq={canApproveReq}
          canRejectReq={canRejectReq}
          canCreatePo={canCreatePo}
          onAction={onAction}
          onOpenPo={onOpenPo}
        />
      ),
    },
  ];
}

/**
 * @param {{
 *   canReceivePo: boolean,
 *   canClosePo: boolean,
 *   onReceive: (row: PurchaseOrderDto) => void,
 *   onClose: (row: PurchaseOrderDto) => void,
 *   onCancel: (row: PurchaseOrderDto) => void
 * }} params
 * @returns {TableColumn<PurchaseOrderDto>[]}
 */
export function buildPoColumns({ canReceivePo, canClosePo, onReceive, onClose, onCancel }) {
  return [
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
        <PoActionButtons
          row={r}
          canReceivePo={canReceivePo}
          canClosePo={canClosePo}
          onReceive={onReceive}
          onClose={onClose}
          onCancel={onCancel}
        />
      ),
    },
  ];
}
