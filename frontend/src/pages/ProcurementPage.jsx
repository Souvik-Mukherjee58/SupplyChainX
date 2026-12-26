// Purpose: Requisitions and purchase orders in one workspace.
// @ts-check
import { useWatch } from 'react-hook-form';
import { ProcurementTableSection } from '../components/ProcurementHelpers.jsx';
import { ProcurementCancelDialog } from '../components/ProcurementCancelDialog.jsx';
import { CreateRequisitionModal } from '../components/ProcurementModals.jsx';
import { ConvertToPoModal, ReceiveGoodsModal } from '../components/ProcurementPoModals.jsx';
import { buildReceiptItems } from '../utils/receiptLines.js';
import { useProcurementController } from '../hooks/useProcurementController.js';
import { hasPermission } from '../permissions/rbac.js';
import { settleHandled } from '../utils/mutations.js';

/** @param {boolean} isActive */
function buildTabBtnClass(isActive) {
  const base = 'rounded-lg px-3 py-1.5 text-sm font-medium ';
  return base + (isActive ? 'bg-primary-solid text-primary-foreground' : 'border border-input');
}

/**
 * @param {{
 *   tab: 'requisitions' | 'purchase-orders',
 *   setTab: (t: 'requisitions' | 'purchase-orders') => void,
 *   setPage: (p: number) => void,
 *   canCreateReq: boolean,
 *   onOpenNewReq: () => void,
 *   actionError: string
 * }} props
 */
function ProcurementHeader({ tab, setTab, setPage, canCreateReq, onOpenNewReq, actionError }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Procurement</h1>
          <p className="text-sm text-muted-foreground">
            Requisitions, dual-control approvals, purchase orders, and atomic goods receipts
          </p>
        </div>
        {canCreateReq && (
          <button
            type="button"
            onClick={onOpenNewReq}
            className="rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-solid-hover"
          >
            New Requisition
          </button>
        )}
      </div>
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2 text-sm text-danger-strong"
        >
          {actionError}
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('requisitions');
            setPage(1);
          }}
          className={buildTabBtnClass(tab === 'requisitions')}
        >
          Requisitions
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('purchase-orders');
            setPage(1);
          }}
          className={buildTabBtnClass(tab === 'purchase-orders')}
        >
          Purchase Orders
        </button>
      </div>
    </>
  );
}

/** @param {{ ctrl: ReturnType<typeof useProcurementController> }} props */
function RequisitionCreateLayer({ ctrl }) {
  const selectedProductId = useWatch({ control: ctrl.form.control, name: 'productId' });
  return (
    <CreateRequisitionModal
      open={ctrl.reqModalOpen}
      onClose={() => ctrl.setReqModalOpen(false)}
      handleSubmit={ctrl.form.handleSubmit}
      onCreateReq={(values) => {
        ctrl.setActionError('');
        return settleHandled(
          ctrl.muts.createReqMut.mutateAsync({
            warehouseId: values.warehouseId,
            supplierId: values.supplierId || null,
            notes: values.notes,
            submit: values.submit,
            items: [
              {
                productId: values.productId,
                quantity: Number(values.quantity),
                // Left out when blank, so the API prices the line at the product's cost.
                ...(values.unitCostPaise !== undefined
                  ? { unitCostPaise: values.unitCostPaise }
                  : {}),
              },
            ],
          })
        );
      }}
      register={ctrl.form.register}
      errors={ctrl.form.formState.errors}
      isSubmitting={ctrl.form.formState.isSubmitting}
      warehouses={ctrl.queries.warehousesQuery.data?.data ?? []}
      suppliers={ctrl.suppliers}
      products={ctrl.queries.productsQuery.data?.data ?? []}
      selectedProductId={selectedProductId}
    />
  );
}

/** @param {{ ctrl: ReturnType<typeof useProcurementController> }} props */
function ProcurementPoActionLayer({ ctrl }) {
  return (
    <>
      <ConvertToPoModal
        poModalReq={ctrl.poModalReq}
        onClose={() => ctrl.setPoModalReq(null)}
        poSupplierId={ctrl.poSupplierId}
        setPoSupplierId={ctrl.setPoSupplierId}
        poExpectedDate={ctrl.poExpectedDate}
        setPoExpectedDate={ctrl.setPoExpectedDate}
        suppliers={ctrl.suppliers}
        onIssuePo={() => {
          if (!ctrl.poModalReq) return;
          void ctrl.muts.reqActionMut
            .mutateAsync({
              id: ctrl.poModalReq._id,
              action: 'convert-to-po',
              body: {
                version: ctrl.poModalReq.version,
                supplierId: ctrl.poSupplierId,
                expectedDeliveryDate: new Date(ctrl.poExpectedDate).toISOString(),
              },
            })
            .then(
              () => {
                ctrl.setPage(1);
                ctrl.setTab('purchase-orders');
              },
              () => {}
            );
        }}
      />
      <ReceiveGoodsModal
        receivePo={ctrl.receivePo}
        onClose={() => ctrl.setReceivePo(null)}
        receiveQty={ctrl.receiveQty}
        setReceiveQty={ctrl.setReceiveQty}
        receiveError={ctrl.receiveError}
        onConfirm={() => {
          if (!ctrl.receivePo) return;
          const { items, error } = buildReceiptItems(ctrl.receivePo, ctrl.receiveQty);
          ctrl.setReceiveError(error);
          if (error) return;
          ctrl.muts.poActionMut.mutate({
            id: ctrl.receivePo._id,
            action: 'receive',
            body: { version: ctrl.receivePo.version, items },
          });
        }}
      />
    </>
  );
}

/**
 * L7: the confirmation step for a cancel, then the cancel through the matching mutation.
 * @param {{ ctrl: ReturnType<typeof useProcurementController> }} props
 */
function ProcurementCancelLayer({ ctrl }) {
  return (
    <ProcurementCancelDialog
      pending={ctrl.pendingCancel}
      isPending={ctrl.muts.poActionMut.isPending || ctrl.muts.reqActionMut.isPending}
      onCancel={(p) => {
        const mut = p.kind === 'purchase-order' ? ctrl.muts.poActionMut : ctrl.muts.reqActionMut;
        mut.mutate({ id: p.id, action: 'cancel', body: p.body });
        ctrl.setPendingCancel(null);
      }}
      onDismiss={() => ctrl.setPendingCancel(null)}
    />
  );
}

export function ProcurementPage() {
  const ctrl = useProcurementController();
  return (
    <div className="space-y-4">
      <ProcurementHeader
        tab={ctrl.tab}
        setTab={ctrl.setTab}
        setPage={ctrl.setPage}
        canCreateReq={hasPermission(ctrl.permissions, 'requisitions', 'create')}
        onOpenNewReq={() => ctrl.setReqModalOpen(true)}
        actionError={ctrl.actionError}
      />
      {ctrl.tab === 'requisitions' ? (
        <ProcurementTableSection
          activeQuery={ctrl.queries.reqQuery}
          tab="requisitions"
          columns={ctrl.reqColumns}
          onPageChange={ctrl.setPage}
        />
      ) : (
        <ProcurementTableSection
          activeQuery={ctrl.queries.poQuery}
          tab="purchase-orders"
          columns={ctrl.poColumns}
          onPageChange={ctrl.setPage}
        />
      )}
      <RequisitionCreateLayer ctrl={ctrl} />
      <ProcurementPoActionLayer ctrl={ctrl} />
      <ProcurementCancelLayer ctrl={ctrl} />
    </div>
  );
}
