import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiFetchRaw, apiRequest } from '../api/client.js';
import {
  AnalyticsFilterBar,
  OperationalKpiRow,
  PrimaryOverviewKpis,
  SpendChartSection,
} from '../components/DashboardWidgets.jsx';
import { ErrorState, LoadingState } from '../components/StateViews.jsx';

function buildAnalyticsQuery(filters) {
  const params = new URLSearchParams();
  for (const key of ['startDate', 'endDate', 'warehouseId', 'supplierId', 'productId']) {
    if (filters[key]) params.set(key, filters[key]);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function useDashboardData(filters) {
  const analyticsQueryString = buildAnalyticsQuery(filters);
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: () => apiRequest('/dashboard/summary'),
  });
  const analyticsQuery = useQuery({
    queryKey: ['analytics', 'overview', filters],
    queryFn: () => apiRequest(`/analytics/overview${analyticsQueryString}`),
    retry: false,
  });
  const warehousesQuery = useQuery({
    queryKey: ['warehouses-filter'],
    queryFn: () => apiRequest('/warehouses?page=1&limit=50'),
    retry: false,
  });
  const suppliersQuery = useQuery({
    queryKey: ['suppliers-filter'],
    queryFn: () => apiRequest('/suppliers?page=1&limit=50'),
    retry: false,
  });
  const productsQuery = useQuery({
    queryKey: ['products-filter'],
    queryFn: () => apiRequest('/products?page=1&limit=50'),
    retry: false,
  });
  return {
    analyticsQueryString,
    summaryQuery,
    analyticsQuery,
    warehousesQuery,
    suppliersQuery,
    productsQuery,
  };
}

async function triggerCsvDownload(analyticsQueryString, setExportError) {
  setExportError('');
  try {
    const res = await apiFetchRaw(`/analytics/export${analyticsQueryString}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'supplychainx-analytics.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    setExportError(err.message || 'CSV export failed');
  }
}

function extractFilterLists({ warehousesQuery, suppliersQuery, productsQuery }) {
  return {
    warehouses: warehousesQuery.data?.data ?? [],
    suppliers: suppliersQuery.data?.data ?? [],
    products: productsQuery.data?.data ?? [],
  };
}

export function DashboardPage() {
  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    warehouseId: '',
    supplierId: '',
    productId: '',
  });
  const [exportError, setExportError] = useState('');

  const {
    analyticsQueryString,
    summaryQuery,
    analyticsQuery,
    warehousesQuery,
    suppliersQuery,
    productsQuery,
  } = useDashboardData(filters);

  if (summaryQuery.isLoading) return <LoadingState message="Computing organization KPIs..." />;
  if (summaryQuery.isError) {
    return (
      <ErrorState
        message={summaryQuery.error?.message || 'Failed to load dashboard'}
        onRetry={() => summaryQuery.refetch()}
      />
    );
  }

  const data = summaryQuery.data.data;
  const chartData = (data.spendByMonth ?? []).map((row) => ({
    month: row.month,
    spendRupees: Math.round(row.spendPaise / 100),
    spendPaise: row.spendPaise,
    orderCount: row.orderCount,
  }));
  const filterLists = extractFilterLists({ warehousesQuery, suppliersQuery, productsQuery });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Supply Chain Overview</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Live metrics aggregated directly from organization inventory and procurement records
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => triggerCsvDownload(analyticsQueryString, setExportError)}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
          >
            Export Analytics CSV
          </button>
          <Link
            to="/forecast"
            className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
          >
            Open Demand Forecast
          </Link>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-sm text-rose-600">
          {exportError}
        </p>
      )}

      <PrimaryOverviewKpis data={data} />

      <section
        aria-label="Operational Analytics & Filters"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Operational Analytics</h2>
          <AnalyticsFilterBar filters={filters} setFilters={setFilters} {...filterLists} />
        </div>
        <OperationalKpiRow kpis={analyticsQuery.data?.data?.kpis} />
      </section>

      <SpendChartSection chartData={chartData} />
    </div>
  );
}
