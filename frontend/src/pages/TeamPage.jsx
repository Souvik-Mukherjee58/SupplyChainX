// Purpose: Team management: invite users and change roles (owner only).
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { useAuth } from '../context/hooks.js';
import { useCreateInviteMutation, useTeamQueries } from '../hooks/useOperationsQueries.js';
import { hasPermission, ROLE_LABELS, ROLES } from '../permissions/rbac.js';
import { inviteUserSchema } from '../schemas/index.js';
import { formatDateTime } from '../utils/formatters.js';
import { settleHandled } from '../utils/mutations.js';

/** @typedef {import('../schemas/index.js').InviteFormValues} InviteFormValues */
/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').UserDto} UserDto */
/** @typedef {import('../types/operations.js').AuditLogDto} AuditLogDto */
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
function TeamSection({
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
 * }} props
 */
function InviteUserModal({ open, onClose, formError, onSubmit, register, errors, isSubmitting }) {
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
            {ROLES.map((role) => (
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

/** @type {TableColumn<UserDto>[]} */
const USER_COLS = [
  { key: 'name', header: 'Name' },
  { key: 'email', header: 'Email' },
  { key: 'role', header: 'Role', render: (r) => ROLE_LABELS[r.role] || r.role },
  { key: 'createdAt', header: 'Joined', render: (r) => formatDateTime(r.createdAt) },
];

/** @type {TableColumn<AuditLogDto>[]} */
const AUDIT_COLS = [
  { key: 'createdAt', header: 'Time', render: (r) => formatDateTime(r.createdAt) },
  { key: 'action', header: 'Action' },
  { key: 'resource', header: 'Resource' },
  { key: 'actorRole', header: 'Role' },
  { key: 'resourceId', header: 'Target ID' },
];

function useTeamController() {
  const { permissions } = useAuth();
  const [auditPage, setAuditPage] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteNotice, setInviteNotice] = useState('');
  const [formError, setFormError] = useState('');

  const canReadUsers = hasPermission(permissions, 'users', 'read');
  const canInvite = hasPermission(permissions, 'users', 'invite');
  const canReadAudit = hasPermission(permissions, 'audit', 'read');
  const { usersQuery, auditQuery } = useTeamQueries({ canReadUsers, canReadAudit, auditPage });

  const form = useForm({
    resolver: zodResolver(inviteUserSchema),
    defaultValues: { role: 'procurement_manager' },
  });
  const inviteMut = useCreateInviteMutation({
    onSuccess: (res) => {
      setInviteNotice(
        res.data.invitePath
          ? `Invite created! Dev link: ${res.data.invitePath}`
          : `Invitation created for ${res.data.invite.email}`
      );
      form.reset({ role: 'procurement_manager' });
      setInviteOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  return {
    canReadUsers,
    canInvite,
    canReadAudit,
    setAuditPage,
    inviteOpen,
    setInviteOpen,
    inviteNotice,
    formError,
    setFormError,
    usersQuery,
    auditQuery,
    form,
    inviteMut,
  };
}

/** @param {{ canInvite: boolean, onOpenInvite: () => void, inviteNotice: string }} props */
function TeamHeader({ canInvite, onOpenInvite, inviteNotice }) {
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

export function TeamPage() {
  const ctrl = useTeamController();
  return (
    <div className="space-y-6">
      <TeamHeader
        canInvite={ctrl.canInvite}
        onOpenInvite={() => ctrl.setInviteOpen(true)}
        inviteNotice={ctrl.inviteNotice}
      />
      {ctrl.canReadUsers && (
        <TeamSection
          title="Organization Members"
          query={ctrl.usersQuery}
          columns={USER_COLS}
          loadingMsg="Loading team members..."
          emptyMsg="No members found"
          keyField="id"
        />
      )}
      {ctrl.canReadAudit && (
        <TeamSection
          title="Audit Log"
          query={ctrl.auditQuery}
          columns={AUDIT_COLS}
          loadingMsg="Loading audit log..."
          emptyMsg="No audit events yet"
          onPageChange={ctrl.setAuditPage}
        />
      )}
      <InviteUserModal
        open={ctrl.inviteOpen}
        onClose={() => ctrl.setInviteOpen(false)}
        formError={ctrl.formError}
        register={ctrl.form.register}
        errors={ctrl.form.formState.errors}
        isSubmitting={ctrl.form.formState.isSubmitting}
        onSubmit={ctrl.form.handleSubmit((vals) => {
          ctrl.setFormError('');
          return settleHandled(ctrl.inviteMut.mutateAsync(vals));
        })}
      />
    </div>
  );
}
