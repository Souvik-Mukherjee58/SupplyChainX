// Purpose: Mongoose schema and indexes for forecast; indexes here back the org-scoped queries in the repository.
// @ts-check
import { StockMovement } from '../inventory/model.js';
import { Product } from '../products/model.js';

export const ForecastModels = {
  StockMovement,
  Product,
};
