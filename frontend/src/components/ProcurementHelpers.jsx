import { DataTable } from './DataTable.jsx';
import {
  ConvertToPoModal,
  CreateRequisitionModal,
  ReceiveGoodsModal,
} from './ProcurementModals.jsx';
import { EmptyState, ErrorState, LoadingState } from './StateViews.jsx';

export function ProcurementTableSection({ activeQuery, tab, columns, onPageChange }) {
  if (activeQuery.isLoading) return <LoadingState message="Loading procurement records..." />;
  if (activeQuery.isError) {
    return <ErrorState message={activeQuery.error.message} onRetry={() => activeQuery.refetch()} />;
  }
  const rows = activeQuery.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title={`No ${tab === 'requisitions' ? 'requisitions' : 'purchase orders'} yet`}
        description="Create a requisition and submit it for approval to initiate procurement."
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      rows={rows}
      meta={activeQuery.data.meta}
      onPageChange={onPageChange}
    />
  );
}

export function ProcurementModals({
  reqModalOpen,
  setReqModalOpen,
  handleSubmit,
  setActionError,
  createReqMut,
  register,
  errors,
  isSubmitting,
  warehouses,
  suppliers,
  products,
  poModalReq,
  setPoModalReq,
  poSupplierId,
  setPoSupplierId,
  poExpectedDate,
  setPoExpectedDate,
  reqActionMut,
  setTab,
  receivePo,
  setReceivePo,
  receiveQty,
  setReceiveQty,
  poActionMut,
}) {
  return (
    <>
      <CreateRequisitionModal
        open={reqModalOpen}
        onClose={() => setReqModalOpen(false)}
        handleSubmit={handleSubmit}
        onCreateReq={(values) => {
          setActionError('');
          return createReqMut.mutateAsync({
            warehouseId: values.warehouseId,
            supplierId: values.supplierId || null,
            notes: values.notes,
            submit: values.submit,
            items: [
              {
                productId: values.productId,
                quantity: Number(values.quantity),
                unitCostPaise: Number(values.unitCostPaise),
              },
            ],
          });
        }}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
        warehouses={warehouses}
        suppliers={suppliers}
        products={products}
      />
      <ConvertToPoModal
        poModalReq={poModalReq}
        onClose={() => setPoModalReq(null)}
        poSupplierId={poSupplierId}
        setPoSupplierId={setPoSupplierId}
        poExpectedDate={poExpectedDate}
        setPoExpectedDate={setPoExpectedDate}
        suppliers={suppliers}
        onIssuePo={() => {
          reqActionMut.mutate({
            id: poModalReq._id,
            action: 'convert-to-po',
            body: {
              version: poModalReq.version,
              supplierId: poSupplierId,
              expectedDeliveryDate: new Date(poExpectedDate).toISOString(),
            },
          });
          setTab('purchase-orders');
        }}
      />
      <ReceiveGoodsModal
        receivePo={receivePo}
        onClose={() => setReceivePo(null)}
        receiveQty={receiveQty}
        setReceiveQty={setReceiveQty}
        onConfirm={() =>
          poActionMut.mutate({
            id: receivePo._id,
            action: 'receive',
            body: {
              version: receivePo.version,
              items: receivePo.items
                .map((item) => ({
                  productId: item.productId,
                  quantityReceived: Number(receiveQty[item.productId] || 0),
                }))
                .filter((i) => i.quantityReceived > 0),
            },
          })
        }
      />
    </>
  );
}
