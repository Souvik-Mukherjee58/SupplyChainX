// Purpose: Create-shipment dialog tied to an open purchase order.
// @ts-check
import { Modal } from './Modal.jsx';

/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */

/**
 * @typedef {object} ShipmentFormState
 * @property {string} purchaseOrderId
 * @property {string} carrierCode
 * @property {string} origin
 * @property {number | string} distanceKm
 * @property {number | string} simulatedDelayHours
 */

/**
 * @param {{
 *   formState: ShipmentFormState,
 *   setFormState: import('react').Dispatch<import('react').SetStateAction<ShipmentFormState>>,
 *   purchaseOrders: PurchaseOrderDto[]
 * }} props
 */
function ShipmentSelectFields({ formState, setFormState, purchaseOrders }) {
  return (
    <>
      <div>
        <label htmlFor="shp-po" className="block text-sm font-medium">
          Purchase Order
        </label>
        <select
          id="shp-po"
          required
          value={formState.purchaseOrderId}
          onChange={(e) => setFormState((s) => ({ ...s, purchaseOrderId: e.target.value }))}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">Select purchase order...</option>
          {purchaseOrders
            .filter((p) => p.status !== 'CLOSED')
            .map((p) => (
              <option key={p._id} value={p._id}>
                {p.poNumber} ({p.status})
              </option>
            ))}
        </select>
      </div>
      <div>
        <label htmlFor="shp-carrier" className="block text-sm font-medium">
          Simulated Carrier Adapter
        </label>
        <select
          id="shp-carrier"
          value={formState.carrierCode}
          onChange={(e) => setFormState((s) => ({ ...s, carrierCode: e.target.value }))}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="SIM-EXPRESS">SIM-EXPRESS</option>
          <option value="SIM-FREIGHT">SIM-FREIGHT</option>
          <option value="SIM-COASTAL">SIM-COASTAL</option>
          <option value="SIM-BACKUP-AIR">SIM-BACKUP-AIR</option>
        </select>
      </div>
    </>
  );
}

/**
 * @param {{
 *   formState: ShipmentFormState,
 *   setFormState: import('react').Dispatch<import('react').SetStateAction<ShipmentFormState>>
 * }} props
 */
function ShipmentNumericFields({ formState, setFormState }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor="shp-dist" className="block text-sm font-medium">
          Distance (km)
        </label>
        <input
          id="shp-dist"
          type="number"
          min={1}
          value={formState.distanceKm}
          onChange={(e) => setFormState((s) => ({ ...s, distanceKm: e.target.value }))}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
      </div>
      <div>
        <label htmlFor="shp-delay" className="block text-sm font-medium">
          Initial Delay Hours (Sim)
        </label>
        <input
          id="shp-delay"
          type="number"
          min={0}
          value={formState.simulatedDelayHours}
          onChange={(e) => setFormState((s) => ({ ...s, simulatedDelayHours: e.target.value }))}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
      </div>
    </div>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   formState: ShipmentFormState,
 *   setFormState: import('react').Dispatch<import('react').SetStateAction<ShipmentFormState>>,
 *   onSubmit: (e: import('react').FormEvent) => void,
 *   isPending: boolean,
 *   purchaseOrders: PurchaseOrderDto[]
 * }} props
 */
export function CreateShipmentModal({
  open,
  onClose,
  formState,
  setFormState,
  onSubmit,
  isPending,
  purchaseOrders,
}) {
  return (
    <Modal open={open} onClose={onClose} title="Create Simulated Shipment">
      <form onSubmit={onSubmit} className="space-y-4">
        <ShipmentSelectFields
          formState={formState}
          setFormState={setFormState}
          purchaseOrders={purchaseOrders}
        />
        <ShipmentNumericFields formState={formState} setFormState={setFormState} />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
          >
            Create Shipment
          </button>
        </div>
      </form>
    </Modal>
  );
}
