// Purpose: Business rules for analytics; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { analyticsRepository } from './repository.js';

/** @typedef {import('../../types/common.js').OrgIdLike} OrgIdLike */
/** @typedef {import('../../types/requests.js').AnalyticsFilterQuery} AnalyticsFilterQuery */

/**
 * @param {string | number | null | undefined} val
 * @returns {string}
 */
function escapeCsv(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const analyticsService = {
  /**
   * @param {AnalyticsFilterQuery & { orgId: OrgIdLike }} params
   */
  async getOverview(params) {
    return analyticsRepository.aggregateAnalytics(params);
  },

  /**
   * @param {AnalyticsFilterQuery & { orgId: OrgIdLike }} params
   */
  async exportCsv(params) {
    const data = await analyticsRepository.aggregateAnalytics(params);
    const rows = [
      ['metric', 'value', 'category'],
      ['inventoryTurnover', data.kpis.inventoryTurnover ?? 'N/A', 'kpi'],
      ['stockoutRate', data.kpis.stockoutRate ?? 'N/A', 'kpi'],
      ['fulfilmentRate', data.kpis.fulfilmentRate ?? 'N/A', 'kpi'],
      ['onTimeDeliveryRate', data.kpis.onTimeDeliveryRate ?? 'N/A', 'kpi'],
      ['forecastAccuracyRate', data.kpis.forecastAccuracyRate ?? 'N/A', 'kpi'],
      ['deliveryDelayAccuracyRate', data.kpis.deliveryDelayAccuracyRate ?? 'N/A', 'kpi'],
      ['totalInventoryValuePaise', data.totals.totalInventoryValuePaise, 'totals'],
      ['cogsPaise', data.totals.cogsPaise, 'totals'],
      ['unitsIssued', data.totals.unitsIssued, 'totals'],
      ['orderedQty', data.totals.orderedQty, 'totals'],
      ['receivedQty', data.totals.receivedQty, 'totals'],
      ['totalSpendPaise', data.totals.totalSpendPaise, 'totals'],
      ['deliveredShipments', data.totals.deliveredShipments, 'totals'],
      ['onTimeShipments', data.totals.onTimeShipments, 'totals'],
      ['evaluatedForecastCount', data.totals.evaluatedForecastCount, 'totals'],
    ];

    return rows.map((row) => row.map(escapeCsv).join(',')).join('\n') + '\n';
  },
};
