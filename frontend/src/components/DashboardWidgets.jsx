// Purpose: Dashboard filter bar, KPI rows and spend chart, split out so the page only composes data.
// @ts-check
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AXIS_PROPS,
  BAR_CURSOR,
  CHART_SERIES,
  GRID_PROPS,
  TOOLTIP_PROPS,
} from '../utils/chartTheme.js';
import { formatPaise } from '../utils/formatters.js';
import { EmptyState } from './StateViews.jsx';

/** @typedef {import('../hooks/useDashboardQueries.js').AnalyticsFilterState} AnalyticsFilterState */
/** @typedef {import('../types/api.js').ProductDto} ProductDto */
/** @typedef {import('../types/api.js').SupplierDto} SupplierDto */
/** @typedef {import('../types/api.js').WarehouseDto} WarehouseDto */
/** @typedef {import('../types/operations.js').AnalyticsKpisDto} AnalyticsKpisDto */
/** @typedef {import('../types/operations.js').DashboardSummaryDto} DashboardSummaryDto */

/**
 * @param {{ title: string, value: string, subtitle?: string | undefined }} props
 */
function KpiCard({ title, value, subtitle }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </p>
      <p className="mt-2 text-2xl font-bold text-foreground">{value}</p>
      {subtitle && <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

/**
 * @param {{
 *   filters: AnalyticsFilterState,
 *   setFilters: import('react').Dispatch<import('react').SetStateAction<AnalyticsFilterState>>,
 *   warehouses: WarehouseDto[],
 *   suppliers: SupplierDto[],
 *   products: ProductDto[]
 * }} props
 */
export function AnalyticsFilterBar({ filters, setFilters, warehouses, suppliers, products }) {
  return (
    <div className="flex flex-wrap gap-2">
      <input
        type="date"
        aria-label="Analytics start date"
        value={filters.startDate}
        onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))}
        className="rounded-lg border border-input px-2.5 py-1.5 text-xs bg-field"
      />
      <input
        type="date"
        aria-label="Analytics end date"
        value={filters.endDate}
        onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))}
        className="rounded-lg border border-input px-2.5 py-1.5 text-xs bg-field"
      />
      <select
        aria-label="Filter by warehouse"
        value={filters.warehouseId}
        onChange={(e) => setFilters((f) => ({ ...f, warehouseId: e.target.value }))}
        className="rounded-lg border border-input px-2.5 py-1.5 text-xs bg-field"
      >
        <option value="">All Warehouses</option>
        {warehouses.map((w) => (
          <option key={w._id} value={w._id}>
            {w.code} — {w.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Filter by supplier"
        value={filters.supplierId}
        onChange={(e) => setFilters((f) => ({ ...f, supplierId: e.target.value }))}
        className="rounded-lg border border-input px-2.5 py-1.5 text-xs bg-field"
      >
        <option value="">All Suppliers</option>
        {suppliers.map((s) => (
          <option key={s._id} value={s._id}>
            {s.code} — {s.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Filter by product"
        value={filters.productId}
        onChange={(e) => setFilters((f) => ({ ...f, productId: e.target.value }))}
        className="rounded-lg border border-input px-2.5 py-1.5 text-xs bg-field"
      >
        <option value="">All Products</option>
        {products.map((p) => (
          <option key={p._id} value={p._id}>
            {p.sku} — {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * A rate as a whole percentage, or N/A when there is nothing to measure (null).
 * @param {number | null} rate
 */
const percentOrNa = (rate) => (rate === null ? 'N/A' : `${Math.round(rate * 100)}%`);

/** @param {{ kpis?: AnalyticsKpisDto | undefined }} props */
export function OperationalKpiRow({ kpis }) {
  if (!kpis) return null;
  const turnover = kpis.inventoryTurnover === null ? 'N/A' : String(kpis.inventoryTurnover);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <KpiCard title="Inventory Turnover" value={turnover} />
      <KpiCard title="Stockout Rate" value={percentOrNa(kpis.stockoutRate)} />
      <KpiCard title="Fulfilment Rate" value={percentOrNa(kpis.fulfilmentRate)} />
      <KpiCard title="Shipment On-Time" value={percentOrNa(kpis.onTimeDeliveryRate)} />
      <KpiCard title="Forecast Accuracy" value={percentOrNa(kpis.forecastAccuracyRate)} />
    </div>
  );
}

/**
 * @typedef {object} ChartSpendPoint
 * @property {string} month
 * @property {number} spendRupees
 * @property {number} spendPaise
 * @property {number} orderCount
 */

/** @param {{ chartData: ChartSpendPoint[] }} props */
export function SpendChartSection({ chartData }) {
  return (
    <section className="rounded-xl border border-border bg-card p-6 shadow-sm">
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
              <CartesianGrid {...GRID_PROPS} />
              <XAxis dataKey="month" {...AXIS_PROPS} />
              <YAxis {...AXIS_PROPS} />
              <Tooltip
                {...TOOLTIP_PROPS}
                cursor={BAR_CURSOR}
                formatter={(_val, _name, item) => [
                  formatPaise(item?.payload?.spendPaise ?? 0),
                  'Spend',
                ]}
              />
              <Bar dataKey="spendRupees" fill={CHART_SERIES.primary} radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

/** @param {{ data: DashboardSummaryDto }} props */
export function PrimaryOverviewKpis({ data }) {
  const onTimeLabel =
    data.supplierOnTimeRatePct === null ? 'No deliveries' : `${data.supplierOnTimeRatePct}%`;
  return (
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
        value={onTimeLabel}
        subtitle={`${data.supplierDeliveriesTotal} completed deliveries`}
      />
    </section>
  );
}
