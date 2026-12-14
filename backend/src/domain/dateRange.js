// Purpose: Inclusive UTC date-range value object so reporting windows cannot invert silently.
// @ts-check
import { DomainError } from '../utils/errors.js';

const MS_PER_DAY = 86_400_000;

export class DateRange {
  /**
   * @param {Date} start
   * @param {Date} end
   */
  constructor(start, end) {
    if (!(start instanceof Date) || Number.isNaN(start.getTime())) {
      throw new DomainError('INVALID_DATE_RANGE', 'DateRange start is invalid', 400);
    }
    if (!(end instanceof Date) || Number.isNaN(end.getTime())) {
      throw new DomainError('INVALID_DATE_RANGE', 'DateRange end is invalid', 400);
    }
    if (end.getTime() < start.getTime()) {
      throw new DomainError('INVALID_DATE_RANGE', 'DateRange end must be on or after start', 400);
    }
    this.start = start;
    this.end = end;
    Object.freeze(this);
  }

  /**
   * @param {Date | string | number} start
   * @param {Date | string | number} end
   */
  static from(start, end) {
    return new DateRange(new Date(start), new Date(end));
  }

  /**
   * Trailing window of whole UTC days ending at `now` (UTC has no DST, so this is exact).
   * @param {number} days
   * @param {Date} [now]
   */
  static trailingDays(days, now = new Date()) {
    if (!Number.isSafeInteger(days) || days < 0) {
      throw new DomainError(
        'INVALID_DATE_RANGE',
        'Trailing day count must be a non-negative integer',
        400
      );
    }
    return new DateRange(new Date(now.getTime() - days * MS_PER_DAY), now);
  }

  /** Inclusive number of UTC days covered by the range. */
  dayCount() {
    const ms = this.end.getTime() - this.start.getTime();
    return Math.floor(ms / MS_PER_DAY) + 1;
  }

  /**
   * @param {Date} instant
   * @returns {boolean}
   */
  contains(instant) {
    const t = instant.getTime();
    return t >= this.start.getTime() && t <= this.end.getTime();
  }
}
