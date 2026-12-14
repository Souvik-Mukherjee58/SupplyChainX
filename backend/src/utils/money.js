// Purpose: Compatibility wrappers that force all ledger arithmetic through Money/Quantity value objects.
// @ts-check
import { Money } from '../domain/money.js';
import { Quantity } from '../domain/quantity.js';
import { DomainError } from './errors.js';

/**
 * Assert a monetary or quantity amount is a safe non-negative integer minor unit (paise or unit).
 * @param {number} value
 * @param {string} [label]
 * @returns {number}
 */
export function assertNonNegativeInt(value, label = 'amount') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `${label} must be a non-negative integer`, 400);
  }
  return value;
}

/**
 * Compute integer line total in paise (integer qty * integer unitCostPaise).
 * @param {number} qty
 * @param {number} unitCostPaise
 * @returns {number}
 */
export function computeLineTotalPaise(qty, unitCostPaise) {
  const money = Money.fromMinor(assertNonNegativeInt(unitCostPaise, 'unitCostPaise'));
  return money.times(Quantity.from(assertNonNegativeInt(qty, 'quantity'))).toMinor();
}

/**
 * Compute integer weighted-average unit cost in paise using exact BigInt half-up rounding.
 * @param {number} totalValuePaise
 * @param {number} quantity
 * @returns {number}
 */
export function computeAvgCostPaise(totalValuePaise, quantity) {
  if (quantity <= 0) return 0;
  return Money.fromMinor(assertNonNegativeInt(totalValuePaise, 'totalValuePaise'))
    .averagePer(Quantity.from(quantity))
    .toMinor();
}

/**
 * Compute integer proportional value in paise using exact BigInt floor division.
 * @param {number} totalValuePaise
 * @param {number} qtyToIssue
 * @param {number} currentQty
 * @returns {number}
 */
export function computeProportionalValuePaise(totalValuePaise, qtyToIssue, currentQty) {
  if (qtyToIssue <= 0 || currentQty <= 0) return 0;
  return Money.fromMinor(assertNonNegativeInt(totalValuePaise, 'totalValuePaise'))
    .proportional(Quantity.from(qtyToIssue), Quantity.from(currentQty))
    .toMinor();
}
