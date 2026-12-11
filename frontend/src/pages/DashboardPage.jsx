import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client.js';
import { formatPaise } from '../utils/formatters.js';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews.jsx';

function KpiCard({ title, value, subtitle }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {title}
      </p>
      <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100">{value}</p>
      {subtitle && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
    </div>
  );
}

export function DashboardPage() {
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: () => apiRequest('/dashboard/summary'),
  });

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
  const chartData = (data.spendByMonth || []).map((row) => ({
    month: row.month,
    spendRupees: Math.round(row.spendPaise / 100),
    spendPaise: row.spendPaise,
    orderCount: row.orderCount,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Supply Chain Overview</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Live metrics aggregated directly from organization inventory and procurement records
          </p>
        </div>
        <Link
          to="/forecast"
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
        >
          Open Demand Forecast
        </Link>
      </div>

      <section
        aria-label="Key Performance Indicators"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <KpiCard
          title="Inventory Value"
          value={formatPaise(data.inventoryValuePaise)}
          subtitle={`${data.totalUnits} total units on hand`}
        />
        <KpiCard
          title="Low-Stock Alerts"
          value={String(data.lowStockCount)}
          subtitle="SKU-warehouse pairs at or below reorder point"
        />
        <KpiCard
          title="Open Purchase Orders"
          value={String(data.openPosCount)}
          subtitle="OPEN or PARTIALLY_RECEIVED"
        />
        <KpiCard
          title="Supplier On-Time Rate"
          value={
            data.supplierOnTimeRatePct === null ? 'No deliveries' : `${data.supplierOnTimeRatePct}%`
          }
          subtitle={`${data.supplierDeliveriesTotal} completed deliveries`}
        />
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="mb-4 text-lg font-semibold">Monthly Procurement Spend</h2>
        {chartData.length === 0 ? (
          <EmptyState
            title="No purchase orders recorded yet"
            description="Create and convert a requisition into a purchase order to see monthly spend trends."
          />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="month" />
                <YAxis />
                <Tooltip
                  formatter={(_val, _name, props) => [
                    formatPaise(props.payload.spendPaise),
                    'Spend',
                  ]}
                />
                <Bar dataKey="spendRupees" fill="#0284c7" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
  );
}
