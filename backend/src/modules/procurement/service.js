// @ts-check
import { requisitionService } from './requisitionService.js';
import { purchaseOrderService } from './purchaseOrderService.js';

export const procurementService = {
  ...requisitionService,
  ...purchaseOrderService,
};
