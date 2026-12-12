import { writeFileSync } from 'node:fs';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { loadConfig, loadEnvFileIfPresent } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { Organization, User } from '../src/modules/auth/model.js';
import { Warehouse } from '../src/modules/warehouses/model.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { Product } from '../src/modules/products/model.js';
import { InventoryBalance, StockMovement } from '../src/modules/inventory/model.js';
import { PurchaseOrder, Requisition } from '../src/modules/procurement/model.js';

function getNumericEnv(name, fallback) {
  const val = Number(process.env[name]);
  return Number.isFinite(val) && val > 0 ? val : fallback;
}

async function resetExistingOrg(orgSlug) {
  const existing = await Organization.findOne({ slug: orgSlug }).lean();
  if (!existing) return;
  const orgId = existing._id;
  await Promise.all([
    StockMovement.deleteMany({ orgId }),
    InventoryBalance.deleteMany({ orgId }),
    PurchaseOrder.deleteMany({ orgId }),
    Requisition.deleteMany({ orgId }),
    Product.deleteMany({ orgId }),
    Supplier.deleteMany({ orgId }),
    Warehouse.deleteMany({ orgId }),
    User.deleteMany({ orgId }),
    Organization.deleteOne({ _id: orgId }),
  ]);
}

function buildWarehouses(orgId, count) {
  const cities = ['Mumbai', 'Delhi', 'Bengaluru', 'Chennai', 'Pune', 'Hyderabad'];
  return Array.from({ length: count }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    orgId,
    code: `SYN-WH-${i + 1}`,
    name: `Synthetic Hub ${i + 1}`,
    location: { city: cities[i % cities.length], country: 'IN' },
    capacityUnits: 500000,
    isActive: true,
  }));
}

function buildSuppliers(orgId, count) {
  const cats = ['electronics', 'packaging', 'raw-material', 'fasteners'];
  return Array.from({ length: count }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    orgId,
    code: `SYN-SUP-${String(i + 1).padStart(3, '0')}`,
    name: `Synthetic Supplier ${i + 1}`,
    category: cats[i % cats.length],
    contact: {
      name: `Synthetic Contact ${i + 1}`,
      email: `supplier${i + 1}@synthetic.local`,
    },
    leadTimeDays: 5 + (i % 10),
    onTimeRate: Number((0.78 + (i % 20) * 0.01).toFixed(2)),
    isActive: true,
  }));
}

function buildProducts(orgId, count, suppliers) {
  const cats = ['fasteners', 'sensors', 'packaging', 'valves', 'cables'];
  return Array.from({ length: count }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    orgId,
    sku: `SYN-SKU-${String(i + 1).padStart(4, '0')}`,
    name: `Synthetic Component ${i + 1}`,
    category: cats[i % cats.length],
    unit: 'unit',
    unitCostPaise: 500 + (i % 50) * 100,
    reorderPoint: 40,
    safetyStock: 20,
    preferredSupplierId: suppliers[i % suppliers.length]._id,
    isActive: true,
  }));
}

function buildBalances(orgId, products, warehouses) {
  const docs = [];
  for (let p = 0; p < products.length; p += 1) {
    for (let w = 0; w < warehouses.length; w += 1) {
      const prod = products[p];
      const lowStock = (p + w) % 12 === 0;
      const qty = lowStock ? 15 : 5000;
      docs.push({
        orgId,
        productId: prod._id,
        warehouseId: warehouses[w]._id,
        quantity: qty,
        totalValuePaise: qty * prod.unitCostPaise,
        avgCostPaise: prod.unitCostPaise,
      });
    }
  }
  return docs;
}

async function insertMovementsInBatches({ orgId, products, warehouses, userId, totalMovements }) {
  const batchSize = 5000;
  const nowMs = Date.now();
  const windowMs = 180 * 86400 * 1000;

  for (let offset = 0; offset < totalMovements; offset += batchSize) {
    const size = Math.min(batchSize, totalMovements - offset);
    const docs = new Array(size);
    for (let j = 0; j < size; j += 1) {
      const idx = offset + j;
      const prod = products[idx % products.length];
      const wh = warehouses[idx % warehouses.length];
      const isReceipt = idx % 3 !== 0;
      const qty = isReceipt ? 25 : 10;
      const ts = new Date(nowMs - ((idx * 97) % windowMs));
      docs[j] = {
        orgId,
        type: isReceipt ? 'receipt' : 'issue',
        productId: prod._id,
        warehouseId: wh._id,
        quantityDelta: isReceipt ? qty : -qty,
        unitCostPaise: prod.unitCostPaise,
        totalCostPaise: qty * prod.unitCostPaise,
        balanceAfter: 5000,
        referenceType: 'synthetic_seed',
        notes: 'synthetic benchmark movement',
        actorUserId: userId,
        createdAt: ts,
        updatedAt: ts,
      };
    }
    await StockMovement.collection.insertMany(docs, { ordered: false });
  }
}

