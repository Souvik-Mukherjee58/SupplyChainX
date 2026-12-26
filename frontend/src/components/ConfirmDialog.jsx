// Purpose: A confirmation step for actions that cannot be undone (cancelling a shipment, an order or a requisition): states what happens, and runs the action only on an explicit confirm.
// @ts-check
import { Modal } from './Modal.jsx';

/**
 * @param {{
 *   open: boolean,
 *   title: string,
 *   message: string,
 *   confirmLabel: string,
 *   dismissLabel?: string,
 *   isPending?: boolean,
 *   onConfirm: () => void,
 *   onDismiss: () => void
 * }} props
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  dismissLabel = 'Go back',
  isPending = false,
  onConfirm,
  onDismiss,
}) {
  return (
    <Modal open={open} title={title} onClose={onDismiss}>
      <p className="text-sm text-foreground">{message}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-input px-4 py-2 text-sm hover:bg-accent"
        >
          {dismissLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isPending}
          className="rounded-lg bg-danger-solid px-4 py-2 text-sm font-semibold text-danger-foreground hover:bg-danger-solid-hover disabled:opacity-50"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
