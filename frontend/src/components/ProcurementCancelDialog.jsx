// Purpose: The confirmation step before a purchase order or a requisition is cancelled (overnight-5 L4, audit-3 L7): names the document, says it cannot be undone, and sends the cancel only on confirm.
// @ts-check
import { ConfirmDialog } from './ConfirmDialog.jsx';

/** @typedef {import('../hooks/useProcurementController.js').PendingCancel} PendingCancel */

const COPY = {
  'purchase-order': {
    noun: 'purchase order',
    message:
      'The order stops counting as stock on order and can no longer be received. This cannot be undone.',
  },
  requisition: {
    noun: 'requisition',
    message:
      'The requisition will not go ahead and cannot be submitted again. This cannot be undone.',
  },
};

/**
 * @param {{
 *   pending: PendingCancel | null,
 *   isPending: boolean,
 *   onCancel: (pending: PendingCancel) => void,
 *   onDismiss: () => void
 * }} props
 */
export function ProcurementCancelDialog({ pending, isPending, onCancel, onDismiss }) {
  const copy = COPY[pending?.kind ?? 'requisition'];
  return (
    <ConfirmDialog
      open={Boolean(pending)}
      title={`Cancel ${copy.noun} ${pending?.label ?? ''}?`}
      message={copy.message}
      confirmLabel={`Cancel ${copy.noun}`}
      dismissLabel="Keep it"
      isPending={isPending}
      onConfirm={() => pending && onCancel(pending)}
      onDismiss={onDismiss}
    />
  );
}
