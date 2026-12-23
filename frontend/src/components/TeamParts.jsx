// Purpose: Team page sections and the invite dialog, split from the page's queries and form wiring.
// @ts-check
import { ROLE_LABELS } from '../permissions/rbac.js';
import { DataTable } from './DataTable.jsx';
import { Modal } from './Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

/** @typedef {import('../types/api.js').UserRole} UserRole */

/** @typedef {import('../schemas/index.js').InviteFormValues} InviteFormValues */
/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @template {Record<string, unknown>} T
 * @param {{
 *   title: string,
 *   query: import('@tanstack/react-query').UseQueryResult<ApiEnvelope<T[]>, Error>,
 *   columns: TableColumn<T>[],
 *   loadingMsg: string,
 *   emptyMsg: string,
 *   keyField?: string,
 *   onPageChange?: ((page: number) => void) | undefined
 * }} props
 */
export function TeamSection({
  title,
  query,
  columns,
  loadingMsg,
  emptyMsg,
  keyField = '_id',
  onPageChange,
}) {
  if (query.isLoading) return <LoadingState message={loadingMsg} />;
  if (query.isError) return <ErrorState message={query.error.message} />;
  const rows = query.data?.data || [];
  if (rows.length === 0) return <EmptyState title={emptyMsg} />;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <DataTable
        columns={columns}
        rows={rows}
        keyField={keyField}
        meta={query.data?.meta}
        onPageChange={onPageChange}
      />
    </section>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   formError: string,
 *   onSubmit: import('react').FormEventHandler<HTMLFormElement>,
 *   register: import('react-hook-form').UseFormRegister<InviteFormValues>,
 *   errors: import('react-hook-form').FieldErrors<InviteFormValues>,
 *   isSubmitting: boolean
 *   grantableRoles: readonly UserRole[],
 * }} props
 */
export function InviteUserModal({
  open,
  onClose,
  formError,
  onSubmit,
  register,
  errors,
  isSubmitting,
  grantableRoles,
}) {
  return (
    <Modal open={open} title="Invite User" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div>
          <label htmlFor="inv-email" className="block text-sm font-medium">
            Email
          </label>
          <input
            id="inv-email"
            type="email"
            {...register('email')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.email && <p className="text-xs text-rose-600">{errors.email.message}</p>}
        </div>
        <div>
          <label htmlFor="inv-role" className="block text-sm font-medium">
            Role
          </label>
          <select
            id="inv-role"
            {...register('role')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {grantableRoles.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Sending invite...' : 'Create Invite'}
        </button>
      </form>
    </Modal>
  );
}

/** @param {{ canInvite: boolean, onOpenInvite: () => void, inviteNotice: string }} props */
export function TeamHeader({ canInvite, onOpenInvite, inviteNotice }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Team &amp; Audit Trail</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Role-based access control and immutable transactional audit logs
          </p>
        </div>
        {canInvite && (
          <button
            type="button"
            onClick={onOpenInvite}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Invite Team Member
          </button>
        )}
      </div>
      {inviteNotice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {inviteNotice}
        </div>
      )}
    </>
  );
}
