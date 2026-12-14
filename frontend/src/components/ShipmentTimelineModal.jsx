// Purpose: Shipment tracking timeline and ML delay prediction panel.
// @ts-check
import { formatDate } from '../utils/formatters.js';
import { Modal } from './Modal.jsx';

/** @typedef {import('../types/operations.js').DelayPredictionDto} DelayPredictionDto */
/** @typedef {import('../types/operations.js').ShipmentDto} ShipmentDto */

/**
 * @param {{
 *   prediction: DelayPredictionDto | null,
 *   onDismiss: () => void
 * }} props
 */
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

/** @param {{ shipment: ShipmentDto | null, onClose: () => void }} props */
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
