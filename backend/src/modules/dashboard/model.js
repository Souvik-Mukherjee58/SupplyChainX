// Purpose: Mongoose schema and indexes for dashboard; indexes here back the org-scoped queries in the repository.
// @ts-check
import { InventoryBalance } from '../inventory/model.js';
import { Product } from '../products/model.js';
import { PurchaseOrder } from '../procurement/model.js';
import { Supplier } from '../suppliers/model.js';

export const DashboardModels = {
  InventoryBalance,
  Product,
  PurchaseOrder,
  Supplier,
};
