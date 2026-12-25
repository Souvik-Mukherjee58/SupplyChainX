// Purpose: Supplier list, CRUD and compliance document upload/download.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { DataTable } from '../components/DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { SupplierModal } from '../components/SupplierModal.jsx';
import { useAuth } from '../context/hooks.js';
import { useSupplierMutations, useSuppliersList } from '../hooks/useMasterDataQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { supplierSchema } from '../schemas/index.js';
import { settleHandled } from '../utils/mutations.js';
import { ActionError } from '../components/ActionError.jsx';

/** @typedef {import('../schemas/index.js').SupplierFormValues} SupplierFormValues */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/** @param {SupplierFormValues} values */
function buildSupplierPayload(values) {
  return {
    code: values.code,
    name: values.name,
    category: values.category,
    contact: { name: values.contactName, email: values.contactEmail, phone: values.contactPhone },
    leadTimeDays: values.leadTimeDays,
    documents: values.docName
      ? [{ name: values.docName, docType: values.docType || 'certification', sizeBytes: 0 }]
      : [],
  };
}

/**
 * @param {{
 *   canUpdate: boolean,
 *   canDelete: boolean,
 *   onUpload: (supplierId: string, file: File | undefined) => void,
 *   onDelete: (id: string) => void
 * }} params
 * @returns {TableColumn<SupplierDto>[]}
 */
function buildSupplierColumns({ canUpdate, canDelete, onUpload, onDelete }) {
  /** @type {TableColumn<SupplierDto>[]} */
  const base = [
    { key: 'code', header: 'Code' },
    { key: 'name', header: 'Supplier' },
    { key: 'category', header: 'Category' },
    {
      key: 'contact',
      header: 'Contact',
      render: (r) => `${r.contact?.name || ''} (${r.contact?.email || ''})`,
    },
    { key: 'leadTimeDays', header: 'Lead Time (d)' },
    {
      key: 'onTime',
      header: 'On-Time Rate',
      render: (r) =>
        r.totalDeliveries > 0
          ? `${Math.round((r.onTimeDeliveries / r.totalDeliveries) * 100)}% (${r.onTimeDeliveries}/${r.totalDeliveries})`
          : 'No deliveries',
    },
    {
      key: 'documents',
      header: 'Documents',
      render: (r) => (
        <div className="flex flex-col gap-1 text-xs">
          <span>{(r.documents || []).length} doc(s)</span>
          {canUpdate && (
            <label className="cursor-pointer text-sky-700 hover:underline dark:text-sky-400">
              Upload PDF/Img
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                className="sr-only"
                onChange={(e) => onUpload(r._id, e.target.files?.[0])}
              />
            </label>
          )}
        </div>
      ),
    },
  ];
  if (!canDelete) return base;
  return [
    ...base,
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <button
          type="button"
          onClick={() => onDelete(r._id)}
          className="text-xs font-medium text-rose-600 hover:underline"
        >
          Delete
        </button>
      ),
    },
  ];
}

/**
 * @param {{
 *   query: ReturnType<typeof useSuppliersList>,
 *   columns: TableColumn<SupplierDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function SuppliersTableSection({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading suppliers..." />;
  if (query.isError)
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No suppliers found"
        description="Create a supplier to issue purchase orders."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

function useSuppliersController() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');

  const canCreate = hasPermission(permissions, 'suppliers', 'create');
  const query = useSuppliersList(page, search);
  const form = useForm({
    resolver: zodResolver(supplierSchema),
    defaultValues: { leadTimeDays: 7, docType: 'certification' },
  });
  const { createMut, deleteMut, uploadMut } = useSupplierMutations({
    onSuccess: () => {
      form.reset({ leadTimeDays: 7, docType: 'certification' });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const handleFileUpload = async (
    /** @type {string} */ supplierId,
    /** @type {File | undefined} */ file
  ) => {
    if (!file) return;
    setUploadNotice('');
    try {
      await uploadMut.mutateAsync({ supplierId, file });
      setUploadNotice(`Uploaded ${file.name} safely`);
    } catch (err) {
      setUploadNotice(err instanceof Error ? err.message : 'Document upload failed');
    }
  };

  const columns = buildSupplierColumns({
    canUpdate: hasPermission(permissions, 'suppliers', 'update'),
    canDelete: hasPermission(permissions, 'suppliers', 'delete'),
    onUpload: handleFileUpload,
    onDelete: (id) => deleteMut.mutate(id),
  });

  return {
    canCreate,
    search,
    setSearch,
    setPage,
    modalOpen,
    setModalOpen,
    formError,
    deleteMut,
    setFormError,
    uploadNotice,
    query,
    form,
    createMut,
    columns,
  };
}

export function SuppliersPage() {
  const ctrl = useSuppliersController();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Suppliers</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Vendor profiles, lead times, compliance document metadata, and delivery reliability
          </p>
        </div>
        {ctrl.canCreate && (
          <button
            type="button"
            onClick={() => ctrl.setModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Add Supplier
          </button>
        )}
      </div>
      <input
        type="search"
        aria-label="Search suppliers"
        placeholder="Search suppliers..."
        value={ctrl.search}
        onChange={(e) => {
          ctrl.setSearch(e.target.value);
          ctrl.setPage(1);
        }}
        className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
      />
      {ctrl.uploadNotice && (
        <p role="status" className="text-xs font-medium text-sky-700 dark:text-sky-300">
          {ctrl.uploadNotice}
        </p>
      )}
      {/* G12: a refused delete (409 IN_USE) says why. */}
      <ActionError message={ctrl.deleteMut.error?.message ?? ''} />
      <SuppliersTableSection
        query={ctrl.query}
        columns={ctrl.columns}
        onPageChange={ctrl.setPage}
      />
      <SupplierModal
        open={ctrl.modalOpen}
        onClose={() => ctrl.setModalOpen(false)}
        formError={ctrl.formError}
        handleSubmit={ctrl.form.handleSubmit}
        onSubmit={(vals) => {
          ctrl.setFormError('');
          return settleHandled(ctrl.createMut.mutateAsync(buildSupplierPayload(vals)));
        }}
        register={ctrl.form.register}
        errors={ctrl.form.formState.errors}
        isSubmitting={ctrl.form.formState.isSubmitting}
      />
    </div>
  );
}
