// Purpose: Generic accessible table with empty state so list pages share one rendering path.
// @ts-check

/** @typedef {import('../types/api.js').PaginationMeta} PaginationMeta */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @param {{
 *   page: number,
 *   totalPages: number,
 *   total: number,
 *   onPageChange: ((nextPage: number) => void) | undefined
 * }} props
 */
function TablePaginationFooter({ page, totalPages, total, onPageChange }) {
  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
      <span>
        Page {page} of {totalPages} ({total} total)
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange?.(page - 1)}
          className="rounded-md border border-slate-300 px-2.5 py-1 font-medium disabled:opacity-40 dark:border-slate-700"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange?.(page + 1)}
          className="rounded-md border border-slate-300 px-2.5 py-1 font-medium disabled:opacity-40 dark:border-slate-700"
        >
          Next
        </button>
      </div>
    </div>
  );
}

/**
 * @template {Record<string, unknown>} T
 * @param {{
 *   columns: TableColumn<T>[],
 *   rows: T[],
 *   meta?: PaginationMeta | undefined,
 *   onPageChange?: ((nextPage: number) => void) | undefined,
 *   keyField?: string
 * }} props
 */
export function DataTable({ columns, rows, meta, onPageChange, keyField = '_id' }) {
  const page = meta?.page || 1;
  const totalPages = meta?.totalPages || 1;
  const total = meta?.total ?? rows.length;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-800">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300"
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {rows.map((row) => (
              <tr
                key={String(row[keyField] ?? row['id'] ?? '')}
                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className="whitespace-nowrap px-4 py-3 text-slate-700 dark:text-slate-200"
                  >
                    {col.render ? col.render(row) : String(row[col.key] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {meta && (
        <TablePaginationFooter
          page={page}
          totalPages={totalPages}
          total={total}
          onPageChange={onPageChange}
        />
      )}
    </div>
  );
}
