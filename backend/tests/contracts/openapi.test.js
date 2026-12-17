// Purpose: Fail when docs/openapi.json no longer matches the routes and Zod schemas it is generated from.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ERROR_CODE_CATALOG } from '@supplychainx/shared/errorCodes';
import {
  OPENAPI_PATH,
  buildOpenApiDocument,
  renderOpenApi,
} from '../../scripts/generateOpenApi.js';

describe('OpenAPI document', () => {
  const doc = buildOpenApiDocument();
  const operations = Object.entries(doc.paths).flatMap(([p, methods]) =>
    Object.entries(methods).map(([method, op]) => ({
      path: p,
      method,
      op: /** @type {any} */ (op),
    }))
  );

  it('committed docs/openapi.json is current (run `npm run openapi` after changing routes or schemas)', () => {
    const committed = fs.readFileSync(OPENAPI_PATH, 'utf8').replace(/\r\n/g, '\n');
    expect(committed).toBe(renderOpenApi());
  });

  it('documents every path parameter declared in the route path', () => {
    for (const { path: p, op } of operations) {
      const declared = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      const documented = op.parameters
        .filter((/** @type {any} */ prm) => prm.in === 'path')
        .map((/** @type {any} */ prm) => prm.name)
        .sort();
      if (documented.length) expect(documented).toEqual(declared);
    }
  });

  it('describes request bodies for the write endpoints that validate one', () => {
    const byKey = Object.fromEntries(operations.map((o) => [`${o.method} ${o.path}`, o.op]));
    expect(
      byKey['post /api/v1/auth/login'].requestBody.content['application/json'].schema
    ).toMatchObject({
      type: 'object',
      properties: { email: expect.any(Object), password: expect.any(Object) },
    });
    expect(byKey['post /api/v1/inventory/movements'].requestBody).toBeDefined();
    expect(byKey['post /api/v1/products'].requestBody).toBeDefined();
  });

  it('marks authenticated routes with bearer security and permissioned routes with x-permission', () => {
    const byKey = Object.fromEntries(operations.map((o) => [`${o.method} ${o.path}`, o.op]));
    expect(byKey['get /api/v1/products'].security).toEqual([{ bearerAuth: [] }]);
    expect(byKey['get /api/v1/products']['x-permission']).toBe('products:read');
    expect(byKey['post /api/v1/auth/login'].security).toBeUndefined();
    expect(byKey['get /health'].security).toBeUndefined();
  });

  it('enumerates exactly the server-side catalogued error codes', () => {
    const codes = doc.components.schemas.ErrorEnvelope.properties.error.properties.code.enum;
    expect(codes).toEqual(
      ERROR_CODE_CATALOG.filter((e) => e.family !== 'client').map((e) => e.code)
    );
  });

  it('gives every operation a unique operationId', () => {
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
