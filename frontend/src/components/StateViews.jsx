// Purpose: Shared loading, empty and error views so every page reports state the same way.
// @ts-check

/** @param {{ message?: string | undefined }} props */
export function LoadingState({ message = 'Loading data...' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center rounded-xl border border-border bg-card p-10 text-center"
    >
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      <p className="mt-3 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

/**
 * @param {{
 *   title?: string | undefined,
 *   description?: string | undefined,
 *   action?: import('react').ReactNode | undefined
 * }} props
 */
export function EmptyState({ title = 'No records found', description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-input bg-card p-10 text-center">
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * @param {{
 *   message?: string | undefined,
 *   onRetry?: (() => void) | undefined
 * }} props
 */
export function ErrorState({ message = 'Something went wrong.', onRetry }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-xl border border-danger/30 bg-danger-soft p-8 text-center"
    >
      <p className="text-sm font-medium text-danger-strong">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-danger-solid px-3 py-1.5 text-xs font-medium text-danger-foreground hover:bg-danger-solid-hover"
        >
          Retry
        </button>
      )}
    </div>
  );
}
