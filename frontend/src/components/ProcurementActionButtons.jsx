function RequisitionApproveButtons({ row, onAction }) {
  return (
    <>
      <button
        type="button"
        onClick={() => onAction({ id: row._id, action: 'approve', body: { version: row.version } })}
        className="text-xs font-semibold text-emerald-600 hover:underline"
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
        className="text-xs font-semibold text-rose-600 hover:underline"
      >
        Reject
      </button>
    </>
  );
}

function RequisitionReviewCell({ row, userId, canApproveReq, onAction }) {
  if (row.status !== 'SUBMITTED' || !canApproveReq) return null;
  const isRequester = (row.requesterId?._id || row.requesterId) === userId;
  if (isRequester) {
    return <span className="text-xs text-slate-400">Awaiting another approver</span>;
  }
  return <RequisitionApproveButtons row={row} onAction={onAction} />;
}

export function RequisitionActionButtons({
  row,
  userId,
  canCreateReq,
  canApproveReq,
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
          className="text-xs font-semibold text-sky-700 hover:underline"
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
          className="text-xs font-semibold text-sky-700 hover:underline"
        >
          Convert to PO
        </button>
      )}
    </div>
  );
}

export function PoActionButtons({ row, canReceivePo, canClosePo, onReceive, onClose }) {
  const canReceive = (row.status === 'OPEN' || row.status === 'PARTIALLY_RECEIVED') && canReceivePo;
  const canClose = (row.status === 'PARTIALLY_RECEIVED' || row.status === 'RECEIVED') && canClosePo;
  return (
    <div className="flex gap-2">
      {canReceive && (
        <button
          type="button"
          onClick={() => onReceive(row)}
          className="text-xs font-semibold text-emerald-600 hover:underline"
        >
          Receive Goods
        </button>
      )}
      {canClose && (
        <button
          type="button"
          onClick={() => onClose(row)}
          className="text-xs font-semibold text-slate-600 hover:underline dark:text-slate-300"
        >
          Close PO
        </button>
      )}
    </div>
  );
}
