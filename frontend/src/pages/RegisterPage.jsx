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
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.orgName && (
          <p className="mt-1 text-xs text-danger-strong">{errors.orgName.message}</p>
        )}
      </div>
      <div>
        <label htmlFor="reg-name" className="block text-sm font-medium">
          Owner Full Name
        </label>
        <input
          id="reg-name"
          type="text"
          {...register('name')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.name && <p className="mt-1 text-xs text-danger-strong">{errors.name.message}</p>}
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
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        />
        {errors.email && <p className="mt-1 text-xs text-danger-strong">{errors.email.message}</p>}
      </div>
      <div>
        <label htmlFor="reg-password" className="block text-sm font-medium">
          Password
        </label>
        <input
          id="reg-password"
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
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-foreground">Create Organization</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Register a tenant workspace and owner account
        </p>
        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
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
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-primary-strong hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
