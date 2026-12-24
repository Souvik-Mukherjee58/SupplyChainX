// Purpose: Set a new password from a reset link (F16). The token comes from the link's fragment (#token=…, which browsers never send to a server); on success the user signs in with the new password.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { confirmPasswordResetRequest } from '../api/auth.js';
import { resetPasswordSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').ResetPasswordValues} ResetPasswordValues */

/** The reset token from the link's fragment. */
function readResetToken() {
  return new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') || '';
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [token] = useState(readResetToken);
  const [serverError, setServerError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, password: '' },
  });

  const onSubmit = async (/** @type {ResetPasswordValues} */ values) => {
    setServerError('');
    try {
      await confirmPasswordResetRequest(values);
      navigate('/login', {
        replace: true,
        state: { notice: 'Password updated. Sign in with your new password.' },
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not reset the password');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-2xl font-bold">Choose a new password</h1>
        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            {serverError}
          </div>
        )}
        {token ? (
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
              {errors.password && (
                <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>
              )}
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
      </div>
    </div>
  );
}
