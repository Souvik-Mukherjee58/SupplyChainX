// Purpose: Maps domain statuses to consistent badge colours.
// @ts-check

/** @type {Record<string, string>} */
const TONE_MAP = {
  DRAFT: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  SUBMITTED: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  APPROVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  REJECTED: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300',
  CONVERTED_TO_PO: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  OPEN: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  PARTIALLY_RECEIVED: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  RECEIVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  CLOSED: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  ACKNOWLEDGED: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  RESOLVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  CANCELLED: 'bg-slate-200 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400',
  LOW_STOCK: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300',
  OK: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
};

/** @param {{ status: string, label?: string | undefined }} props */
export function StatusBadge({ status, label }) {
  const cls =
    TONE_MAP[status] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}
    >
      {label || status}
    </span>
  );
}
