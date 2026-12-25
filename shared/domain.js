// Purpose: Single source for the closed domain value sets (roles, statuses, types, carriers) used by backend, frontend and tests.
// @ts-check
import forecastStatuses from './forecastStatuses.json' with { type: 'json' };
import mlModelNames from './mlModelNames.json' with { type: 'json' };

/** @type {readonly ['owner', 'supply_chain_manager', 'procurement_manager', 'inventory_manager', 'warehouse_manager', 'analyst']} */
export const ROLES = Object.freeze([
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'inventory_manager',
  'warehouse_manager',
  'analyst',
]);

/** @typedef {(typeof ROLES)[number]} UserRole */

/**
 * Authority of each role, for deciding who may grant which role. Higher grants lower.
 * @type {Record<UserRole, number>}
 */
const ROLE_AUTHORITY = {
  owner: 3,
  supply_chain_manager: 2,
  procurement_manager: 1,
  inventory_manager: 1,
  warehouse_manager: 1,
  analyst: 0,
};

/**
 * Whether `actorRole` may give someone `targetRole`, by invitation or role change. Owners may grant
 * any role, including owner; everyone else only roles strictly below their own, so no one can
 * create a peer or a superior of themselves.
 * @param {UserRole} actorRole
 * @param {UserRole} targetRole
 */
export function canGrantRole(actorRole, targetRole) {
  if (actorRole === 'owner') return true;
  return ROLE_AUTHORITY[targetRole] < ROLE_AUTHORITY[actorRole];
}

/** Roles told about stock and reorder events. */
/** @type {readonly UserRole[]} */
export const INVENTORY_ALERT_ROLES = Object.freeze([
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'inventory_manager',
]);

/** Roles told about shipment delays. */
/** @type {readonly UserRole[]} */
export const SHIPMENT_ALERT_ROLES = Object.freeze([
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'warehouse_manager',
]);

/** @type {readonly ['receipt', 'issue', 'transfer', 'adjustment']} */
export const MOVEMENT_TYPES = Object.freeze(['receipt', 'issue', 'transfer', 'adjustment']);

/** @type {readonly ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CONVERTED_TO_PO', 'CANCELLED']} */
export const REQUISITION_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'CONVERTED_TO_PO',
  'CANCELLED',
]);

/** Requisitions still in progress: they reference their warehouse, products and supplier. */
/** @type {readonly ['DRAFT', 'SUBMITTED', 'APPROVED']} */
export const OPEN_REQUISITION_STATUSES = Object.freeze(['DRAFT', 'SUBMITTED', 'APPROVED']);

/** @type {readonly ['OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED']} */
export const PO_STATUSES = Object.freeze([
  'OPEN',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
]);

/** Purchase orders that still have goods to deliver. */
/** @type {readonly ['OPEN', 'PARTIALLY_RECEIVED']} */
export const OPEN_PO_STATUSES = Object.freeze(['OPEN', 'PARTIALLY_RECEIVED']);

/** @type {readonly ['LABEL_CREATED', 'IN_TRANSIT', 'DELAYED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']} */
export const SHIPMENT_STATUSES = Object.freeze([
  'LABEL_CREATED',
  'IN_TRANSIT',
  'DELAYED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);

/** @type {readonly ['SIM-EXPRESS', 'SIM-FREIGHT', 'SIM-COASTAL', 'SIM-BACKUP-AIR']} */
export const CARRIER_CODES = Object.freeze([
  'SIM-EXPRESS',
  'SIM-FREIGHT',
  'SIM-COASTAL',
  'SIM-BACKUP-AIR',
]);

/** @type {readonly ['OPEN', 'ACKNOWLEDGED', 'RESOLVED']} */
export const ANOMALY_STATUSES = Object.freeze(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']);

/** @type {readonly ['warning', 'critical']} */
export const ANOMALY_SEVERITIES = Object.freeze(['warning', 'critical']);

/** Model names live in mlModelNames.json so ml-service/app/inference.py reads the same list. */
/** @typedef {readonly ['demand_forecast', 'delivery_delay', 'inventory_anomaly']} MlModelNames */
export const ML_MODEL_NAMES = /** @type {MlModelNames} */ (
  /** @type {unknown} */ (Object.freeze([...mlModelNames]))
);

/**
 * Forecast response status; forecastStatuses.json is also read by ml-service/app/schemas.py.
 * ok: 8+ weeks of the SKU's own history; low_history: 2-7 weeks; insufficient_history: no forecast.
 */
/** @typedef {readonly ['ok', 'low_history', 'insufficient_history']} ForecastStatuses */
export const FORECAST_STATUSES = /** @type {ForecastStatuses} */ (
  /** @type {unknown} */ (Object.freeze([...forecastStatuses]))
);

/** Shipments that are finished: nothing moves them any more, and they are no longer on their way. */
/** @type {readonly ['DELIVERED', 'CANCELLED']} */
export const FINAL_SHIPMENT_STATUSES = Object.freeze(['DELIVERED', 'CANCELLED']);

/** @type {readonly ['low_stock_reorder', 'shipment_delayed', 'shipment_cancelled', 'anomaly_alert', 'system']} */
export const NOTIFICATION_TYPES = Object.freeze([
  'low_stock_reorder',
  'shipment_delayed',
  'shipment_cancelled',
  'anomaly_alert',
  'system',
]);

/** @typedef {(typeof NOTIFICATION_TYPES)[number]} NotificationType */

/** @type {readonly ['PENDING', 'REPLAYED']} */
export const DLQ_STATUSES = Object.freeze(['PENDING', 'REPLAYED']);

/** Booleans as they arrive in query strings and environment variables, before coercion. */
/** @type {readonly ['true', 'false']} */
export const BOOLEAN_STRINGS = Object.freeze(['true', 'false']);

/** ISO 4217 code for every amount the system stores; amounts are integer minor units (paise). */
export const DEFAULT_CURRENCY = 'INR';

/** Minor units per major unit of DEFAULT_CURRENCY (paise per rupee). */
export const MINOR_UNITS_PER_MAJOR = 100;
