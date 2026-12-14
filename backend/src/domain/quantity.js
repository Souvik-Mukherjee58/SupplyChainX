// Purpose: Non-negative integer quantity value object so stock counts cannot use raw number maths.
// @ts-check
import { DomainError } from '../utils/errors.js';

export class Quantity {
  /** @param {number} units */
  constructor(units) {
    if (!Number.isSafeInteger(units) || units < 0) {
      throw new DomainError('INVALID_QUANTITY', 'Quantity must be a non-negative integer', 400);
    }
    this.units = units;
    Object.freeze(this);
  }

  /** @param {number} units */
  static from(units) {
    return new Quantity(units);
  }

  /** @returns {number} */
  toNumber() {
    return this.units;
  }

  /**
   * @param {Quantity} other
   * @returns {Quantity}
   */
  add(other) {
    return new Quantity(this.units + other.units);
  }

  /**
   * @param {Quantity} other
   * @returns {Quantity}
   */
  subtract(other) {
    if (other.units > this.units) {
      throw new DomainError('INSUFFICIENT_STOCK', 'Quantity subtraction would be negative', 400);
    }
    return new Quantity(this.units - other.units);
  }

  /**
   * @param {Quantity} other
   * @returns {boolean}
   */
  isLessThan(other) {
    return this.units < other.units;
  }
}
