import { Modal } from './Modal.jsx';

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
        <div>
          <label htmlFor="mov-type" className="block text-sm font-medium">
            Movement Type
          </label>
          <select
            id="mov-type"
            {...register('type')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="receipt">Receipt</option>
            <option value="issue">Issue</option>
            <option value="transfer">Transfer</option>
            <option value="adjustment">Adjustment</option>
          </select>
        </div>
        <div>
          <label htmlFor="mov-prod" className="block text-sm font-medium">
            Product
          </label>
          <select
            id="mov-prod"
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
        <div>
          <label htmlFor="mov-wh" className="block text-sm font-medium">
            {moveType === 'transfer' ? 'Source Warehouse' : 'Warehouse'}
          </label>
          <select
            id="mov-wh"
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
        {moveType === 'transfer' && (
          <div>
            <label htmlFor="mov-dwh" className="block text-sm font-medium">
              Destination Warehouse
            </label>
            <select
              id="mov-dwh"
              {...register('destinationWarehouseId')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select destination...</option>
              {warehouses.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {moveType === 'adjustment' ? (
          <div>
            <label htmlFor="mov-delta" className="block text-sm font-medium">
              Quantity Delta (positive or negative integer)
            </label>
            <input
              id="mov-delta"
              type="number"
              {...register('quantityDelta')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        ) : (
          <div>
            <label htmlFor="mov-qty" className="block text-sm font-medium">
              Quantity (Integer)
            </label>
            <input
              id="mov-qty"
              type="number"
              {...register('quantity')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        )}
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
      </form>
    </Modal>
  );
}
