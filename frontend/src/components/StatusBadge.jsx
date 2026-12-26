// Purpose: Maps domain statuses to consistent badge colours: success = done or healthy, warning = needs attention (pending, low stock, delayed), danger = failed or critical, info = open or in progress.
// @ts-check

/** @type {Record<string, string>} */
const TONE_MAP = {
  DRAFT: 'bg-muted text-foreground',
  SUBMITTED: 'bg-warning-soft text-warning-strong',
  APPROVED: 'bg-success-soft text-success-strong',
  REJECTED: 'bg-danger-soft text-danger-strong',
  CONVERTED_TO_PO: 'bg-info-soft text-info-strong',
  OPEN: 'bg-info-soft text-info-strong',
  PARTIALLY_RECEIVED: 'bg-warning-soft text-warning-strong',
  RECEIVED: 'bg-success-soft text-success-strong',
  CLOSED: 'bg-muted text-foreground',
  ACKNOWLEDGED: 'bg-warning-soft text-warning-strong',
  RESOLVED: 'bg-success-soft text-success-strong',
  CANCELLED: 'bg-muted text-foreground line-through',
  LOW_STOCK: 'bg-warning-soft text-warning-strong',
  OK: 'bg-success-soft text-success-strong',
  IN_TRANSIT: 'bg-info-soft text-info-strong',
  OUT_FOR_DELIVERY: 'bg-info-soft text-info-strong',
  DELAYED: 'bg-warning-soft text-warning-strong',
  DELIVERED: 'bg-success-soft text-success-strong',
  WARNING: 'bg-warning-soft text-warning-strong',
  CRITICAL: 'bg-danger-soft text-danger-strong',
  PENDING: 'bg-warning-soft text-warning-strong',
  REPLAYED: 'bg-success-soft text-success-strong',
};

/** @param {{ status: string, label?: string | undefined }} props */
export function StatusBadge({ status, label }) {
  const cls = TONE_MAP[status] || 'bg-muted text-foreground';
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}
    >
      {label || status}
    </span>
  );
}
