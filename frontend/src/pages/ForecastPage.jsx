import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../api/client.js';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

export function ForecastPage() {
  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [horizonDays, setHorizonDays] = useState(14);

  const productsQuery = useQuery({
    queryKey: ['products', 'forecast'],
    queryFn: () => apiRequest('/products?page=1&limit=100'),
  });

  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'forecast'],
    queryFn: () => apiRequest('/warehouses?page=1&limit=100'),
  });

  const forecastMut = useMutation({
    mutationFn: (body) => apiRequest('/forecast/demand', { method: 'POST', body }),
  });

  const products = productsQuery.data?.data || [];
  const warehouses = warehousesQuery.data?.data || [];
  const activeProductId = productId || products[0]?._id || '';

  const handleRun = (e) => {
    e.preventDefault();
    if (!activeProductId) return;
    forecastMut.mutate({
      productId: activeProductId,
      ...(warehouseId ? { warehouseId } : {}),
      horizonDays: Number(horizonDays),
    });
  };

  const result = forecastMut.data?.data;
  const chartData = (result?.forecast || []).map((pt) => ({
    date: pt.date,
    predictedQty: pt.predictedQty,
    interval: [pt.lowerBound, pt.upperBound],
    lowerBound: pt.lowerBound,
    upperBound: pt.upperBound,
  }));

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
            disabled={!activeProductId || forecastMut.isPending}
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {forecastMut.isPending ? 'Running ML Inference...' : 'Generate Forecast'}
          </button>
        </div>
      </form>

      {forecastMut.isPending && <LoadingState message="Querying FastAPI ML model registry..." />}
      {forecastMut.isError && <ErrorState message={forecastMut.error.message} />}

      {!forecastMut.isPending && !forecastMut.isError && !result && (
        <EmptyState
          title="Ready to forecast demand"
          description="Select a product SKU and horizon above, then click Generate Forecast."
        />
      )}

      {result && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs uppercase text-slate-500">Total Predicted Demand</p>
              <p className="mt-1 text-2xl font-bold">{result.totalPredictedQty}</p>
              <p className="text-xs text-slate-500">
                Next {result.horizonDays} days ({result.historyDaysCount} org history days)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs uppercase text-slate-500">Active ML Model</p>
              <p className="mt-1 text-lg font-bold">
                {result.isBaseline || result.algorithm === 'seasonal_naive'
                  ? 'Baseline (seasonal_naive)'
                  : result.algorithm}
              </p>
              <p className="text-xs text-slate-500">
                {result.modelName} ({result.modelVersion}) · {result.granularity || 'weekly'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs uppercase text-slate-500">Primary: WAPE / MASE</p>
              <p className="mt-1 text-lg font-bold">
                {result.metrics?.wape !== undefined
                  ? `${(result.metrics.wape * 100).toFixed(1)}%`
                  : '—'}{' '}
                / {result.metrics?.mase ?? '—'}
              </p>
              <p className="text-xs text-slate-500">
                MAE {result.metrics?.mae ?? '—'} · RMSE {result.metrics?.rmse ?? '—'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs uppercase text-slate-500">Interval Coverage / sMAPE</p>
              <p className="mt-1 text-lg font-bold">
                {result.metrics?.empirical_coverage_80 !== undefined
                  ? `${(result.metrics.empirical_coverage_80 * 100).toFixed(1)}%`
                  : '—'}{' '}
                / {result.metrics?.smape ?? '—'}%
              </p>
              <p className="text-xs text-slate-500">Empirical 80% interval coverage</p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-4 text-lg font-semibold">
              Daily Forecast &amp; 80% Prediction Interval ({result.product?.sku})
            </h2>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="interval"
                    stroke="none"
                    fill="#38bdf8"
                    fillOpacity={0.2}
                    name="80% Interval"
                  />
                  <Line
                    type="monotone"
                    dataKey="predictedQty"
                    stroke="#0284c7"
                    strokeWidth={2}
                    name="Predicted Qty"
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-3 text-lg font-semibold">Step-1 Feature Contributions</h2>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(result.featureContributions || []).map((fc) => (
                <div
                  key={fc.feature}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800"
                >
                  <div>
                    <span className="font-mono text-xs font-semibold">{fc.feature}</span>
                    <span className="ml-2 text-xs text-slate-500">val={fc.value}</span>
                  </div>
                  <span
                    className={`font-semibold ${
                      fc.contribution >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {fc.contribution >= 0 ? `+${fc.contribution}` : fc.contribution}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
