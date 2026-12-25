// Purpose: Set a new password from a reset link (F16). The token comes from the link's fragment (#token=…, which browsers never send to a server); on success the user signs in with the new password.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { confirmPasswordResetRequest } from '../api/auth.js';
import { AuthCard } from '../components/AuthCard.jsx';
import { resetPasswordSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').ResetPasswordValues} ResetPasswordValues */

/** The reset token from the link's fragment. */
function readResetToken() {
  return new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') || '';
}

/** @param {{ token: string, onError: (message: string) => void }} props */
function ResetPasswordForm({ token, onError }) {
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, password: '' },
  });

  const onSubmit = async (/** @type {ResetPasswordValues} */ values) => {
    onError('');
    try {
      await confirmPasswordResetRequest(values);
      navigate('/login', {
        replace: true,
        state: { notice: 'Password updated. Sign in with your new password.' },
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not reset the password');
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
      <input type="hidden" {...register('token')} />
      <div>
        <label htmlFor="reset-password" className="block text-sm font-medium">
          New password
        </label>
        <input
          id="reset-password"
          type="password"
          autoComplete="new-password"
          {...register('password')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.password && <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>}
        {errors.token && <p className="mt-1 text-xs text-rose-600">{errors.token.message}</p>}
      </div>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
      >
        {isSubmitting ? 'Saving...' : 'Set new password'}
      </button>
    </form>
  );
}

export function ResetPasswordPage() {
  const [token] = useState(readResetToken);
  const [serverError, setServerError] = useState('');
  return (
    <AuthCard title="Choose a new password" error={serverError}>
      {token ? (
        <ResetPasswordForm token={token} onError={setServerError} />
      ) : (
        <p className="mt-6 text-sm text-slate-700 dark:text-slate-300">
          This reset link is incomplete. Request a new one.
        </p>
      )}
      <p className="mt-6 text-center text-sm">
        <Link
          to="/forgot-password"
          className="font-medium text-sky-700 hover:underline dark:text-sky-400"
        >
          Request a new link
        </Link>
      </p>
    </AuthCard>
  );
}
