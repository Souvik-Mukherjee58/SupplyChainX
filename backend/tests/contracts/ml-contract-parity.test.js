// Purpose: Prove the backend's Zod ML contracts match the ML service's Pydantic models field by field.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  mlAnomalyRequestSchema,
  mlAnomalyResponseSchema,
  mlDelayRequestSchema,
  mlDelayResponseSchema,
  mlForecastRequestSchema,
  mlForecastResponseSchema,
} from '../../src/integrations/mlContracts.js';

const PYDANTIC = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), '..', 'shared', 'ml-pydantic-contracts.json'), 'utf8')
);

const ZOD = {
  forecast: { request: mlForecastRequestSchema, response: mlForecastResponseSchema },
  delivery_delay: { request: mlDelayRequestSchema, response: mlDelayResponseSchema },
  inventory_anomaly: { request: mlAnomalyRequestSchema, response: mlAnomalyResponseSchema },
};

/**
 * Differences that are deliberate. Each must still be observed, so a stale entry fails too.
 * The backend narrows two free-text ML fields to the only values ml-service/app/inference.py emits
 * (docs/adr/020-ml-contract-parity.md).
 */
const ALLOWED_DIFFERENCES = [
  'delivery_delay.response.riskLevel.enum: backend=["high","low","medium"] ml=undefined',
  'inventory_anomaly.response.severity.enum: backend=["critical","normal","warning"] ml=undefined',
];

const SAFE_INT = Number.MAX_SAFE_INTEGER;

/** @param {any} schema @param {any} root */
function deref(schema, root) {
  if (schema && schema.$ref) {
    const name = schema.$ref.split('/').pop();
    return root.$defs?.[name] ?? root.definitions?.[name];
  }
  return schema;
}

/** Type, enum, format and explicitly declared bounds of one node. @param {any} node */
function scalarFacets(node) {
  const out = /** @type {Record<string, unknown>} */ ({ type: node.type ?? 'any' });
  if (node.enum) out.enum = [...node.enum].sort();
  if (node.format) out.format = node.format;
  for (const key of ['minimum', 'maximum', 'minLength', 'maxLength']) {
    const v = node[key];
    // z.number().int() emits ±MAX_SAFE_INTEGER implicitly; that is not a declared bound.
    if (v !== undefined && Math.abs(v) !== SAFE_INT) out[key] = v;
  }
  return out;
}

/**
 * Reduce a JSON schema node to what the contract promises, recursing into arrays and objects.
 * @param {any} raw @param {any} root
 * @returns {any}
 */
function normalize(raw, root) {
  const node = deref(raw, root);
  const out = scalarFacets(node);
  if (node.type === 'array') out.items = normalize(node.items, root);
  if (node.type !== 'object') return out;
  if (node.properties) {
    out.required = [...(node.required ?? [])].sort();
    out.properties = Object.fromEntries(
      Object.entries(node.properties)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, normalize(v, root)])
    );
  }
  if (node.additionalProperties)
    out.additionalProperties = normalize(node.additionalProperties, root);
  return out;
}

/**
 * @param {any} a backend @param {any} b ml @param {string} at
 * @returns {string[]}
 */
function diff(a, b, at) {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].flatMap((key) => {
    const left = a?.[key];
    const right = b?.[key];
    if (key === 'properties') {
      const names = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
      return [...names].flatMap((name) =>
        left?.[name] && right?.[name]
          ? diff(left[name], right[name], `${at}.${name}`)
          : [`${at}.${name}: present in ${left?.[name] ? 'backend only' : 'ml only'}`]
      );
    }
    if (key === 'items' || key === 'additionalProperties') return diff(left, right, `${at}[]`);
    return JSON.stringify(left) === JSON.stringify(right)
      ? []
      : [`${at}.${key}: backend=${JSON.stringify(left)} ml=${JSON.stringify(right)}`];
  });
}

/** @param {'request' | 'response'} part @param {z.ZodType} schema */
function zodJson(part, schema) {
  return z.toJSONSchema(schema, { io: part === 'request' ? 'input' : 'output' });
}

describe('backend Zod <-> ml-service Pydantic contract parity', () => {
  const differences = Object.entries(ZOD).flatMap(([name, parts]) =>
    /** @type {const} */ (['request', 'response']).flatMap((part) => {
      const zodSchema = zodJson(part, parts[part]);
      const pySchema = PYDANTIC[name][part];
      return diff(
        normalize(zodSchema, zodSchema),
        normalize(pySchema, pySchema),
        `${name}.${part}`
      );
    })
  );

  it('covers every exported /v1 contract', () => {
    expect(Object.keys(ZOD).sort()).toEqual(Object.keys(PYDANTIC).sort());
    for (const contract of Object.values(PYDANTIC)) expect(contract.endpoint).toMatch(/^\/v1\//);
  });

  it('matches field names, types, required fields, enums and bounds (except listed differences)', () => {
    expect(differences.filter((d) => !ALLOWED_DIFFERENCES.includes(d))).toEqual([]);
  });

  it('every allowed difference is still real (no stale exceptions)', () => {
    expect(ALLOWED_DIFFERENCES.filter((d) => !differences.includes(d))).toEqual([]);
  });

  it('accepts a payload shaped like a real ML forecast response', () => {
    const sample = {
      sku: 'SKU-1',
      horizonDays: 14,
      granularity: 'weekly',
      modelName: 'demand_forecast',
      modelVersion: 'v1',
      algorithm: 'xgboost',
      isBaseline: false,
      metrics: { mae: 1.2 },
      totalPredictedQty: 42,
      status: 'ok',
      historyWeeks: 12,
      method: 'model',
      stratum: 'fast',
      leadTimeDemand: {
        serviceLevel: 0.95,
        protectionDays: 21,
        mean: 63,
        quantile: 88.5,
        method: 'normal',
      },
      forecast: [{ date: '2026-01-05', predictedQty: 21, lowerBound: 15, upperBound: 27 }],
      featureContributions: [{ feature: 'lag_1w', value: 3, contribution: 0.4 }],
    };
    expect(mlForecastResponseSchema.parse(sample)).toEqual(sample);
  });
});
