// Purpose: Resolves requisition references and line totals so the service only orchestrates.
// @ts-check
import crypto from 'node:crypto';
import { Money } from '../../domain/money.js';
import { Quantity } from '../../domain/quantity.js';
import { AppError } from '../../utils/envelope.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { supplierRepository } from '../suppliers/repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/requests.js').CreateRequisitionInput} CreateRequisitionInput */

/** @param {string} prefix */
export function genProcurementCode(prefix) {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   data: CreateRequisitionInput,
 *   session: MongoSession
 * }} params
 */
export async function resolveRequisitionRefsAndItems({ orgId, data, session }) {
  const warehouse = await warehouseRepository.findByIdAndOrg(data.warehouseId, orgId, session);
  if (!warehouse) throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');

  if (data.supplierId) {
    const supplier = await supplierRepository.findByIdAndOrg(data.supplierId, orgId, session);
    if (!supplier) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
  }

  const resolvedItems = [];
  let totalMoney = Money.fromMinor(0);
  for (const item of data.items) {
    const product = await productRepository.findByIdAndOrg(item.productId, orgId, session);
    if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found');
    const unitCostPaise = item.unitCostPaise ?? product.unitCostPaise;
    const lineMoney = Money.fromMinor(unitCostPaise).times(Quantity.from(item.quantity));
    const lineTotalPaise = lineMoney.toMinor();
    totalMoney = totalMoney.add(lineMoney);
    resolvedItems.push({
      productId: product._id,
      sku: product.sku,
      name: product.name,
      quantity: item.quantity,
      unitCostPaise,
      lineTotalPaise,
    });
  }

  return { warehouse, resolvedItems, totalAmountPaise: totalMoney.toMinor() };
}
