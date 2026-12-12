import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/hooks.js';
import { hasPermission } from '../permissions/rbac.js';
import { warehouseSchema } from '../schemas/index.js';
import { DataTable } from '../components/DataTable.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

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
    <DataTable columns={columns} rows={rows} meta={query.data.meta} onPageChange={onPageChange} />
  );
}

function WarehouseFormModal({
  open,
  onClose,
  formError,
  onSubmit,
  register,
  errors,
  isSubmitting,
}) {
  return (
    <Modal open={open} title="New Warehouse" onClose={onClose}>
      {formError && <p className="mb-3 text-sm text-rose-600">{formError}</p>}
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div>
          <label htmlFor="wh-code" className="block text-sm font-medium">
            Warehouse Code
          </label>
          <input
            id="wh-code"
            {...register('code')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.code && <p className="text-xs text-rose-600">{errors.code.message}</p>}
        </div>
        <div>
          <label htmlFor="wh-name" className="block text-sm font-medium">
            Name
          </label>
          <input
            id="wh-name"
            {...register('name')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.name && <p className="text-xs text-rose-600">{errors.name.message}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="wh-city" className="block text-sm font-medium">
              City
            </label>
            <input
              id="wh-city"
              {...register('city')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {errors.city && <p className="text-xs text-rose-600">{errors.city.message}</p>}
          </div>
          <div>
            <label htmlFor="wh-country" className="block text-sm font-medium">
              Country
            </label>
            <input
              id="wh-country"
              {...register('country')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>
        <div>
          <label htmlFor="wh-cap" className="block text-sm font-medium">
            Capacity (Integer Units)
          </label>
          <input
            id="wh-cap"
            type="number"
            {...register('capacityUnits')}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          {errors.capacityUnits && (
            <p className="text-xs text-rose-600">{errors.capacityUnits.message}</p>
          )}
        </div>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          {isSubmitting ? 'Saving...' : 'Create Warehouse'}
        </button>
      </form>
    </Modal>
  );
}

export function WarehousesPage() {
  const { permissions } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const canCreate = hasPermission(permissions, 'warehouses', 'create');
  const canDelete = hasPermission(permissions, 'warehouses', 'delete');
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';

  const query = useQuery({
    queryKey: ['warehouses', page, search],
    queryFn: () => apiRequest(`/warehouses?page=${page}&limit=10${searchParam}`),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(warehouseSchema),
    defaultValues: { country: 'IN', capacityUnits: 1000 },
  });

  const createMut = useMutation({
    mutationFn: (body) => apiRequest('/warehouses', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouses'] });
      reset({ country: 'IN', capacityUnits: 1000 });
      setModalOpen(false);
    },
    onError: (err) => setFormError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id) => apiRequest(`/warehouses/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['warehouses'] }),
  });

  const onSubmit = (values) => {
    setFormError('');
    return createMut.mutateAsync({
      code: values.code,
      name: values.name,
      location: {
        city: values.city,
        state: values.state,
        country: values.country,
        address: values.address,
      },
      capacityUnits: values.capacityUnits,
    });
  };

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
          <h1 className="text-2xl font-bold">Warehouses</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage storage facilities and capacity across your organization
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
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
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      <WarehousesTableSection query={query} columns={columns} onPageChange={setPage} />

      <WarehouseFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        formError={formError}
        onSubmit={handleSubmit(onSubmit)}
        register={register}
        errors={errors}
        isSubmitting={isSubmitting}
      />
    </div>
  );
}
