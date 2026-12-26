// Purpose: Stock-movement form fields whose visibility depends on movement type.
// @ts-check

/** @typedef {import('../schemas/index.js').MovementFormInput} MovementFormInput */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */

/** @param {{ error?: { message?: string } | undefined }} props */
function FieldError({ error }) {
  return error ? <p className="text-xs text-danger-strong">{error.message}</p> : null;
}

/**
 * @param {{
 *   moveType: string,
 *   register: import('react-hook-form').UseFormRegister<MovementFormInput>,
 *   errors: import('react-hook-form').FieldErrors<MovementFormInput>,
 *   products: ProductDto[],
 *   warehouses: WarehouseDto[]
 * }} props
 */
export function MovementSourceFields({ moveType, register, errors, products, warehouses }) {
  return (
    <>
      <div>
        <label htmlFor="mov-type" className="block text-sm font-medium">
          Movement Type
        </label>
        <select
          id="mov-type"
          {...register('type')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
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
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        >
          <option value="">Select product...</option>
          {products.map((p) => (
            <option key={p._id} value={p._id}>
              {p.sku} — {p.name}
            </option>
          ))}
        </select>
        <FieldError error={errors.productId} />
      </div>
      <div>
        <label htmlFor="mov-wh" className="block text-sm font-medium">
          {moveType === 'transfer' ? 'Source Warehouse' : 'Warehouse'}
        </label>
        <select
          id="mov-wh"
          {...register('warehouseId')}
          className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
        >
          <option value="">Select warehouse...</option>
          {warehouses.map((w) => (
            <option key={w._id} value={w._id}>
              {w.code} — {w.name}
            </option>
          ))}
        </select>
        <FieldError error={errors.warehouseId} />
      </div>
    </>
  );
}

/**
 * @param {{
 *   moveType: string,
 *   register: import('react-hook-form').UseFormRegister<MovementFormInput>,
 *   warehouses: WarehouseDto[]
 * }} props
 */
export function MovementQuantityAndDestFields({ moveType, register, warehouses }) {
  return (
    <>
      {moveType === 'transfer' && (
        <div>
          <label htmlFor="mov-dwh" className="block text-sm font-medium">
            Destination Warehouse
          </label>
          <select
            id="mov-dwh"
            {...register('destinationWarehouseId')}
            className="mt-1 w-full rounded-lg border border-input bg-field px-3 py-2 text-sm"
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
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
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
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm bg-field"
          />
        </div>
      )}
    </>
  );
}
