// Purpose: Create-requisition dialog with dynamic line items.
// @ts-check
import { formatPaise } from '../utils/formatters.js';
import { Modal } from './Modal.jsx';

/** @typedef {import('../schemas/index.js').RequisitionFormInput} RequisitionFormInput */
/** @typedef {import('../schemas/index.js').RequisitionFormValues} RequisitionFormValues */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<RequisitionFormInput>,
 *   errors: import('react-hook-form').FieldErrors<RequisitionFormInput>,
 *   warehouses: WarehouseDto[],
 *   suppliers: SupplierDto[]
 * }} props
 */
function RequisitionPartyFields({ register, errors, warehouses, suppliers }) {
  return (
    <>
      <div>
        <label htmlFor="req-wh" className="block text-sm font-medium">
          Warehouse
        </label>
        <select
          id="req-wh"
          {...register('warehouseId')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">Select warehouse...</option>
          {warehouses.map((w) => (
            <option key={w._id} value={w._id}>
              {w.code} — {w.name}
            </option>
          ))}
        </select>
        {errors.warehouseId && (
          <p className="text-xs text-rose-600">{errors.warehouseId.message}</p>
        )}
      </div>
      <div>
        <label htmlFor="req-sup" className="block text-sm font-medium">
          Preferred Supplier (Optional)
        </label>
        <select
          id="req-sup"
          {...register('supplierId')}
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
    </>
  );
}

/**
 * @param {{
 *   register: import('react-hook-form').UseFormRegister<RequisitionFormInput>,
 *   errors: import('react-hook-form').FieldErrors<RequisitionFormInput>,
 *   products: ProductDto[],
 *   selectedProductId?: string | undefined
 * }} props
 */
function RequisitionItemFields({ register, errors, products, selectedProductId }) {
  const selected = products.find((p) => p._id === selectedProductId);
  return (
    <>
      <div>
        <label htmlFor="req-prod" className="block text-sm font-medium">
          Product
        </label>
        <select
          id="req-prod"
          {...register('productId')}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">Select product...</option>
          {products.map((p) => (
            <option key={p._id} value={p._id}>
              {p.sku} — {p.name}
            </option>
          ))}
        </select>
        {errors.productId && <p className="text-xs text-rose-600">{errors.productId.message}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="req-qty" className="block text-sm font-medium">
            Quantity
          </label>
          <input
            id="req-qty"
            type="number"
            {...register('quantity')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div>
          <label htmlFor="req-cost" className="block text-sm font-medium">
            Unit Cost (Paise, optional)
          </label>
          <input
            id="req-cost"
            type="number"
            min={0}
            {...register('unitCostPaise')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {selected && (
            <p className="mt-1 text-xs text-slate-500">
              {`Leave blank to use the product's cost (${formatPaise(selected.unitCostPaise ?? 0)})`}
            </p>
          )}
          {errors.unitCostPaise && (
            <p className="text-xs text-rose-600">{errors.unitCostPaise.message}</p>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   handleSubmit: import('react-hook-form').UseFormHandleSubmit<RequisitionFormInput, RequisitionFormValues>,
 *   onCreateReq: (values: RequisitionFormValues) => void | Promise<unknown>,
 *   register: import('react-hook-form').UseFormRegister<RequisitionFormInput>,
 *   errors: import('react-hook-form').FieldErrors<RequisitionFormInput>,
 *   isSubmitting: boolean,
 *   warehouses: WarehouseDto[],
 *   suppliers: SupplierDto[],
 *   products: ProductDto[],
 *   selectedProductId?: string | undefined
 * }} props
 */
export function CreateRequisitionModal({
  open,
  onClose,
  handleSubmit,
  onCreateReq,
  register,
  errors,
  isSubmitting,
  warehouses,
  suppliers,
  products,
  selectedProductId,
}) {
  return (
    <Modal open={open} title="New Requisition" onClose={onClose}>
      <form onSubmit={handleSubmit(onCreateReq)} className="space-y-3" noValidate>
        <RequisitionPartyFields
          register={register}
          errors={errors}
          warehouses={warehouses}
          suppliers={suppliers}
        />
        <RequisitionItemFields
          register={register}
          errors={errors}
          products={products}
          selectedProductId={selectedProductId}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" {...register('submit')} />
          Submit immediately for approval
        </label>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Creating...' : 'Create Requisition'}
        </button>
      </form>
    </Modal>
  );
}
