import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { supplierSchema } from '../schemas/index.js';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function SuppliersPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const canCreate = hasPermission(permissions, 'suppliers', 'create');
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
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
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

      {query.isLoading && <LoadingState message="Loading suppliers..." />}
      {query.isError && (
        <ErrorState message={query.error.message} onRetry={() => query.refetch()} />
      )}
      {!query.isLoading && !query.isError && query.data.data.length === 0 && (
        <EmptyState
          title="No suppliers found"
          description="Create a supplier to issue purchase orders."
        />
      )}
      {!query.isLoading && !query.isError && query.data.data.length > 0 && (
        <DataTable
          columns={columns}
          rows={query.data.data}
          meta={query.data.meta}
          onPageChange={setPage}
        />
      )}

      <Modal open={modalOpen} title="New Supplier" onClose={() => setModalOpen(false)}>
        {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sup-code" className="block text-sm font-medium">
                Supplier Code
              </label>
              <input
                id="sup-code"
                {...register('code')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.code && <p className="text-xs text-rose-600">{errors.code.message}</p>}
            </div>
            <div>
              <label htmlFor="sup-cat" className="block text-sm font-medium">
                Category
              </label>
              <input
                id="sup-cat"
                {...register('category')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.category && (
                <p className="text-xs text-rose-600">{errors.category.message}</p>
              )}
            </div>
          </div>
          <div>
            <label htmlFor="sup-name" className="block text-sm font-medium">
              Company Name
            </label>
            <input
              id="sup-name"
              {...register('name')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {errors.name && <p className="text-xs text-rose-600">{errors.name.message}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sup-cname" className="block text-sm font-medium">
                Contact Name
              </label>
              <input
                id="sup-cname"
                {...register('contactName')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.contactName && (
                <p className="text-xs text-rose-600">{errors.contactName.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="sup-cemail" className="block text-sm font-medium">
                Contact Email
              </label>
              <input
                id="sup-cemail"
                type="email"
                {...register('contactEmail')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.contactEmail && (
                <p className="text-xs text-rose-600">{errors.contactEmail.message}</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sup-lead" className="block text-sm font-medium">
                Lead Time (Days)
              </label>
              <input
                id="sup-lead"
                type="number"
                {...register('leadTimeDays')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {errors.leadTimeDays && (
                <p className="text-xs text-rose-600">{errors.leadTimeDays.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="sup-doc" className="block text-sm font-medium">
                Compliance Doc (Optional)
              </label>
              <input
                id="sup-doc"
                placeholder="ISO-9001.pdf"
                {...register('docName')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
          >
            {isSubmitting ? 'Saving...' : 'Create Supplier'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
