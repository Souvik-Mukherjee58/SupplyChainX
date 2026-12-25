// Purpose: Warehouse list and CRUD for permitted roles.
// @ts-check
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { DataTable } from '../components/DataTable.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { WarehouseFormModal } from '../components/WarehouseFormModal.jsx';
import { useAuth } from '../context/hooks.js';
import { useWarehouseMutations, useWarehousesList } from '../hooks/useMasterDataQueries.js';
import { hasPermission } from '../permissions/rbac.js';
import { warehouseSchema } from '../schemas/index.js';
import { settleHandled } from '../utils/mutations.js';
import { ActionError } from '../components/ActionError.jsx';

/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */
/** @template T @typedef {import('../types/operations.js').TableColumn<T>} TableColumn */

/**
 * @param {{
 *   query: ReturnType<typeof useWarehousesList>,
 *   columns: TableColumn<WarehouseDto>[],
 *   onPageChange: (p: number) => void
 * }} props
 */
function WarehousesTableSection({ query, columns, onPageChange }) {
  if (query.isLoading) return <LoadingState message="Loading warehouses..." />;
  if (query.isError)
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  const rows = query.data?.data || [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No warehouses yet"
        description="Add your first warehouse to begin tracking stock balances."
      />
    );
  }
  return (
    <DataTable columns={columns} rows={rows} meta={query.data?.meta} onPageChange={onPageChange} />
  );
}

/**
 * @param {boolean} canDelete
 * @param {(id: string) => void} onDelete
 * @returns {TableColumn<WarehouseDto>[]}
 */
function buildWarehouseColumns(canDelete, onDelete) {
  /** @type {TableColumn<WarehouseDto>[]} */
  const baseCols = [
    { key: 'code', header: 'Code' },
    { key: 'name', header: 'Name' },
    {
      key: 'location',
      header: 'Location',
      render: (r) => `${r.location?.city || ''}, ${r.location?.country || ''}`,
    },
    { key: 'capacityUnits', header: 'Capacity (Units)' },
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

function useWarehousesController() {
  const { permissions } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const query = useWarehousesList(page, search);
  const form = useForm({
    resolver: zodResolver(warehouseSchema),
    defaultValues: { country: 'IN', capacityUnits: 1000 },
  });
  const { createMut, deleteMut } = useWarehouseMutations({
    onSuccess: () => {
      form.reset({ country: 'IN', capacityUnits: 1000 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });
  const columns = buildWarehouseColumns(hasPermission(permissions, 'warehouses', 'delete'), (id) =>
    deleteMut.mutate(id)
  );
  return {
    permissions,
    search,
    setSearch,
    setPage,
    modalOpen,
    setModalOpen,
    formError,
    deleteMut,
    setFormError,
    query,
    form,
    createMut,
    columns,
  };
}

/** @param {{ canCreate: boolean, onOpen: () => void, search: string, onSearchChange: (s: string) => void }} props */
function WarehousesToolbar({ canCreate, onOpen, search, onSearchChange }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Warehouses</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage storage facilities and capacity across your organization
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={onOpen}
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Add Warehouse
          </button>
        )}
      </div>
      <div>
        <label htmlFor="wh-search" className="sr-only">
          Search warehouses
        </label>
        <input
          id="wh-search"
          type="search"
          placeholder="Search by code, name, or city..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>
    </>
  );
}

export function WarehousesPage() {
  const ctrl = useWarehousesController();
  return (
    <div className="space-y-4">
      <WarehousesToolbar
        canCreate={hasPermission(ctrl.permissions, 'warehouses', 'create')}
        onOpen={() => ctrl.setModalOpen(true)}
        search={ctrl.search}
        onSearchChange={(s) => {
          ctrl.setSearch(s);
          ctrl.setPage(1);
        }}
      />
      {/* G12: a refused delete (409 IN_USE) says why. */}
      <ActionError message={ctrl.deleteMut.error?.message ?? ''} />
      <WarehousesTableSection
        query={ctrl.query}
        columns={ctrl.columns}
        onPageChange={ctrl.setPage}
      />
      <WarehouseFormModal
        open={ctrl.modalOpen}
        onClose={() => ctrl.setModalOpen(false)}
        formError={ctrl.formError}
        onSubmit={ctrl.form.handleSubmit((vals) => {
          ctrl.setFormError('');
          return settleHandled(
            ctrl.createMut.mutateAsync({
              code: vals.code,
              name: vals.name,
              location: {
                city: vals.city,
                state: vals.state,
                country: vals.country,
                address: vals.address,
              },
              capacityUnits: vals.capacityUnits,
            })
          );
        })}
        register={ctrl.form.register}
        errors={ctrl.form.formState.errors}
        isSubmitting={ctrl.form.formState.isSubmitting}
      />
    </div>
  );
}