async function insertSamplePurchaseOrders({ orgId, userId, suppliers, warehouses, products }) {
  const reqs = [];
  const pos = [];
  for (let i = 0; i < 20; i += 1) {
    const prod = products[i];
    const sup = suppliers[i % suppliers.length];
    const wh = warehouses[i % warehouses.length];
    const qty = 50;
    const total = qty * prod.unitCostPaise;
    const reqId = new mongoose.Types.ObjectId();
    reqs.push({
      _id: reqId,
      orgId,
      reqNumber: `SYN-REQ-${i + 1}`,
      warehouseId: wh._id,
      supplierId: sup._id,
      requesterId: userId,
      approverId: userId,
      source: 'manual',
      items: [
        {
          productId: prod._id,
          sku: prod.sku,
          name: prod.name,
          quantity: qty,
          unitCostPaise: prod.unitCostPaise,
          lineTotalPaise: total,
        },
      ],
      totalAmountPaise: total,
      status: 'CONVERTED_TO_PO',
      notes: 'synthetic procurement history',
      version: 2,
    });
    pos.push({
      orgId,
      poNumber: `SYN-PO-${i + 1}`,
      requisitionId: reqId,
      supplierId: sup._id,
      warehouseId: wh._id,
      expectedDeliveryDate: new Date(Date.now() + 7 * 86400 * 1000),
      items: [
        {
          productId: prod._id,
          sku: prod.sku,
          name: prod.name,
          orderedQty: qty,
          receivedQty: i % 2 === 0 ? qty : 0,
          unitCostPaise: prod.unitCostPaise,
          lineTotalPaise: total,
        },
      ],
      totalAmountPaise: total,
      status: i % 2 === 0 ? 'CLOSED' : 'OPEN',
      createdBy: userId,
      version: 1,
    });
  }
  await Requisition.insertMany(reqs);
  await PurchaseOrder.insertMany(pos);
}

export async function runSeed() {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  await connectDb(config.MONGO_URI);

  try {
    const orgSlug = process.env.SEED_ORG_SLUG || 'synthetic-load-org';
    const email = process.env.SEED_ADMIN_EMAIL || 'loadtest@synthetic.local';
    const password = process.env.SEED_ADMIN_PASSWORD || 'LoadBenchmark123!';
    const warehouseCount = getNumericEnv('SEED_WAREHOUSES', 5);
    const supplierCount = getNumericEnv('SEED_SUPPLIERS', 20);
    const skuCount = getNumericEnv('SEED_SKUS', 2000);
    const movementCount = getNumericEnv('SEED_MOVEMENTS', 200000);

    await resetExistingOrg(orgSlug);

    const org = await Organization.create({
      name: 'SupplyChainX Synthetic Benchmark Org',
      slug: orgSlug,
    });
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      orgId: org._id,
      name: 'Synthetic Benchmark Owner',
      email,
      passwordHash,
      role: 'owner',
    });

    const warehouses = buildWarehouses(org._id, warehouseCount);
    const suppliers = buildSuppliers(org._id, supplierCount);
    const products = buildProducts(org._id, skuCount, suppliers);
    const balances = buildBalances(org._id, products, warehouses);

    await Warehouse.insertMany(warehouses);
    await Supplier.insertMany(suppliers);
    await Product.insertMany(products);
    await InventoryBalance.collection.insertMany(balances, { ordered: false });
    await InventoryBalance.syncIndexes();
    await insertMovementsInBatches({
      orgId: org._id,
      products,
      warehouses,
      userId: user._id,
      totalMovements: movementCount,
    });
    await insertSamplePurchaseOrders({
      orgId: org._id,
      userId: user._id,
      suppliers,
      warehouses,
      products,
    });

    const metadata = {
      synthetic: true,
      orgId: org._id.toString(),
      orgSlug,
      email,
      warehouseIds: warehouses.map((w) => w._id.toString()),
      supplierIds: suppliers.map((s) => s._id.toString()),
      productIds: products.slice(0, 50).map((p) => p._id.toString()),
      counts: {
        warehouses: warehouses.length,
        suppliers: suppliers.length,
        products: products.length,
        balances: balances.length,
        movements: movementCount,
      },
    };

    if (process.env.SEED_OUT_FILE) {
      writeFileSync(process.env.SEED_OUT_FILE, JSON.stringify(metadata, null, 2));
    }
    process.stdout.write(`${JSON.stringify(metadata)}\n`);
    return metadata;
  } finally {
    await disconnectDb();
  }
}

runSeed().catch((err) => {
  console.error(err);
  process.exit(1);
});
