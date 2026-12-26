// Purpose: Create/edit supplier dialog bound to the shared supplier schema.
// @ts-check
import { Modal } from './Modal.jsx';

/** @typedef {import('../schemas/index.js').SupplierFormInput} SupplierFormInput */
/** @typedef {import('../schemas/index.js').SupplierFormValues} SupplierFormValues */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<SupplierFormInput>,
 *   errors: import('react-hook-form').FieldErrors<SupplierFormInput>
 * }} props
 */
function SupplierIdentityFields({ register, errors }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="sup-code" className="block text-sm font-medium">
            Supplier Code
          </label>
          <input
            id="sup-code"
            {...register('code')}
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
          />
          {errors.code && <p className="text-xs text-danger-strong">{errors.code.message}</p>}
        </div>
        <div>
          <label htmlFor="sup-cat" className="block text-sm font-medium">
            Category
          </label>
          <input
            id="sup-cat"
            {...register('category')}
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
          />
          {errors.category && (
            <p className="text-xs text-danger-strong">{errors.category.message}</p>
          )}
        </div>
      </div>
      <div>
        <label htmlFor="sup-name" className="block text-sm font-medium">
          Company Name
        </label>
        <input
          id="sup-name"
          {...register('name')}
          className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
        />
        {errors.name && <p className="text-xs text-danger-strong">{errors.name.message}</p>}
      </div>
    </>
  );
}

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<SupplierFormInput>,
 *   errors: import('react-hook-form').FieldErrors<SupplierFormInput>
 * }} props
 */
function SupplierContactFields({ register, errors }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label htmlFor="sup-cname" className="block text-sm font-medium">
          Contact Name
        </label>
        <input
          id="sup-cname"
          {...register('contactName')}
          className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
        />
        {errors.contactName && (
          <p className="text-xs text-danger-strong">{errors.contactName.message}</p>
        )}
      </div>
      <div>
        <label htmlFor="sup-cemail" className="block text-sm font-medium">
          Contact Email
        </label>
        <input
          id="sup-cemail"
          type="email"
          {...register('contactEmail')}
          className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
        />
        {errors.contactEmail && (
          <p className="text-xs text-danger-strong">{errors.contactEmail.message}</p>
        )}
      </div>
    </div>
  );
}

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<SupplierFormInput>,
 *   errors: import('react-hook-form').FieldErrors<SupplierFormInput>
 * }} props
 */
function SupplierLeadFields({ register, errors }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label htmlFor="sup-lead" className="block text-sm font-medium">
          Lead Time (Days)
        </label>
        <input
          id="sup-lead"
          type="number"
          {...register('leadTimeDays')}
          className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
        />
        {errors.leadTimeDays && (
          <p className="text-xs text-danger-strong">{errors.leadTimeDays.message}</p>
        )}
      </div>
      <div>
        <label htmlFor="sup-doc" className="block text-sm font-medium">
          Compliance Doc (Optional)
        </label>
        <input
          id="sup-doc"
          placeholder="ISO-9001.pdf"
          {...register('docName')}
          className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
        />
      </div>
    </div>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   formError: string,
 *   handleSubmit: import('react-hook-form').UseFormHandleSubmit<SupplierFormInput, SupplierFormValues>,
 *   onSubmit: (values: SupplierFormValues) => void | Promise<unknown>,
 *   register: import('react-hook-form').UseFormRegister<SupplierFormInput>,
 *   errors: import('react-hook-form').FieldErrors<SupplierFormInput>,
 *   isSubmitting: boolean
 * }} props
 */
export function SupplierModal({
  open,
  onClose,
  formError,
  handleSubmit,
  onSubmit,
  register,
  errors,
  isSubmitting,
}) {
  return (
    <Modal open={open} title="New Supplier" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-danger-strong">{formError}</p>}
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
        <SupplierIdentityFields register={register} errors={errors} />
        <SupplierContactFields register={register} errors={errors} />
        <SupplierLeadFields register={register} errors={errors} />
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-solid-hover"
        >
          {isSubmitting ? 'Saving...' : 'Create Supplier'}
        </button>
      </form>
    </Modal>
  );
}
