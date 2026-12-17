// Purpose: Integer minor-unit money value object so ledger math cannot use raw number operators.
// @ts-check
import { DomainError } from '../utils/errors.js';
import { DEFAULT_CURRENCY } from '@supplychainx/shared/domain';

export class Money {
  /**
   * @param {number} minorUnits
   * @param {string} [currency]
   */
  constructor(minorUnits, currency = DEFAULT_CURRENCY) {
    if (!Number.isSafeInteger(minorUnits) || minorUnits < 0) {
      throw new DomainError(
        'INVALID_MONEY_AMOUNT',
        'Money minor units must be a non-negative integer',
        400
      );
    }
    if (typeof currency !== 'string' || currency.length !== 3) {
      throw new DomainError('INVALID_MONEY_AMOUNT', 'Money currency must be a 3-letter code', 400);
    }
    this.minorUnits = minorUnits;
    this.currency = currency.toUpperCase();
    Object.freeze(this);
  }

  /** @param {number} minorUnits @param {string} [currency] */
  static fromMinor(minorUnits, currency = DEFAULT_CURRENCY) {
    return new Money(minorUnits, currency);
  }

  /** @returns {number} */
  toMinor() {
    return this.minorUnits;
  }

  /**
   * @param {import('./quantity.js').Quantity} qty
   * @returns {Money}
   */
  times(qty) {
    return new Money(this.minorUnits * qty.toNumber(), this.currency);
  }

  /**
   * @param {Money} other
   * @returns {Money}
   */
  add(other) {
    this.#assertSameCurrency(other);
    return new Money(this.minorUnits + other.minorUnits, this.currency);
  }

  /**
   * @param {Money} other
   * @returns {Money}
   */
  subtract(other) {
    this.#assertSameCurrency(other);
    if (other.minorUnits > this.minorUnits) {
      throw new DomainError('INVALID_MONEY_AMOUNT', 'Money subtraction would be negative', 400);
    }
    return new Money(this.minorUnits - other.minorUnits, this.currency);
  }

  /**
   * Weighted-average unit cost using exact BigInt half-up rounding.
   * @param {import('./quantity.js').Quantity} quantity
   * @returns {Money}
   */
  averagePer(quantity) {
    const qty = quantity.toNumber();
    if (qty <= 0) return new Money(0, this.currency);
    const avg = Number((BigInt(this.minorUnits) * 2n + BigInt(qty)) / (2n * BigInt(qty)));
    return new Money(avg, this.currency);
  }

  /**
   * Proportional share using exact BigInt floor division.
   * @param {import('./quantity.js').Quantity} take
   * @param {import('./quantity.js').Quantity} ofTotal
   * @returns {Money}
   */
  proportional(take, ofTotal) {
    const takeN = take.toNumber();
    const totalN = ofTotal.toNumber();
    if (takeN <= 0 || totalN <= 0) return new Money(0, this.currency);
    if (takeN >= totalN) return this;
    return new Money(
      Number((BigInt(this.minorUnits) * BigInt(takeN)) / BigInt(totalN)),
      this.currency
    );
  }

  /**
   * @param {Money} other
   */
  #assertSameCurrency(other) {
    if (other.currency !== this.currency) {
      throw new DomainError('INVALID_MONEY_AMOUNT', 'Currency mismatch', 400);
    }
  }
}
