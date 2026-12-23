// Purpose: Convert-to-PO and receive-goods dialogs for the purchase-order flow.
// @ts-check
import { receiptLineKey } from '../utils/receiptLines.js';
import { Modal } from './Modal.jsx';

/** @typedef {import('../types/api.js').PurchaseOrderDto} PurchaseOrderDto */
/** @typedef {import('../types/api.js').RequisitionDto} RequisitionDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */

/**
 * @param {{
 *   poModalReq: RequisitionDto | null,
 *   onClose: () => void,
 *   poSupplierId: string,
 *   setPoSupplierId: (id: string) => void,
 *   poExpectedDate: string,
 *   setPoExpectedDate: (d: string) => void,
 *   suppliers: SupplierDto[],
 *   onIssuePo: () => void
 * }} props
 */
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

/**
 * One PO line in the receive dialog. It starts at the line's remaining quantity, which is also
 * what is received if the user leaves it alone (utils/receiptLines.js::buildReceiptItems).
 * @param {{
 *   item: PurchaseOrderDto['items'][number],
 *   index: number,
 *   repeated: boolean,
 *   receiveQty: Record<string, number>,
 *   setReceiveQty: import('react').Dispatch<import('react').SetStateAction<Record<string, number>>>
 * }} props
 */
function ReceiveLineRow({ item, index, repeated, receiveQty, setReceiveQty }) {
  const remaining = item.orderedQty - item.receivedQty;
  const key = receiptLineKey(item);
  const label = repeated
    ? `Receive quantity for ${item.sku} (line ${index + 1})`
    : `Receive quantity for ${item.sku}`;
  return (
    <div className="flex items-center justify-between gap-3">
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
        aria-label={label}
        value={receiveQty[key] ?? remaining}
        onChange={(e) => setReceiveQty((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
        className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
      />
    </div>
  );
}

/**
 * @param {{
 *   receivePo: PurchaseOrderDto | null,
 *   onClose: () => void,
 *   receiveQty: Record<string, number>,
 *   setReceiveQty: import('react').Dispatch<import('react').SetStateAction<Record<string, number>>>,
 *   onConfirm: () => void,
 *   receiveError?: string
 * }} props
 */
export function ReceiveGoodsModal({
  receivePo,
  onClose,
  receiveQty,
  setReceiveQty,
  onConfirm,
  receiveError = '',
}) {
  return (
    <Modal
      open={Boolean(receivePo)}
      title={`Receive Goods for ${receivePo?.poNumber || ''}`}
      onClose={onClose}
    >
      {receivePo && (
        <div className="space-y-3">
          {receiveError && (
            <p role="alert" className="text-sm text-rose-600">
              {receiveError}
            </p>
          )}
          {receivePo.items.map((item, index) => (
            <ReceiveLineRow
              key={receiptLineKey(item)}
              item={item}
              index={index}
              repeated={
                receivePo.items.filter((other) => other.productId === item.productId).length > 1
              }
              receiveQty={receiveQty}
              setReceiveQty={setReceiveQty}
            />
          ))}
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
