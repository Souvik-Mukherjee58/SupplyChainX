// Purpose: Create/edit product dialog bound to the shared product schema.
// @ts-check
import { formatPaise } from '../utils/formatters.js';
import { Modal } from './Modal.jsx';

/** @typedef {import('../schemas/index.js').ProductFormInput} ProductFormInput */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<ProductFormInput>,
 *   errors: import('react-hook-form').FieldErrors<ProductFormInput>
 * }} props
 */
function ProductCoreFields({ register, errors }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="prod-sku" className="block text-sm font-medium">
            SKU
          </label>
          <input
            id="prod-sku"
            {...register('sku')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.sku && <p className="text-xs text-rose-600">{errors.sku.message}</p>}
        </div>
        <div>
          <label htmlFor="prod-cat" className="block text-sm font-medium">
            Category
          </label>
          <input
            id="prod-cat"
            {...register('category')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.category && <p className="text-xs text-rose-600">{errors.category.message}</p>}
        </div>
      </div>
      <div>
        <label htmlFor="prod-name" className="block text-sm font-medium">
          Product Name
        </label>
        <input
          id="prod-name"
          {...register('name')}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        {errors.name && <p className="text-xs text-rose-600">{errors.name.message}</p>}
      </div>
    </>
  );
}

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<ProductFormInput>,
 *   errors: import('react-hook-form').FieldErrors<ProductFormInput>,
 *   watchedPaise: unknown
 * }} props
 */
function ProductCostFields({ register, errors, watchedPaise }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="prod-cost" className="block text-sm font-medium">
            Unit Cost (Paise) — {formatPaise(Number(watchedPaise) || 0)}
          </label>
          <input
            id="prod-cost"
            type="number"
            {...register('unitCostPaise')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.unitCostPaise && (
            <p className="text-xs text-rose-600">{errors.unitCostPaise.message}</p>
          )}
        </div>
        <div>
          <label htmlFor="prod-unit" className="block text-sm font-medium">
            Unit
          </label>
          <input
            id="prod-unit"
            {...register('unit')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="prod-rop" className="block text-sm font-medium">
            Reorder Point
          </label>
          <input
            id="prod-rop"
            type="number"
            {...register('reorderPoint')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <p className="mt-1 text-xs text-slate-500">Leave blank to use the default (10)</p>
        </div>
        <div>
          <label htmlFor="prod-ss" className="block text-sm font-medium">
            Safety Stock
          </label>
          <input
            id="prod-ss"
            type="number"
            {...register('safetyStock')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <p className="mt-1 text-xs text-slate-500">Leave blank to use the default (5)</p>
        </div>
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
 *   register: import('react-hook-form').UseFormRegister<ProductFormInput>,
 *   errors: import('react-hook-form').FieldErrors<ProductFormInput>,
 *   isSubmitting: boolean,
 *   watchedPaise: unknown,
 *   suppliers: SupplierDto[]
 * }} props
 */
export function ProductFormModal({
  open,
  onClose,
  formError,
  onSubmit,
  register,
  errors,
  isSubmitting,
  watchedPaise,
  suppliers,
}) {
  return (
    <Modal open={open} title="New Product / SKU" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <ProductCoreFields register={register} errors={errors} />
        <ProductCostFields register={register} errors={errors} watchedPaise={watchedPaise} />
        <div>
          <label htmlFor="prod-sup" className="block text-sm font-medium">
            Preferred Supplier (Optional)
          </label>
          <select
            id="prod-sup"
            {...register('preferredSupplierId')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">None</option>
            {suppliers.map((s) => (
              <option key={s._id} value={s._id}>
                {s.code} — {s.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Saving...' : 'Create Product'}
        </button>
      </form>
    </Modal>
  );
}
