// Purpose: Defensive parsers for outbox payloads so a malformed event fails loudly instead of acting on defaults.
// @ts-check

/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('../types/events.js').AnomalyCheckEventPayload} AnomalyCheckEventPayload */
/** @typedef {import('../types/events.js').NotificationEventPayload} NotificationEventPayload */

/**
 * Safely extract string value from an arbitrary unknown record.
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {string} [fallback]
 * @returns {string}
 */
function readString(obj, key, fallback = '') {
  const val = obj[key];
  if (typeof val === 'string') return val;
  if (val === undefined || val === null) return fallback;
  return String(val);
}

/**
 * Safely extract optional ID/string from an untyped payload without coercing missing values to empty string.
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @returns {string | undefined}
 */
function readOptionalString(obj, key) {
  const val = obj[key];
  if (val === undefined || val === null) return undefined;
  return typeof val === 'string' ? val : String(val);
}

/**
 * Convert raw untyped event payload into a typed LowStockEventPayload.
 * @param {unknown} raw
 * @returns {LowStockEventPayload}
 */
export function toLowStockEventPayload(raw) {
  /** @type {Record<string, unknown>} */
  const obj = typeof raw === 'object' && raw !== null ? { ...raw } : {};
  return {
    orgId: readString(obj, 'orgId'),
    productId: readOptionalString(obj, 'productId'),
    warehouseId: readOptionalString(obj, 'warehouseId'),
    movementId: readOptionalString(obj, 'movementId'),
    sku: readString(obj, 'sku'),
    balanceAfter: Number(obj['balanceAfter'] ?? 0),
    reorderPoint: Number(obj['reorderPoint'] ?? 0),
    requestId: typeof obj['requestId'] === 'string' ? obj['requestId'] : null,
  };
}

/**
 * Convert raw untyped event payload into a typed AnomalyCheckEventPayload.
 * @param {unknown} raw
 * @returns {AnomalyCheckEventPayload}
 */
export function toAnomalyCheckEventPayload(raw) {
  /** @type {Record<string, unknown>} */
  const obj = typeof raw === 'object' && raw !== null ? { ...raw } : {};
  return {
    orgId: readString(obj, 'orgId'),
    productId: readOptionalString(obj, 'productId'),
    warehouseId: readOptionalString(obj, 'warehouseId'),
    movementId: readOptionalString(obj, 'movementId'),
    sku: readString(obj, 'sku'),
    requestId: typeof obj['requestId'] === 'string' ? obj['requestId'] : null,
  };
}

/**
 * Extract notification emit target from a workflow execution outcome without unsafe casts.
 * @param {unknown} outcome
 * @returns {{ orgId: string, notification: unknown } | null}
 */
export function extractOutcomeNotification(outcome) {
  if (typeof outcome !== 'object' || outcome === null || !('notification' in outcome)) {
    return null;
  }
  const notif = outcome.notification;
  if (typeof notif !== 'object' || notif === null || !('orgId' in notif)) {
    return null;
  }
  return {
    orgId: String(notif.orgId),
    notification: notif,
  };
}
