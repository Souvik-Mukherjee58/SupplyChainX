import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission, ROLE_LABELS, ROLES } from '../permissions/rbac.js';
import { inviteUserSchema } from '../schemas/index.js';
import { formatDateTime } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function TeamPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [auditPage, setAuditPage] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteNotice, setInviteNotice] = useState('');
  const [formError, setFormError] = useState('');

  const canReadUsers = hasPermission(permissions, 'users', 'read');
  const canInvite = hasPermission(permissions, 'users', 'invite');
  const canReadAudit = hasPermission(permissions, 'audit', 'read');

  const usersQuery = useQuery({
    queryKey: ['rbac', 'users'],
    queryFn: () => apiRequest('/rbac/users?page=1&limit=50'),
    enabled: canReadUsers,
  });

  const auditQuery = useQuery({
    queryKey: ['audit', auditPage],
    queryFn: () => apiRequest(`/audit?page=${auditPage}&limit=10`),
    enabled: canReadAudit,
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(inviteUserSchema),
    defaultValues: { role: 'procurement_manager' },
  });

  const inviteMut = useMutation({
    mutationFn: (body) => apiRequest('/rbac/invites', { method: 'POST', body }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['audit'] });
      setInviteNotice(
        res.data.invitePath
          ? `Invite created! Dev link: ${res.data.invitePath}`
          : `Invitation created for ${res.data.invite.email}`
      );
      reset({ role: 'procurement_manager' });
      setInviteOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const userCols = [
    { key: 'name', header: 'Name' },
    { key: 'email', header: 'Email' },
    { key: 'role', header: 'Role', render: (r) => ROLE_LABELS[r.role] || r.role },
    { key: 'createdAt', header: 'Joined', render: (r) => formatDateTime(r.createdAt) },
  ];

  const auditCols = [
    { key: 'createdAt', header: 'Time', render: (r) => formatDateTime(r.createdAt) },
    { key: 'action', header: 'Action' },
    { key: 'resource', header: 'Resource' },
    { key: 'actorRole', header: 'Role' },
    { key: 'resourceId', header: 'Target ID' },
  ];

  return (
    <div className="space-y-6">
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
            onClick={() => setInviteOpen(true)}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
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

      {canReadUsers && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Organization Members</h2>
          {usersQuery.isLoading && <LoadingState message="Loading team members..." />}
          {usersQuery.isError && <ErrorState message={usersQuery.error.message} />}
          {!usersQuery.isLoading && !usersQuery.isError && usersQuery.data.data.length === 0 && (
            <EmptyState title="No members found" />
          )}
          {!usersQuery.isLoading && !usersQuery.isError && usersQuery.data.data.length > 0 && (
            <DataTable columns={userCols} rows={usersQuery.data.data} keyField="id" />
          )}
        </section>
      )}

      {canReadAudit && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Audit Log</h2>
          {auditQuery.isLoading && <LoadingState message="Loading audit log..." />}
          {auditQuery.isError && <ErrorState message={auditQuery.error.message} />}
          {!auditQuery.isLoading && !auditQuery.isError && auditQuery.data.data.length === 0 && (
            <EmptyState title="No audit events yet" />
          )}
          {!auditQuery.isLoading && !auditQuery.isError && auditQuery.data.data.length > 0 && (
            <DataTable
              columns={auditCols}
              rows={auditQuery.data.data}
              meta={auditQuery.data.meta}
              onPageChange={setAuditPage}
            />
          )}
        </section>
      )}

      <Modal open={inviteOpen} title="Invite User" onClose={() => setInviteOpen(false)}>
        {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
        <form
          onSubmit={handleSubmit((vals) => {
            setFormError('');
            return inviteMut.mutateAsync(vals);
          })}
          className="space-y-3"
          noValidate
        >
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
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
          >
            {isSubmitting ? 'Sending invite...' : 'Create Invite'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
