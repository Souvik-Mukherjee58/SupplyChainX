// Purpose: Create/edit warehouse dialog bound to the shared warehouse schema.
// @ts-check
import { Modal } from './Modal.jsx';

/** @typedef {import('../schemas/index.js').WarehouseFormInput} WarehouseFormInput */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<WarehouseFormInput>,
 *   errors: import('react-hook-form').FieldErrors<WarehouseFormInput>
 * }} props
 */
function WarehouseLocationFields({ register, errors }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="wh-city" className="block text-sm font-medium">
            City
          </label>
          <input
            id="wh-city"
            {...register('city')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.city && <p className="text-xs text-rose-600">{errors.city.message}</p>}
        </div>
        <div>
          <label htmlFor="wh-country" className="block text-sm font-medium">
            Country
          </label>
          <input
            id="wh-country"
            {...register('country')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </div>
      <div>
        <label htmlFor="wh-cap" className="block text-sm font-medium">
          Capacity (Integer Units)
        </label>
        <input
          id="wh-cap"
          type="number"
          {...register('capacityUnits')}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.capacityUnits && (
          <p className="text-xs text-rose-600">{errors.capacityUnits.message}</p>
        )}
      </div>
    </>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   formError: string,
 *   onSubmit: import('react').FormEventHandler<HTMLFormElement>,
 *   register: import('react-hook-form').UseFormRegister<WarehouseFormInput>,
 *   errors: import('react-hook-form').FieldErrors<WarehouseFormInput>,
 *   isSubmitting: boolean
 * }} props
 */
export function WarehouseFormModal({
  open,
  onClose,
  formError,
  onSubmit,
  register,
  errors,
  isSubmitting,
}) {
  return (
    <Modal open={open} title="New Warehouse" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div>
          <label htmlFor="wh-code" className="block text-sm font-medium">
            Warehouse Code
          </label>
          <input
            id="wh-code"
            {...register('code')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.code && <p className="text-xs text-rose-600">{errors.code.message}</p>}
        </div>
        <div>
          <label htmlFor="wh-name" className="block text-sm font-medium">
            Name
          </label>
          <input
            id="wh-name"
            {...register('name')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.name && <p className="text-xs text-rose-600">{errors.name.message}</p>}
        </div>
        <WarehouseLocationFields register={register} errors={errors} />
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Saving...' : 'Create Warehouse'}
        </button>
      </form>
    </Modal>
  );
}
