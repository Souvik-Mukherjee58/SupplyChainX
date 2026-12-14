// Purpose: Record-movement dialog: form state, validation and submit for inventory changes.
// @ts-check
import { Modal } from './Modal.jsx';
import { MovementQuantityAndDestFields, MovementSourceFields } from './MovementFormFields.jsx';

/** @typedef {import('../schemas/index.js').MovementFormInput} MovementFormInput */
/** @typedef {import('../schemas/index.js').MovementFormValues} MovementFormValues */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {{
 *   moveType: string,
 *   register: import('react-hook-form').UseFormRegister<MovementFormInput>,
 *   isSubmitting: boolean
 * }} props
 */
function MovementNotesAndSubmit({ moveType, register, isSubmitting }) {
  return (
    <>
      {(moveType === 'receipt' || moveType === 'adjustment') && (
        <div>
          <label htmlFor="mov-cost" className="block text-sm font-medium">
            Unit Cost (Paise, optional)
          </label>
          <input
            id="mov-cost"
            type="number"
            {...register('unitCostPaise')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      )}
      <div>
        <label htmlFor="mov-notes" className="block text-sm font-medium">
          Notes
        </label>
        <input
          id="mov-notes"
          {...register('notes')}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
      </div>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
      >
        {isSubmitting ? 'Posting movement...' : 'Submit Movement'}
      </button>
    </>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   formError: string,
 *   handleSubmit: import('react-hook-form').UseFormHandleSubmit<MovementFormInput, MovementFormValues>,
 *   onSubmit: (values: MovementFormValues) => void | Promise<unknown>,
 *   register: import('react-hook-form').UseFormRegister<MovementFormInput>,
 *   errors: import('react-hook-form').FieldErrors<MovementFormInput>,
 *   isSubmitting: boolean,
 *   moveType: string,
 *   products: ProductDto[],
 *   warehouses: WarehouseDto[]
 * }} props
 */
export function MovementModal({
  open,
  onClose,
  formError,
  handleSubmit,
  onSubmit,
  register,
  errors,
  isSubmitting,
  moveType,
  products,
  warehouses,
}) {
  return (
    <Modal open={open} title="Record Stock Movement" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
        <MovementSourceFields
          moveType={moveType}
          register={register}
          errors={errors}
          products={products}
          warehouses={warehouses}
        />
        <MovementQuantityAndDestFields
          moveType={moveType}
          register={register}
          warehouses={warehouses}
        />
        <MovementNotesAndSubmit
          moveType={moveType}
          register={register}
          isSubmitting={isSubmitting}
        />
      </form>
    </Modal>
  );
}
