// Purpose: Product catalogue list and CRUD for permitted roles.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { DataTable } from '../components/DataTable.jsx';
import { ProductFormModal } from '../components/ProductFormModal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { useAuth } from '../context/hooks.js';
import {
  useProductMutations,
  useProductsList,
  useSupplierDropdown,
} from '../hooks/useMasterDataQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { productSchema } from '../schemas/index.js';
import { formatPaise } from '../utils/formatters.js';
import { settleHandled } from '../utils/mutations.js';
import { ActionError } from '../components/ActionError.jsx';

/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @param {{
 *   query: ReturnType<typeof useProductsList>,
 *   columns: TableColumn<ProductDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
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
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

/**
 * @param {boolean} canDelete
 * @param {(id: string) => void} onDelete
 * @returns {TableColumn<ProductDto>[]}
 */
function buildProductColumns(canDelete, onDelete) {
  /** @type {TableColumn<ProductDto>[]} */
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
  if (!canDelete) return baseCols;
  return [
    ...baseCols,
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

function useProductsController() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const canCreate = hasPermission(permissions, 'products', 'create');
  const query = useProductsList(page, search);
  const suppliersQuery = useSupplierDropdown(canCreate);
  const form = useForm({
    resolver: zodResolver(productSchema),
    defaultValues: { unit: 'unit', unitCostPaise: 10000, reorderPoint: 10, safetyStock: 5 },
  });
  const watchedPaise = useWatch({ control: form.control, name: 'unitCostPaise' });
  const { createMut, deleteMut } = useProductMutations({
    onSuccess: () => {
      form.reset({ unit: 'unit', unitCostPaise: 10000, reorderPoint: 10, safetyStock: 5 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });
  const columns = buildProductColumns(hasPermission(permissions, 'products', 'delete'), (id) =>
    deleteMut.mutate(id)
  );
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
    query,
    suppliersQuery,
    form,
    watchedPaise,
    createMut,
    columns,
  };
}

export function ProductsPage() {
  const ctrl = useProductsController();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Products &amp; SKUs</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Master SKU catalog with integer minor-unit (paise) pricing and reorder thresholds
          </p>
        </div>
        {ctrl.canCreate && (
          <button
            type="button"
            onClick={() => ctrl.setModalOpen(true)}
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
        value={ctrl.search}
        onChange={(e) => {
          ctrl.setSearch(e.target.value);
          ctrl.setPage(1);
        }}
        className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
      />
      {/* G12: a refused delete (409 IN_USE) says why. */}
      <ActionError message={ctrl.deleteMut.error?.message ?? ''} />
      <ProductsTableSection query={ctrl.query} columns={ctrl.columns} onPageChange={ctrl.setPage} />
      <ProductFormModal
        open={ctrl.modalOpen}
        onClose={() => ctrl.setModalOpen(false)}
        formError={ctrl.formError}
        onSubmit={ctrl.form.handleSubmit((vals) => {
          ctrl.setFormError('');
          return settleHandled(
            ctrl.createMut.mutateAsync({
              ...vals,
              preferredSupplierId: vals.preferredSupplierId || null,
            })
          );
        })}
        register={ctrl.form.register}
        errors={ctrl.form.formState.errors}
        isSubmitting={ctrl.form.formState.isSubmitting}
        watchedPaise={ctrl.watchedPaise}
        suppliers={ctrl.suppliersQuery.data?.data || []}
      />
    </div>
  );
}
