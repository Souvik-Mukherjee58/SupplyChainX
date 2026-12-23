// Purpose: Team management: invite users and change roles (owner only).
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { canGrantRole, ROLES } from '@supplychainx/shared/domain';
import { useAuth } from '../context/hooks.js';
import { useCreateInviteMutation, useTeamQueries } from '../hooks/useOperationsQueries.js';
import { hasPermission, ROLE_LABELS } from '../permissions/rbac.js';
import { inviteUserSchema } from '../schemas/index.js';
import { formatDateTime } from '../utils/formatters.js';
import { settleHandled } from '../utils/mutations.js';
import { InviteUserModal, TeamHeader, TeamSection } from '../components/TeamParts.jsx';

/** @typedef {import('../schemas/index.js').InviteFormValues} InviteFormValues */
/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').UserDto} UserDto */
/** @typedef {import('../types/operations.js').AuditLogDto} AuditLogDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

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

/** @param {import('../types/api.js').UserRole | undefined} actorRole */
function grantableRolesFor(actorRole) {
  return actorRole ? ROLES.filter((role) => canGrantRole(actorRole, role)) : [];
}

function useTeamController() {
  const { permissions, user } = useAuth();
  const grantableRoles = grantableRolesFor(user?.role);
  const defaultRole = grantableRoles.includes('procurement_manager')
    ? 'procurement_manager'
    : (grantableRoles[0] ?? 'analyst');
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
    defaultValues: { role: defaultRole },
  });
  const inviteMut = useCreateInviteMutation({
    onSuccess: (res) => {
      setInviteNotice(
        res.data.inviteUrl
          ? `Invitation created for ${res.data.invite.email}. Copy this link and send it to them: ${res.data.inviteUrl}`
          : `Invitation created for ${res.data.invite.email}`
      );
      form.reset({ role: defaultRole });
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
    grantableRoles,
  };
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
        grantableRoles={ctrl.grantableRoles}
        onSubmit={ctrl.form.handleSubmit((vals) => {
          ctrl.setFormError('');
          return settleHandled(ctrl.inviteMut.mutateAsync(vals));
        })}
      />
    </div>
  );
}
