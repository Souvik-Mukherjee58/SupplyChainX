// Purpose: Invitation acceptance: sets a password and starts a session from an invite token.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/hooks.js';
import { acceptInviteSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').AcceptInviteValues} AcceptInviteValues */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<AcceptInviteValues>,
 *   errors: import('react-hook-form').FieldErrors<AcceptInviteValues>,
 *   isSubmitting: boolean,
 *   onSubmit: import('react').FormEventHandler<HTMLFormElement>
 * }} props
 */
function AcceptInviteForm({ register, errors, isSubmitting, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
      <div>
        <label htmlFor="inv-token" className="block text-sm font-medium">
          Invite Token
        </label>
        <input
          id="inv-token"
          type="text"
          {...register('token')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.token && <p className="mt-1 text-xs text-danger-strong">{errors.token.message}</p>}
      </div>
      <div>
        <label htmlFor="inv-name" className="block text-sm font-medium">
          Full Name
        </label>
        <input
          id="inv-name"
          type="text"
          {...register('name')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.name && <p className="mt-1 text-xs text-danger-strong">{errors.name.message}</p>}
      </div>
      <div>
        <label htmlFor="inv-password" className="block text-sm font-medium">
          Password
        </label>
        <input
          id="inv-password"
          type="password"
          {...register('password')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.password && (
          <p className="mt-1 text-xs text-danger-strong">{errors.password.message}</p>
        )}
      </div>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-lg bg-primary-solid px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary-solid-hover disabled:opacity-50"
      >
        {isSubmitting ? 'Joining workspace...' : 'Accept Invite'}
      </button>
    </form>
  );
}

/**
 * The invite token: from the link's fragment (#token=…, which browsers never send to a server),
 * or from ?token=… for links created before the fragment form.
 * @param {URLSearchParams} searchParams
 */
function readInviteToken(searchParams) {
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
  return fromHash || searchParams.get('token') || '';
}

export function AcceptInvitePage() {
  const { acceptInvite } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(acceptInviteSchema),
    defaultValues: { token: readInviteToken(searchParams), name: '', password: '' },
  });

  const onSubmit = async (/** @type {AcceptInviteValues} */ values) => {
    setServerError('');
    try {
      await acceptInvite(values);
      navigate('/');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not accept invitation');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-sm">
        <h1 className="text-2xl font-bold">Accept Team Invitation</h1>
        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
          >
            {serverError}
          </div>
        )}
        <AcceptInviteForm
          register={register}
          errors={errors}
          isSubmitting={isSubmitting}
          onSubmit={handleSubmit(onSubmit)}
        />
      </div>
    </div>
  );
}
