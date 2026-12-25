// Purpose: Sign-in form; redirects to the requested page after authentication.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthCard } from '../components/AuthCard.jsx';
import { useAuth } from '../context/hooks.js';
import { loginSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').LoginValues} LoginValues */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<LoginValues>,
 *   errors: import('react-hook-form').FieldErrors<LoginValues>,
 *   isSubmitting: boolean,
 *   onSubmit: import('react').FormEventHandler<HTMLFormElement>
 * }} props
 */
function LoginForm({ register, errors, isSubmitting, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
      <div>
        <label htmlFor="login-email" className="block text-sm font-medium">
          Email
        </label>
        <input
          id="login-email"
          type="email"
          autoComplete="email"
          {...register('email')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}
      </div>
      <div>
        <label htmlFor="login-password" className="block text-sm font-medium">
          Password
        </label>
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          {...register('password')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.password && <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>}
      </div>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
      >
        {isSubmitting ? 'Signing in...' : 'Sign In'}
      </button>
    </form>
  );
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const notice = /** @type {{ notice?: string } | null} */ (location.state)?.notice ?? '';
  const [serverError, setServerError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (/** @type {LoginValues} */ values) => {
    setServerError('');
    try {
      await login(values);
      navigate('/');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  return (
    <AuthCard
      title="Sign in to SupplyChainX"
      subtitle="Multi-tenant supply chain operations & ML forecasting"
      notice={notice}
      error={serverError}
    >
      <LoginForm
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
        onSubmit={handleSubmit(onSubmit)}
      />
      <p className="mt-4 text-right text-sm">
        <Link
          to="/forgot-password"
          className="font-medium text-sky-700 hover:underline dark:text-sky-400"
        >
          Forgot password?
        </Link>
      </p>
      <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
        New organization?{' '}
        <Link to="/register" className="font-medium text-sky-700 hover:underline dark:text-sky-400">
          Create an organization
        </Link>
      </p>
    </AuthCard>
  );
}
