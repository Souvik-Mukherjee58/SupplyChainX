// Purpose: De-duplication of delivery-delay predictions (audit A6): the same inputs for a shipment within a day return its latest prediction instead of another log and another alert.
// @ts-check

/** How long a prediction answers a repeated request with the same inputs. */
export const PREDICTION_FRESH_MS = 24 * 3600 * 1000;

/** Thrown inside the prediction transaction when an identical, fresh prediction already exists. */
export class DuplicatePredictionError extends Error {
  constructor() {
    super('An identical delay prediction already exists');
    this.name = 'DuplicatePredictionError';
  }
}

/**
 * The shipment's latest prediction as the answer to a repeated request, if it was made from the
 * same inputs within PREDICTION_FRESH_MS; otherwise null.
 * @param {{ _id: unknown, latestDelayPrediction?: Record<string, unknown> | null }} shipment
 * @param {string} inputsHash
 * @param {Date} [now]
 */
export function freshDuplicate(shipment, inputsHash, now = new Date()) {
  const latest = shipment.latestDelayPrediction;
  if (!latest || latest['inputsHash'] !== inputsHash) return null;
  const predictedAt = new Date(/** @type {string | Date} */ (latest['predictedAt'])).getTime();
  if (Number.isNaN(predictedAt) || now.getTime() - predictedAt >= PREDICTION_FRESH_MS) return null;
  const prediction = { ...latest };
  delete prediction['predictedAt'];
  return { shipmentId: String(shipment._id), ...prediction, deduplicated: true };
}

/**
 * Run the prediction's transaction; if a concurrent identical prediction won it (the conditional
 * update did not match), answer with that one instead (no alert, it was already sent).
 * @template R
 * @param {{
 *   persist: () => Promise<{ result: R, notification: unknown }>,
 *   loadLatest: () => Promise<{ _id: unknown, latestDelayPrediction?: Record<string, unknown> | null } | null>,
 *   inputsHash: string
 * }} params
 */
export async function persistUnlessDuplicate({ persist, loadLatest, inputsHash }) {
  try {
    return await persist();
  } catch (err) {
    if (!(err instanceof DuplicatePredictionError)) throw err;
    const latest = await loadLatest();
    return { result: latest ? freshDuplicate(latest, inputsHash) : null, notification: null };
  }
}
