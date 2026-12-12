import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest, apiUploadFile } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { supplierSchema } from '../schemas/index.js';
import { DataTable } from '../components/DataTable.jsx';
import { SupplierModal } from '../components/SupplierModal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function SuppliersPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');

  const canCreate = hasPermission(permissions, 'suppliers', 'create');
  const canUpdate = hasPermission(permissions, 'suppliers', 'update');
  const canDelete = hasPermission(permissions, 'suppliers', 'delete');

  const query = useQuery({
    queryKey: ['suppliers', page, search],
    queryFn: () =>
      apiRequest(
        `/suppliers?page=${page}&limit=10${search ? `&search=${encodeURIComponent(search)}` : ''}`
      ),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(supplierSchema),
    defaultValues: { leadTimeDays: 7, docType: 'certification' },
  });

  const createMut = useMutation({
    mutationFn: (body) => apiRequest('/suppliers', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      reset({ leadTimeDays: 7, docType: 'certification' });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id) => apiRequest(`/suppliers/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
  });

  const handleFileUpload = async (supplierId, file) => {
    if (!file) return;
    setUploadNotice('');
    try {
      await apiUploadFile(`/suppliers/${supplierId}/documents`, { file, docType: 'compliance' });
      setUploadNotice(`Uploaded ${file.name} safely`);
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } catch (err) {
      setUploadNotice(err.message || 'Document upload failed');
    }
  };

  const onSubmit = (values) => {
    setFormError('');
    return createMut.mutateAsync({
      code: values.code,
      name: values.name,
      category: values.category,
      contact: {
        name: values.contactName,
        email: values.contactEmail,
        phone: values.contactPhone,
      },
      leadTimeDays: values.leadTimeDays,
      documents: values.docName
        ? [{ name: values.docName, docType: values.docType || 'certification', sizeBytes: 0 }]
        : [],
    });
  };

  const columns = [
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
                onChange={(e) => handleFileUpload(r._id, e.target.files?.[0])}
              />
            </label>
          )}
        </div>
      ),
    },
    ...(canDelete
      ? [
          {
            key: 'actions',
            header: 'Actions',
            render: (r) => (
              <button
                type="button"
                onClick={() => deleteMut.mutate(r._id)}
                className="text-xs font-medium text-rose-600 hover:underline"
              >
                Delete
              </button>
            ),
          },
        ]
      : []),
  ];

  const rows = query.data?.data || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Suppliers</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Vendor profiles, lead times, compliance document metadata, and delivery reliability
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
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
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
      />

      {uploadNotice && (
        <p role="status" className="text-xs font-medium text-sky-700 dark:text-sky-300">
          {uploadNotice}
        </p>
      )}

      {query.isLoading ? (
        <LoadingState message="Loading suppliers..." />
      ) : query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No suppliers found"
          description="Create a supplier to issue purchase orders."
        />
      ) : (
        <DataTable columns={columns} rows={rows} meta={query.data.meta} onPageChange={setPage} />
      )}

      <SupplierModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        formError={formError}
        handleSubmit={handleSubmit}
        onSubmit={onSubmit}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
      />
    </div>
  );
}
