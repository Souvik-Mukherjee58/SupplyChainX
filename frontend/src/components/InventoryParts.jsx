// Purpose: Inventory page chrome (header, tab toolbar, table states) split from the page's data and form wiring.
// @ts-check
import { DataTable } from './DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @template {Record<string, unknown>} T
 * @param {{
 *   query: import('@tanstack/react-query').UseQueryResult<ApiEnvelope<T[]>, Error>,
 *   columns: TableColumn<T>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
export function InventoryTableView({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading inventory..." />;
  if (query.isError) {
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  }
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No inventory records yet"
        description="Record a stock receipt or receive a purchase order to populate balances."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

/**
 * @param {{
 *   tab: 'balances' | 'movements',
 *   setTab: (t: 'balances' | 'movements') => void,
 *   lowStockOnly: boolean,
 *   setLowStockOnly: (v: boolean) => void,
 *   setPage: (p: number) => void
 * }} props
 */
export function InventoryToolbar({ tab, setTab, lowStockOnly, setLowStockOnly, setPage }) {
  const cls = (/** @type {boolean} */ active) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium ${active ? 'bg-primary-solid text-primary-foreground' : 'border border-input'}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('balances');
            setPage(1);
          }}
          className={cls(tab === 'balances')}
        >
          Balances
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('movements');
            setPage(1);
          }}
          className={cls(tab === 'movements')}
        >
          Movement History
        </button>
      </div>
      {tab === 'balances' && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={lowStockOnly}
            onChange={(e) => {
              setLowStockOnly(e.target.checked);
              setPage(1);
            }}
          />
          Low-stock only
        </label>
      )}
    </div>
  );
}

/** @param {{ canMove: boolean, onOpenModal: () => void }} props */
export function InventoryHeader({ canMove, onOpenModal }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">Inventory &amp; Stock Movements</h1>
        <p className="text-sm text-muted-foreground">
          Weighted average cost valuation and transactional stock ledger
        </p>
      </div>
      {canMove && (
        <button
          type="button"
          onClick={onOpenModal}
          className="rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-solid-hover"
        >
          Record Movement
        </button>
      )}
    </div>
  );
}
