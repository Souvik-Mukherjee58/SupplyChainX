// Purpose: Operational dashboard: KPIs, spend trend and analytics export.
// @ts-check
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MINOR_UNITS_PER_MAJOR } from '@supplychainx/shared/domain';
import {
  AnalyticsFilterBar,
  OperationalKpiRow,
  PrimaryOverviewKpis,
  SpendChartSection,
} from '../components/DashboardWidgets.jsx';
import { ErrorState, LoadingState } from '../components/StateViews.jsx';
import { fetchAnalyticsExportBlob, useDashboardData } from '../hooks/useDashboardQueries.js';

/** @typedef {import('../hooks/useDashboardQueries.js').AnalyticsFilterState} AnalyticsFilterState */
/** @typedef {import('../types/operations.js').DashboardSummaryDto} DashboardSummaryDto */

/**
 * @param {string} analyticsQueryString
 * @param {(msg: string) => void} setExportError
 */
async function triggerCsvDownload(analyticsQueryString, setExportError) {
  setExportError('');
  try {
    const blob = await fetchAnalyticsExportBlob(analyticsQueryString);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'supplychainx-analytics.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    setExportError(err instanceof Error ? err.message : 'CSV export failed');
  }
}

/**
 * @param {{ onExport: () => void, exportError: string }} props
 */
function DashboardHeader({ onExport, exportError }) {
  return (
    <>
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
            onClick={onExport}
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
    </>
  );
}

/**
 * @param {{
 *   data: DashboardSummaryDto,
 *   filters: AnalyticsFilterState,
 *   setFilters: import('react').Dispatch<import('react').SetStateAction<AnalyticsFilterState>>,
 *   dashboard: ReturnType<typeof useDashboardData>
 * }} props
 */
function DashboardBody({ data, filters, setFilters, dashboard }) {
  const chartData = (data.spendByMonth ?? []).map((row) => ({
    month: row.month,
    spendRupees: Math.round(row.spendPaise / MINOR_UNITS_PER_MAJOR),
    spendPaise: row.spendPaise,
    orderCount: row.orderCount,
  }));
  return (
    <>
      <PrimaryOverviewKpis data={data} />
      <section
        aria-label="Operational Analytics & Filters"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Operational Analytics</h2>
          <AnalyticsFilterBar
            filters={filters}
            setFilters={setFilters}
            warehouses={dashboard.warehousesQuery.data?.data ?? []}
            suppliers={dashboard.suppliersQuery.data?.data ?? []}
            products={dashboard.productsQuery.data?.data ?? []}
          />
        </div>
        <OperationalKpiRow kpis={dashboard.analyticsQuery.data?.data?.kpis} />
      </section>
      <SpendChartSection chartData={chartData} />
    </>
  );
}

export function DashboardPage() {
  /** @type {[AnalyticsFilterState, import('react').Dispatch<import('react').SetStateAction<AnalyticsFilterState>>]} */
  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    warehouseId: '',
    supplierId: '',
    productId: '',
  });
  const [exportError, setExportError] = useState('');
  const dashboard = useDashboardData(filters);
  const { summaryQuery } = dashboard;

  if (summaryQuery.isLoading) return <LoadingState message="Computing organization KPIs..." />;
  if (summaryQuery.isError) {
    return (
      <ErrorState
        message={summaryQuery.error?.message || 'Failed to load dashboard'}
        onRetry={() => summaryQuery.refetch()}
      />
    );
  }
  const data = summaryQuery.data?.data;
  if (!data) return <ErrorState message="Dashboard summary unavailable" />;

  return (
    <div className="space-y-6">
      <DashboardHeader
        onExport={() => triggerCsvDownload(dashboard.analyticsQueryString, setExportError)}
        exportError={exportError}
      />
      <DashboardBody data={data} filters={filters} setFilters={setFilters} dashboard={dashboard} />
    </div>
  );
}
