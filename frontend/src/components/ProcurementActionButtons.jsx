// Purpose: Requisition/PO action buttons shown only for legal transitions and permitted roles.
// @ts-check

/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/api.js').RequisitionDto} RequisitionDto */

/**
 * @typedef {object} ReqActionPayload
 * @property {string} id
 * @property {string} action
 * @property {Record<string, unknown>} body
 * @property {string} [label] the document number, for a confirmation step (L7)
 */

/**
 * @param {{
 *   row: RequisitionDto,
 *   onAction: (args: ReqActionPayload) => void
 * }} props
 */
function RequisitionApproveButtons({ row, onAction }) {
  return (
    <>
      <button
        type="button"
        onClick={() => onAction({ id: row._id, action: 'approve', body: { version: row.version } })}
        className="text-xs font-semibold text-success-strong hover:underline"
      >
        Approve
      </button>
      <button
        type="button"
        onClick={() =>
          onAction({
            id: row._id,
            action: 'reject',
            body: { version: row.version, reason: 'Rejected in review' },
          })
        }
        className="text-xs font-semibold text-danger-strong hover:underline"
      >
        Reject
      </button>
    </>
  );
}

/**
 * A user reference as the API sends it: populated ({ _id }) or a bare id.
 * @param {{ _id?: string } | string | null | undefined} ref
 */
function idOf(ref) {
  return typeof ref === 'object' && ref !== null ? ref._id : (ref ?? undefined);
}

/**
 * @param {{
 *   row: RequisitionDto,
 *   userId: string | undefined,
 *   canApproveReq: boolean,
 *   onAction: (args: ReqActionPayload) => void
 * }} props
 */
function RequisitionReviewCell({ row, userId, canApproveReq, onAction }) {
  if (row.status !== 'SUBMITTED' || !canApproveReq) return null;
  // The server refuses approval by the requester or the submitter (separation of duties).
  if (idOf(row.requesterId) === userId || idOf(row.submittedBy) === userId) {
    return <span className="text-xs text-muted-foreground">Awaiting another approver</span>;
  }
  return <RequisitionApproveButtons row={row} onAction={onAction} />;
}

/**
 * @param {{
 *   row: RequisitionDto,
 *   userId: string | undefined,
 *   canCreateReq: boolean,
 *   canApproveReq: boolean,
 *   canRejectReq?: boolean,
 *   canCreatePo: boolean,
 *   onAction: (args: ReqActionPayload) => void,
 *   onOpenPo: (row: RequisitionDto) => void
 * }} props
 */
export function RequisitionActionButtons({
  row,
  userId,
  canCreateReq,
  canApproveReq,
  canRejectReq = false,
  canCreatePo,
  onAction,
  onOpenPo,
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {row.status === 'DRAFT' && canCreateReq && (
        <button
          type="button"
          onClick={() =>
            onAction({ id: row._id, action: 'submit', body: { version: row.version } })
          }
          className="text-xs font-semibold text-primary-strong hover:underline"
        >
          Submit
        </button>
      )}
      <RequisitionReviewCell
        row={row}
        userId={userId}
        canApproveReq={canApproveReq}
        onAction={onAction}
      />
      {row.status === 'APPROVED' && canCreatePo && (
        <button
          type="button"
          onClick={() => onOpenPo(row)}
          className="text-xs font-semibold text-primary-strong hover:underline"
        >
          Convert to PO
        </button>
      )}
      {/* G2: a draft or approved requisition that will not go ahead can be withdrawn. */}
      {/* L1: the cancel endpoint needs requisitions:reject. */}
      {(row.status === 'DRAFT' || row.status === 'APPROVED') && canRejectReq && (
        <button
          type="button"
          onClick={() =>
            onAction({
              id: row._id,
              action: 'cancel',
              body: { version: row.version },
              label: row.reqNumber,
            })
          }
          className="text-xs font-semibold text-muted-foreground hover:underline"
        >
          Cancel
        </button>
      )}
    </div>
  );
}

/**
 * @param {{
 *   row: PurchaseOrderDto,
 *   canReceivePo: boolean,
 *   canClosePo: boolean,
 *   onReceive: (row: PurchaseOrderDto) => void,
 *   onClose: (row: PurchaseOrderDto) => void,
 *   onCancel: (row: PurchaseOrderDto) => void
 * }} props
 */
export function PoActionButtons({ row, canReceivePo, canClosePo, onReceive, onClose, onCancel }) {
  const canReceive = (row.status === 'OPEN' || row.status === 'PARTIALLY_RECEIVED') && canReceivePo;
  const canClose = (row.status === 'PARTIALLY_RECEIVED' || row.status === 'RECEIVED') && canClosePo;
  // G2: an order that has received nothing is cancelled rather than closed.
  const canCancel = row.status === 'OPEN' && canClosePo;
  return (
    <div className="flex gap-2">
      {canReceive && (
        <button
          type="button"
          onClick={() => onReceive(row)}
          className="text-xs font-semibold text-success-strong hover:underline"
        >
          Receive Goods
        </button>
      )}
      {canClose && (
        <button
          type="button"
          onClick={() => onClose(row)}
          className="text-xs font-semibold text-muted-foreground hover:underline"
        >
          Close PO
        </button>
      )}
      {canCancel && (
        <button
          type="button"
          onClick={() => onCancel(row)}
          className="text-xs font-semibold text-danger-strong hover:underline"
        >
          Cancel PO
        </button>
      )}
    </div>
  );
}
