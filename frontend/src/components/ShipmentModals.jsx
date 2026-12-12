import { formatDate } from '../utils/formatters.js';
import { Modal } from './Modal.jsx';

export function DelayPredictionPanel({ prediction, onDismiss }) {
  if (!prediction) return null;
  return (
    <section
      aria-label="Delivery Delay Prediction Breakdown"
      className="rounded-xl border border-sky-200 bg-white p-5 shadow-sm dark:border-sky-900 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Delay Probability: {Math.round(prediction.delayedProbability * 100)}% (
            {prediction.riskLevel.toUpperCase()})
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Model: {prediction.algorithm} ({prediction.modelVersion}) ·{' '}
            <span className="font-semibold text-amber-700 dark:text-amber-300">
              Dataset: {prediction.datasetLabel || 'synthetic'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs text-slate-500 hover:underline"
        >
          Dismiss
        </button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(prediction.featureContributions || []).slice(0, 6).map((fc) => (
          <div
            key={fc.feature}
            className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800"
          >
            <div className="font-medium">{fc.feature}</div>
            <div className="text-slate-500">val: {fc.value}</div>
            <div
              className={
                fc.contribution >= 0
                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                  : 'font-semibold text-emerald-600 dark:text-emerald-400'
              }
            >
              {fc.contribution >= 0 ? `+${fc.contribution}` : fc.contribution}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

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

export function ShipmentTimelineModal({ shipment, onClose }) {
  return (
    <Modal
      open={Boolean(shipment)}
      onClose={onClose}
      title={`Tracking History: ${shipment?.shipmentNumber || ''}`}
    >
      <ul className="space-y-3 text-xs">
        {(shipment?.statusHistory || []).map((ev, idx) => (
          <li
            key={`${ev.timestamp}-${idx}`}
            className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
          >
            <div className="flex items-center justify-between font-semibold">
              <span>
                {ev.status} · {ev.location}
              </span>
              <span className="text-slate-500">{formatDate(ev.timestamp)}</span>
            </div>
            <p className="mt-1 text-slate-600 dark:text-slate-300">{ev.message}</p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
