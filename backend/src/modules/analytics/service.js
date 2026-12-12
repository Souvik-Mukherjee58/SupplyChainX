// @ts-check
import { analyticsRepository } from './repository.js';

function escapeCsv(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const analyticsService = {
  async getOverview(params) {
    return analyticsRepository.aggregateAnalytics(params);
  },

  async exportCsv(params) {
    const data = await analyticsRepository.aggregateAnalytics(params);
    const rows = [
      ['metric', 'value', 'category'],
      ['inventoryTurnover', data.kpis.inventoryTurnover, 'kpi'],
      ['stockoutRate', data.kpis.stockoutRate, 'kpi'],
      ['fulfilmentRate', data.kpis.fulfilmentRate, 'kpi'],
      ['onTimeDeliveryRate', data.kpis.onTimeDeliveryRate, 'kpi'],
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
