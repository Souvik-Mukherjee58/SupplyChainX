// Purpose: Organisation sign-up: creates the org and its owner account.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/hooks.js';
import { registerSchema } from '../schemas/index.js';

/** @typedef {import('../schemas/index.js').RegisterValues} RegisterValues */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<RegisterValues>,
 *   errors: import('react-hook-form').FieldErrors<RegisterValues>
 * }} props
 */
function RegisterOrgFields({ register, errors }) {
  return (
    <>
      <div>
        <label htmlFor="reg-org" className="block text-sm font-medium">
          Organization Name
        </label>
        <input
          id="reg-org"
          type="text"
          {...register('orgName')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.orgName && <p className="mt-1 text-xs text-rose-600">{errors.orgName.message}</p>}
      </div>
      <div>
        <label htmlFor="reg-name" className="block text-sm font-medium">
          Owner Full Name
        </label>
        <input
          id="reg-name"
          type="text"
          {...register('name')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.name && <p className="mt-1 text-xs text-rose-600">{errors.name.message}</p>}
      </div>
    </>
  );
}

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<RegisterValues>,
 *   errors: import('react-hook-form').FieldErrors<RegisterValues>,
 *   isSubmitting: boolean,
 *   onSubmit: import('react').FormEventHandler<HTMLFormElement>
 * }} props
 */
function RegisterForm({ register, errors, isSubmitting, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
      <RegisterOrgFields register={register} errors={errors} />
      <div>
        <label htmlFor="reg-email" className="block text-sm font-medium">
          Work Email
        </label>
        <input
          id="reg-email"
          type="email"
          {...register('email')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}
      </div>
      <div>
        <label htmlFor="reg-password" className="block text-sm font-medium">
          Password
        </label>
        <input
          id="reg-password"
          type="password"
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
        {isSubmitting ? 'Creating workspace...' : 'Register Organization'}
      </button>
    </form>
  );
}

export function RegisterPage() {
  const { register: registerOrg } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(registerSchema) });

  const onSubmit = async (/** @type {RegisterValues} */ values) => {
    setServerError('');
    try {
      await registerOrg(values);
      navigate('/');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Create Organization
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Register a tenant workspace and owner account
        </p>
        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
          >
            {serverError}
          </div>
        )}
        <RegisterForm
          register={register}
          errors={errors}
          isSubmitting={isSubmitting}
          onSubmit={handleSubmit(onSubmit)}
        />
        <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-sky-700 hover:underline dark:text-sky-400">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
