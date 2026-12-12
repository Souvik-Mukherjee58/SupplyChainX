import { Modal } from './Modal.jsx';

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
}) {
  return (
    <Modal open={open} title="New Requisition" onClose={onClose}>
      <form onSubmit={handleSubmit(onCreateReq)} className="space-y-3" noValidate>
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
              Unit Cost (Paise)
            </label>
            <input
              id="req-cost"
              type="number"
              {...register('unitCostPaise')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>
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

export function ConvertToPoModal({
  poModalReq,
  onClose,
  poSupplierId,
  setPoSupplierId,
  poExpectedDate,
  setPoExpectedDate,
  suppliers,
  onIssuePo,
}) {
  return (
    <Modal
      open={Boolean(poModalReq)}
      title={`Convert ${poModalReq?.reqNumber || ''} to Purchase Order`}
      onClose={onClose}
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="po-sup" className="block text-sm font-medium">
            Supplier
          </label>
          <select
            id="po-sup"
            value={poSupplierId}
            onChange={(e) => setPoSupplierId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">Select supplier...</option>
            {suppliers.map((s) => (
              <option key={s._id} value={s._id}>
                {s.code} — {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="po-eta" className="block text-sm font-medium">
            Expected Delivery Date
          </label>
          <input
            id="po-eta"
            type="date"
            value={poExpectedDate}
            onChange={(e) => setPoExpectedDate(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <button
          type="button"
          onClick={onIssuePo}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          Issue Purchase Order
        </button>
      </div>
    </Modal>
  );
}

export function ReceiveGoodsModal({ receivePo, onClose, receiveQty, setReceiveQty, onConfirm }) {
  return (
    <Modal
      open={Boolean(receivePo)}
      title={`Receive Goods for ${receivePo?.poNumber || ''}`}
      onClose={onClose}
    >
      {receivePo && (
        <div className="space-y-3">
          {receivePo.items.map((item) => {
            const remaining = item.orderedQty - item.receivedQty;
            return (
              <div key={item.productId} className="flex items-center justify-between gap-3">
                <div className="text-sm">
                  <p className="font-medium">
                    {item.sku} — {item.name}
                  </p>
                  <p className="text-xs text-slate-500">Remaining: {remaining}</p>
                </div>
                <input
                  type="number"
                  min={0}
                  max={remaining}
                  aria-label={`Receive quantity for ${item.sku}`}
                  value={receiveQty[item.productId] ?? remaining}
                  onChange={(e) =>
                    setReceiveQty((prev) => ({
                      ...prev,
                      [item.productId]: Number(e.target.value),
                    }))
                  }
                  className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            );
          })}
          <button
            type="button"
            onClick={onConfirm}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Confirm Goods Receipt
          </button>
        </div>
      )}
    </Modal>
  );
}
