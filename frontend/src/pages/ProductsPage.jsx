import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { productSchema } from '../schemas/index.js';
import { formatPaise } from '../utils/formatters.js';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

function ProductsTableSection({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading products..." />;
  if (query.isError)
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState title="No products yet" description="Add your first SKU to track inventory." />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data.meta} onPageChange={onPageChange} />
  );
}

function ProductFormModal({
  open,
  onClose,
  formError,
  onSubmit,
  register,
  errors,
  isSubmitting,
  watchedPaise,
  suppliers,
}) {
  return (
    <Modal open={open} title="New Product / SKU" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="prod-sku" className="block text-sm font-medium">
              SKU
            </label>
            <input
              id="prod-sku"
              {...register('sku')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {errors.sku && <p className="text-xs text-rose-600">{errors.sku.message}</p>}
          </div>
          <div>
            <label htmlFor="prod-cat" className="block text-sm font-medium">
              Category
            </label>
            <input
              id="prod-cat"
              {...register('category')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {errors.category && <p className="text-xs text-rose-600">{errors.category.message}</p>}
          </div>
        </div>
        <div>
          <label htmlFor="prod-name" className="block text-sm font-medium">
            Product Name
          </label>
          <input
            id="prod-name"
            {...register('name')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.name && <p className="text-xs text-rose-600">{errors.name.message}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="prod-cost" className="block text-sm font-medium">
              Unit Cost (Paise) — {formatPaise(Number(watchedPaise) || 0)}
            </label>
            <input
              id="prod-cost"
              type="number"
              {...register('unitCostPaise')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {errors.unitCostPaise && (
              <p className="text-xs text-rose-600">{errors.unitCostPaise.message}</p>
            )}
          </div>
          <div>
            <label htmlFor="prod-unit" className="block text-sm font-medium">
              Unit
            </label>
            <input
              id="prod-unit"
              {...register('unit')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="prod-rop" className="block text-sm font-medium">
              Reorder Point
            </label>
            <input
              id="prod-rop"
              type="number"
              {...register('reorderPoint')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div>
            <label htmlFor="prod-ss" className="block text-sm font-medium">
              Safety Stock
            </label>
            <input
              id="prod-ss"
              type="number"
              {...register('safetyStock')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>
        <div>
          <label htmlFor="prod-sup" className="block text-sm font-medium">
            Preferred Supplier (Optional)
          </label>
          <select
            id="prod-sup"
            {...register('preferredSupplierId')}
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
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Saving...' : 'Create Product'}
        </button>
      </form>
    </Modal>
  );
}

export function ProductsPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const canCreate = hasPermission(permissions, 'products', 'create');
  const canDelete = hasPermission(permissions, 'products', 'delete');
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';

  const query = useQuery({
    queryKey: ['products', page, search],
    queryFn: () => apiRequest(`/products?page=${page}&limit=10${searchParam}`),
  });

  const suppliersQuery = useQuery({
    queryKey: ['suppliers', 'dropdown'],
    queryFn: () => apiRequest('/suppliers?page=1&limit=100'),
    enabled: canCreate,
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(productSchema),
    defaultValues: { unit: 'unit', unitCostPaise: 10000, reorderPoint: 10, safetyStock: 5 },
  });

  const watchedPaise = useWatch({ control, name: 'unitCostPaise' });

  const createMut = useMutation({
    mutationFn: (body) => apiRequest('/products', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      reset({ unit: 'unit', unitCostPaise: 10000, reorderPoint: 10, safetyStock: 5 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id) => apiRequest(`/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });

  const onSubmit = (values) => {
    setFormError('');
    return createMut.mutateAsync({
      ...values,
      preferredSupplierId: values.preferredSupplierId || null,
    });
  };

  const baseCols = [
    { key: 'sku', header: 'SKU' },
    { key: 'name', header: 'Product Name' },
    { key: 'category', header: 'Category' },
    { key: 'unit', header: 'Unit' },
    {
      key: 'unitCostPaise',
      header: 'Unit Cost',
      render: (r) => `${formatPaise(r.unitCostPaise)} (${r.unitCostPaise}p)`,
    },
    { key: 'reorderPoint', header: 'Reorder Point' },
    { key: 'safetyStock', header: 'Safety Stock' },
  ];
  const columns = canDelete
    ? [
        ...baseCols,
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
    : baseCols;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Products &amp; SKUs</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Master SKU catalog with integer minor-unit (paise) pricing and reorder thresholds
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Add Product
          </button>
        )}
      </div>

      <input
        type="search"
        aria-label="Search products"
        placeholder="Search by SKU or name..."
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
      />

      <ProductsTableSection query={query} columns={columns} onPageChange={setPage} />

      <ProductFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        formError={formError}
        onSubmit={handleSubmit(onSubmit)}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
        watchedPaise={watchedPaise}
        suppliers={suppliersQuery.data?.data || []}
      />
    </div>
  );
}
