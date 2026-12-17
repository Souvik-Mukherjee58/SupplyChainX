// Purpose: Derive docs/openapi.json from the live Express route table and its Zod schemas so the spec cannot drift from validation.
// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { ERROR_CODE_CATALOG } from '@supplychainx/shared/errorCodes';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OPENAPI_PATH = path.resolve(HERE, '..', '..', 'docs', 'openapi.json');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

/**
 * @typedef {{ schemas?: { params?: z.ZodType, query?: z.ZodType, body?: z.ZodType }, permission?: string, requiresAuth?: boolean }} RouteDoc
 * @typedef {{ handle?: { routeDoc?: RouteDoc, stack?: ExpressLayer[] }, route?: { path: string, methods: Record<string, boolean>, stack: ExpressLayer[] }, regexp?: RegExp, name?: string }} ExpressLayer
 * @typedef {{ method: string, path: string, docs: RouteDoc[] }} CollectedRoute
 */

/**
 * Express 4 stores a router's mount path only as a RegExp; recover the literal prefix.
 * @param {RegExp | undefined} regexp
 */
function mountPrefix(regexp) {
  if (!regexp || regexp.source === '^\\/?$' || regexp.source === '^\\/?(?=\\/|$)') return '';
  return regexp.source
    .replace('^', '')
    .replace('\\/?(?=\\/|$)', '')
    .replaceAll('\\/', '/')
    .replaceAll('\\-', '-');
}

/**
 * @param {ExpressLayer[]} stack
 * @param {string} prefix
 * @param {RouteDoc[]} inherited docs from router-level middleware (e.g. router.use(authenticate))
 * @returns {CollectedRoute[]}
 */
function collectRoutes(stack, prefix, inherited) {
  /** @type {CollectedRoute[]} */
  const routes = [];
  /** @type {RouteDoc[]} */
  const scoped = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const docs = [
        ...scoped,
        ...layer.route.stack.flatMap((l) => (l.handle?.routeDoc ? [l.handle.routeDoc] : [])),
      ];
      for (const method of Object.keys(layer.route.methods).filter((m) => METHODS.includes(m))) {
        routes.push({ method, path: prefix + layer.route.path, docs });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      routes.push(...collectRoutes(layer.handle.stack, prefix + mountPrefix(layer.regexp), scoped));
    } else if (layer.handle?.routeDoc) {
      scoped.push(layer.handle.routeDoc);
    }
  }
  return routes;
}

/** @param {z.ZodType} schema */
function jsonSchema(schema) {
  const out = /** @type {Record<string, unknown>} */ (
    z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })
  );
  delete out['$schema'];
  return out;
}

/**
 * @param {z.ZodType} schema
 * @param {'path' | 'query'} location
 */
function parameters(schema, location) {
  const shape = jsonSchema(schema);
  const props = /** @type {Record<string, unknown>} */ (shape['properties'] ?? {});
  const required = new Set(/** @type {string[]} */ (shape['required'] ?? []));
  return Object.entries(props).map(([name, propSchema]) => ({
    name,
    in: location,
    required: location === 'path' || required.has(name),
    schema: propSchema,
  }));
}

/** @param {CollectedRoute} route */
function operation(route) {
  const schemas = Object.assign({}, ...route.docs.map((d) => d.schemas ?? {}));
  const permissions = route.docs.flatMap((d) => (d.permission ? [d.permission] : []));
  const secured = route.docs.some((d) => d.requiresAuth);
  return {
    operationId: `${route.method}${route.path.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))}`,
    ...(secured ? { security: [{ bearerAuth: [] }] } : {}),
    ...(permissions.length ? { 'x-permission': permissions.join(',') } : {}),
    parameters: [
      ...(schemas.params ? parameters(schemas.params, 'path') : []),
      ...(schemas.query ? parameters(schemas.query, 'query') : []),
    ],
    ...(schemas.body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: jsonSchema(schemas.body) } },
          },
        }
      : {}),
    responses: {
      default: {
        description: 'Success envelope, or error envelope with a catalogued code',
        content: {
          'application/json': {
            schema: {
              oneOf: [
                { $ref: '#/components/schemas/SuccessEnvelope' },
                { $ref: '#/components/schemas/ErrorEnvelope' },
              ],
            },
          },
        },
      },
    },
  };
}

const COMPONENTS = {
  securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  schemas: {
    SuccessEnvelope: {
      type: 'object',
      required: ['success', 'data'],
      properties: { success: { const: true }, data: {}, meta: { type: 'object' } },
    },
    ErrorEnvelope: {
      type: 'object',
      required: ['success', 'error'],
      properties: {
        success: { const: false },
        error: {
          type: 'object',
          required: ['code', 'message'],
          properties: {
            code: {
              type: 'string',
              enum: ERROR_CODE_CATALOG.filter((e) => e.family !== 'client').map((e) => e.code),
            },
            message: { type: 'string' },
            details: {},
          },
        },
        meta: { type: 'object' },
      },
    },
  },
};

/** Build the OpenAPI document deterministically (sorted paths and methods). */
export function buildOpenApiDocument() {
  const config = loadConfig({
    MONGO_URI: 'mongodb://openapi.invalid/none',
    JWT_ACCESS_SECRET: 'openapi-generation-only-secret-000000',
    JWT_REFRESH_SECRET: 'openapi-generation-only-secret-111111',
    ML_INTERNAL_TOKEN: 'openapi-generation-only',
    LOG_LEVEL: 'silent',
  });
  const app = createApp({ config, checkReady: async () => ({}) });
  const router = /** @type {{ _router: { stack: ExpressLayer[] } }} */ (
    /** @type {unknown} */ (app)
  )._router;
  const routes = collectRoutes(router.stack, '', []).sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)
  );
  /** @type {Record<string, Record<string, unknown>>} */
  const paths = {};
  for (const route of routes) {
    const trimmed = route.path.length > 1 ? route.path.replace(/\/$/, '') : route.path;
    const openApiPath = trimmed.replace(/:(\w+)/g, '{$1}');
    paths[openApiPath] = { ...paths[openApiPath], [route.method]: operation(route) };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'SupplyChainX API',
      version: '1.0.0',
      description:
        'Generated by `npm run openapi` from Express routes and Zod schemas. Do not edit.',
    },
    paths,
    components: COMPONENTS,
  };
}

/** @returns {string} */
export function renderOpenApi() {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(OPENAPI_PATH, renderOpenApi());
  process.stdout.write(`openapi: wrote ${path.relative(process.cwd(), OPENAPI_PATH)}\n`);
  process.exit(0);
}
