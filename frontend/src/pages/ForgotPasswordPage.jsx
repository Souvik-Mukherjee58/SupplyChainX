// Purpose: Request a password reset link (F16). The message after sending is the same whether or not the email has an account, so the page cannot be used to discover accounts.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { requestPasswordResetRequest } from '../api/auth.js';
import { forgotPasswordSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').ForgotPasswordValues} ForgotPasswordValues */

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [serverError, setServerError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: '' } });

  const onSubmit = async (/** @type {ForgotPasswordValues} */ values) => {
    setServerError('');
    try {
      await requestPasswordResetRequest(values);
      setSent(true);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not request a reset link');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-2xl font-bold">Reset your password</h1>
        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            {serverError}
          </div>
        )}
        {sent ? (
          <p role="status" className="mt-6 text-sm text-slate-700 dark:text-slate-300">
            If that email has an account, a reset link is on its way.
          </p>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="forgot-email" className="block text-sm font-medium">
                Email
              </label>
              <input
                id="forgot-email"
                type="email"
                autoComplete="email"
                {...register('email')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              {isSubmitting ? 'Sending...' : 'Send reset link'}
            </button>
          </form>
        )}
        <p className="mt-6 text-center text-sm">
          <Link to="/login" className="font-medium text-sky-700 hover:underline dark:text-sky-400">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
