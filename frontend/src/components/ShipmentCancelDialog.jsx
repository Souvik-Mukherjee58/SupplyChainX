// Purpose: The confirmation step before a shipment is cancelled (overnight-5 L2): names the shipment, says it cannot be undone, and sends the cancel with the shipment's version.
// @ts-check
import { ConfirmDialog } from './ConfirmDialog.jsx';

/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */

/**
 * @param {{
 *   shipment: ShipmentDto | null,
 *   isPending: boolean,
 *   onCancel: (args: { id: string, version: number }) => void,
 *   onDismiss: () => void
 * }} props
 */
export function ShipmentCancelDialog({ shipment, isPending, onCancel, onDismiss }) {
  return (
    <ConfirmDialog
      open={Boolean(shipment)}
      title={`Cancel shipment ${shipment?.shipmentNumber ?? ''}?`}
      message="The shipment stops being tracked and will not count as a delivery. Its purchase order can then take another shipment. This cannot be undone."
      confirmLabel="Cancel shipment"
      dismissLabel="Keep shipment"
      isPending={isPending}
      onConfirm={() => shipment && onCancel({ id: shipment._id, version: shipment.version ?? 1 })}
      onDismiss={onDismiss}
    />
  );
}
