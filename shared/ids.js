// Purpose: Branded identifier constructors so Org/User/SKU/Warehouse/Shipment IDs cannot be swapped at the type level.
// @ts-check
import { ERROR_CODES } from './errorCodes.js';

/** @typedef {string & { readonly __brand: 'OrgId' }} OrgId */
/** @typedef {string & { readonly __brand: 'UserId' }} UserId */
/** @typedef {string & { readonly __brand: 'SkuId' }} SkuId */
/** @typedef {string & { readonly __brand: 'WarehouseId' }} WarehouseId */
/** @typedef {string & { readonly __brand: 'ShipmentId' }} ShipmentId */

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,63}$/;
const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$/;

/**
 * Narrow a validated string into a branded identifier without leaking the brand into call sites.
 * Documented type escape #3 in docs/quality/type-escapes.md — the only constructor-level brand assertion.
 * @template {string} B
 * @param {B} _brand
 * @param {string} value
 * @returns {string & { readonly __brand: B }}
 */
function brand(_brand, value) {
  return /** @type {string & { readonly __brand: B }} */ (value);
}

/**
 * @param {string} label
 * @param {unknown} value
 * @param {RegExp} pattern
 * @returns {string}
 */
function assertPattern(label, value, pattern) {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  if (!pattern.test(text)) {
    const err = new Error(`${label} is not a valid identifier`);
    err.name = ERROR_CODES['INVALID_BRAND_ID']?.code ?? 'INVALID_BRAND_ID';
    throw err;
  }
  return text;
}

/** @param {unknown} value @returns {OrgId} */
export function OrgId(value) {
  return brand('OrgId', assertPattern('OrgId', value, SAFE_ID_RE));
}

/** @param {unknown} value @returns {UserId} */
export function UserId(value) {
  return brand('UserId', assertPattern('UserId', value, SAFE_ID_RE));
}

/** @param {unknown} value @returns {SkuId} */
export function SkuId(value) {
  return brand('SkuId', assertPattern('SkuId', value, SKU_RE));
}

/** @param {unknown} value @returns {WarehouseId} */
export function WarehouseId(value) {
  return brand('WarehouseId', assertPattern('WarehouseId', value, SAFE_ID_RE));
}

/** @param {unknown} value @returns {ShipmentId} */
export function ShipmentId(value) {
  return brand('ShipmentId', assertPattern('ShipmentId', value, SAFE_ID_RE));
}
