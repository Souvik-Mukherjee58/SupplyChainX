// Purpose: Demand forecast lookup by product and warehouse.
// @ts-check
import { useState } from 'react';
import { ForecastResultSection } from '../components/ForecastResultSection.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';
import { useDemandForecastMutation, useForecastLookups } from '../hooks/useOperationsQueries.js';

/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */
/** @typedef {import('../types/operations.js').ForecastResponseDto} ForecastResponseDto */

/**
 * @param {{
 *   forecastMut: ReturnType<typeof useDemandForecastMutation>,
 *   result: ForecastResponseDto | undefined
 * }} props
 */
function ForecastStatusSection({ forecastMut, result }) {
  if (forecastMut.isPending)
    return <LoadingState message="Querying FastAPI ML model registry..." />;
  if (forecastMut.isError) return <ErrorState message={forecastMut.error.message} />;
  if (!result) {
    return (
      <EmptyState
        title="Ready to forecast demand"
        description="Select a product SKU and horizon above, then click Generate Forecast."
      />
    );
  }
  return <ForecastResultSection result={result} />;
}

/**
 * @param {{
 *   products: ProductDto[],
 *   warehouses: WarehouseDto[],
 *   activeProductId: string,
 *   setProductId: (id: string) => void,
 *   warehouseId: string,
 *   setWarehouseId: (id: string) => void
 * }} props
 */
function ForecastEntitySelectors({
  products,
  warehouses,
  activeProductId,
  setProductId,
  warehouseId,
  setWarehouseId,
}) {
  return (
    <>
      <div>
        <label htmlFor="fc-prod" className="block text-sm font-medium">
          Product SKU
        </label>
        <select
          id="fc-prod"
          value={activeProductId}
          onChange={(e) => setProductId(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          {products.length === 0 && <option value="">No products available</option>}
          {products.map((p) => (
            <option key={p._id} value={p._id}>
              {p.sku} — {p.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="fc-wh" className="block text-sm font-medium">
          Warehouse Scope
        </label>
        <select
          id="fc-wh"
          value={warehouseId}
          onChange={(e) => setWarehouseId(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">All Warehouses</option>
          {warehouses.map((w) => (
            <option key={w._id} value={w._id}>
              {w.code} — {w.name}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

/**
 * @param {{
 *   horizonDays: number,
 *   setHorizonDays: (h: number) => void,
 *   canSubmit: boolean,
 *   isPending: boolean
 * }} props
 */
function ForecastHorizonAndSubmit({ horizonDays, setHorizonDays, canSubmit, isPending }) {
  return (
    <>
      <div>
        <label htmlFor="fc-horizon" className="block text-sm font-medium">
          Horizon (Days)
        </label>
        <select
          id="fc-horizon"
          value={horizonDays}
          onChange={(e) => setHorizonDays(Number(e.target.value))}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value={7}>7 Days</option>
          <option value={14}>14 Days</option>
          <option value={30}>30 Days</option>
        </select>
      </div>
      <div className="flex items-end">
        <button
          type="submit"
          disabled={!canSubmit || isPending}
          className="w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
        >
          {isPending ? 'Running ML Inference...' : 'Generate Forecast'}
        </button>
      </div>
    </>
  );
}

export function ForecastPage() {
  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [horizonDays, setHorizonDays] = useState(14);
  const { productsQuery, warehousesQuery } = useForecastLookups();
  const forecastMut = useDemandForecastMutation();

  const products = productsQuery.data?.data ?? [];
  const warehouses = warehousesQuery.data?.data ?? [];
  const activeProductId = productId || products[0]?._id || '';

  const handleRun = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    if (!activeProductId) return;
    forecastMut.mutate({
      productId: activeProductId,
      horizonDays: Number(horizonDays),
      ...(warehouseId ? { warehouseId } : {}),
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Classic ML Demand Forecast</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Walk-forward validated regression model (UCI Online Retail II) with empirical prediction
          intervals and feature attributions
        </p>
      </div>
      <form
        onSubmit={handleRun}
        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <ForecastEntitySelectors
          products={products}
          warehouses={warehouses}
          activeProductId={activeProductId}
          setProductId={setProductId}
          warehouseId={warehouseId}
          setWarehouseId={setWarehouseId}
        />
        <ForecastHorizonAndSubmit
          horizonDays={horizonDays}
          setHorizonDays={setHorizonDays}
          canSubmit={Boolean(activeProductId)}
          isPending={forecastMut.isPending}
        />
      </form>
      <ForecastStatusSection forecastMut={forecastMut} result={forecastMut.data?.data} />
    </div>
  );
}
