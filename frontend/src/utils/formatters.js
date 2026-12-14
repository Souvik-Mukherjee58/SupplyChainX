// Purpose: Display formatting for paise and dates so every page renders money and time the same way.
// @ts-check

/**
 * @param {number | null | undefined} paise
 * @returns {string}
 */
export function formatPaise(paise) {
  const value =
    typeof paise === 'number' && Number.isInteger(paise) ? paise : Math.trunc(Number(paise || 0));
  const negative = value < 0;
  const abs = Math.abs(value);
  const rupees = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, '0');
  const formattedRupees = rupees.toLocaleString('en-IN');
  return `${negative ? '-' : ''}₹${formattedRupees}.${minor}`;
}

/**
 * @param {string | Date | null | undefined} iso
 * @returns {string}
 */
export function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * @param {string | Date | null | undefined} iso
 * @returns {string}
 */
export function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
