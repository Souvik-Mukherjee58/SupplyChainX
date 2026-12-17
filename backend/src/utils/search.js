// Purpose: Turns a user's free-text search into a literal, case-insensitive Mongo match, so input can never act as a regex pattern.
// @ts-check

/**
 * Escape every regex metacharacter, so the term matches itself and nothing else.
 * @param {string} term
 * @returns {string}
 */
export function escapeRegExp(term) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A `$regex` condition that matches `term` literally, ignoring case.
 * @param {string} term
 * @returns {{ $regex: string, $options: 'i' }}
 */
export function literalMatch(term) {
  return { $regex: escapeRegExp(term), $options: 'i' };
}
