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
      className="rounded-xl border border-primary/30 bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Delay Probability: {Math.round(prediction.delayedProbability * 100)}% (
            {prediction.riskLevel.toUpperCase()})
          </h2>
          <p className="text-xs text-muted-foreground">
            Model: {prediction.algorithm} ({prediction.modelVersion}) ·{' '}
            <span className="font-semibold text-warning-strong">
              Dataset: {prediction.datasetLabel || 'synthetic'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs text-muted-foreground hover:underline"
        >
          Dismiss
        </button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(prediction.featureContributions || []).slice(0, 6).map((fc) => (
          <div key={fc.feature} className="rounded-lg border border-border p-2.5 text-xs">
            <div className="font-medium">{fc.feature}</div>
            <div className="text-muted-foreground">val: {fc.value}</div>
            <div
              className={
                fc.contribution >= 0
                  ? 'font-semibold text-danger-strong'
                  : 'font-semibold text-success-strong'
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
          <li key={`${ev.timestamp}-${idx}`} className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between font-semibold">
              <span>
                {ev.status} · {ev.location}
              </span>
              <span className="text-muted-foreground">{formatDate(ev.timestamp)}</span>
            </div>
            <p className="mt-1 text-muted-foreground">{ev.message}</p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
