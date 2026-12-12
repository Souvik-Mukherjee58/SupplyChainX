import { performance } from 'node:perf_hooks';
import { loadConfig, loadEnvFileIfPresent } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { Organization } from '../src/modules/auth/model.js';
import { InventoryBalance } from '../src/modules/inventory/model.js';
import { inventoryService } from '../src/modules/inventory/service.js';
import { dashboardRepository } from '../src/modules/dashboard/repository.js';
import { toObjectId } from '../src/utils/objectId.js';

function summarizeExplain(exp) {
  const firstStage = Array.isArray(exp?.stages) ? exp.stages[0] : null;
  const stats = exp?.executionStats ?? firstStage?.$cursor?.executionStats ?? {};
  const val = (k) => (stats[k] === undefined ? null : stats[k]);
  return {
    executionTimeMillis: val('executionTimeMillis'),
    totalDocsExamined: val('totalDocsExamined'),
    totalKeysExamined: val('totalKeysExamined'),
    nReturned: val('nReturned'),
  };
}

async function timeCalls(label, runs, fn) {
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((s, v) => s + v, 0) / times.length;
  const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
  return { label, runs, avgMs: Number(avg.toFixed(2)), p95Ms: Number(p95.toFixed(2)) };
}

async function runProfile() {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  await connectDb(config.MONGO_URI);

  try {
    const orgSlug = process.env.SEED_ORG_SLUG || 'synthetic-load-org';
    const org = await Organization.findOne({ slug: orgSlug }).lean();
    if (!org) throw new Error(`Seed org not found: ${orgSlug}`);
    const orgId = org._id.toString();
    const orgObjId = toObjectId(orgId);

    const [balExplain, lowStockExplain] = await Promise.all([
      InventoryBalance.find({ orgId: orgObjId }).sort({ updatedAt: -1 }).explain('executionStats'),
      InventoryBalance.aggregate([
        { $match: { orgId: orgObjId } },
        {
          $lookup: {
            from: 'products',
            localField: 'productId',
            foreignField: '_id',
            as: 'product',
          },
        },
        { $unwind: '$product' },
        { $match: { $expr: { $lte: ['$quantity', '$product.reorderPoint'] } } },
        { $count: 'lowStockCount' },
      ]).explain('executionStats'),
    ]);

    const listBalancesTiming = await timeCalls('inventory.listBalances(p1,20)', 10, () =>
      inventoryService.listBalances({ orgId, page: 1, limit: 20 })
    );
    const dashboardTiming = await timeCalls('dashboard.aggregateSummary', 10, () =>
      dashboardRepository.aggregateSummary(orgId)
    );

    const report = {
      orgId,
      listBalancesTiming,
      dashboardTiming,
      explainListBalancesFindAll: summarizeExplain(balExplain),
      explainDashboardLowStockLookup: summarizeExplain(lowStockExplain),
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await disconnectDb();
  }
}

runProfile().catch((err) => {
  console.error(err);
  process.exit(1);
});
