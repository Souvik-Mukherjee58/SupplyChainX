// Purpose: Business rules for procurement; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { requisitionService } from './requisitionService.js';
import { purchaseOrderService } from './purchaseOrderService.js';
import { reorderSettingsService } from './reorderSettingsService.js';

export const procurementService = {
  ...requisitionService,
  ...purchaseOrderService,
  ...reorderSettingsService,
};
