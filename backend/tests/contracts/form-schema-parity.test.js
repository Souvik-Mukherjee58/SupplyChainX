// Purpose: Keep frontend form validation aligned with the API's Zod schemas; every intentional divergence is listed.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as forms from '../../../frontend/src/schemas/index.js';
import * as authApi from '../../src/modules/auth/schema.js';
import * as inventoryApi from '../../src/modules/inventory/schema.js';
import * as procurementApi from '../../src/modules/procurement/schema.js';
import * as productsApi from '../../src/modules/products/schema.js';
import * as rbacApi from '../../src/modules/rbac/schema.js';
import * as suppliersApi from '../../src/modules/suppliers/schema.js';
import * as warehousesApi from '../../src/modules/warehouses/schema.js';

/**
 * Form schema -> API schema, plus where each form field lands in the API payload
 * (forms are flat; some payloads nest or rename fields).
 * @type {Array<{ name: string, form: z.ZodType, api: z.ZodType, map?: Record<string, string> }>}
 */
const PAIRS = [
  { name: 'register', form: forms.registerSchema, api: authApi.registerSchema },
  { name: 'login', form: forms.loginSchema, api: authApi.loginSchema },
  { name: 'acceptInvite', form: forms.acceptInviteSchema, api: authApi.acceptInviteSchema },
  {
    name: 'forgotPassword',
    form: forms.forgotPasswordSchema,
    api: authApi.requestPasswordResetSchema,
  },
  {
    name: 'resetPassword',
    form: forms.resetPasswordSchema,
    api: authApi.confirmPasswordResetSchema,
  },
  {
    name: 'warehouse',
    form: forms.warehouseSchema,
    api: warehousesApi.createWarehouseSchema,
    map: {
      city: 'location.city',
      state: 'location.state',
      country: 'location.country',
      address: 'location.address',
    },
  },
  {
    name: 'supplier',
    form: forms.supplierSchema,
    api: suppliersApi.createSupplierSchema,
    map: {
      contactName: 'contact.name',
      contactEmail: 'contact.email',
      contactPhone: 'contact.phone',
    },
  },
  { name: 'product', form: forms.productSchema, api: productsApi.createProductSchema },
  { name: 'movement', form: forms.movementSchema, api: inventoryApi.createMovementSchema },
  {
    name: 'requisition',
    form: forms.requisitionSchema,
    api: procurementApi.createRequisitionSchema,
    map: {
      productId: 'items[].productId',
      quantity: 'items[].quantity',
      unitCostPaise: 'items[].unitCostPaise',
    },
  },
  { name: 'inviteUser', form: forms.inviteUserSchema, api: rbacApi.inviteUserSchema },
];

const FACETS = [
  'type',
  'enum',
  'format',
  'pattern',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'minLength',
  'maxLength',
];

/** @param {any} node @returns {Record<string, unknown>} */
function facets(node) {
  const enumValues = node.enum ?? (node.const !== undefined ? [node.const] : undefined);
  const view = { ...node, enum: enumValues };
  return Object.fromEntries(
    FACETS.filter(
      (k) => view[k] !== undefined && Math.abs(view[k]) !== Number.MAX_SAFE_INTEGER
    ).map((k) => [k, k === 'enum' ? [...view[k]].sort() : view[k]])
  );
}

/** A nullable/optional leaf (`anyOf` of scalars) reads as one field whose type lists every branch. */
/** @param {any[]} branches */
function leafUnionFacets(branches) {
  const types = [...new Set(branches.map((b) => b.type ?? 'any'))].sort().join('|');
  const primary = branches.find((b) => b.type !== 'null') ?? branches[0];
  return { ...facets(primary), type: types };
}

/** @param {Record<string, unknown>} a @param {Record<string, unknown>} b */
function mergeEnums(a, b) {
  if (!Array.isArray(a['enum']) || !Array.isArray(b['enum'])) return a;
  return { ...a, enum: [...new Set([...a['enum'], ...b['enum']])].sort() };
}

/**
 * Flatten object/array/union JSON schema into `path -> { facets, required }`.
 * @param {any} node @param {string} prefix @param {boolean} required
 * @param {Record<string, { facets: Record<string, unknown>, required: boolean }>} out
 */
function flatten(node, prefix, required, out) {
  FLATTENERS[nodeKind(node)](node, prefix, required, out);
}

/** @param {any} node @returns {keyof typeof FLATTENERS} */
function nodeKind(node) {
  const branches = node.anyOf ?? node.oneOf;
  if (branches)
    return branches.some((/** @type {any} */ b) => b.type === 'object')
      ? 'objectUnion'
      : 'leafUnion';
  if (node.type === 'object' && node.properties) return 'object';
  if (node.type === 'array' && node.items?.type === 'object') return 'objectArray';
  return 'leaf';
}

/** @type {Record<string, (node: any, prefix: string, required: boolean, out: Record<string, { facets: Record<string, unknown>, required: boolean }>) => void>} */
const FLATTENERS = {
  leafUnion: (node, prefix, required, out) => {
    out[prefix] = { facets: leafUnionFacets(node.anyOf ?? node.oneOf), required };
  },
  objectUnion: (node, prefix, required, out) =>
    flattenObjectUnion(node.anyOf ?? node.oneOf, prefix, required, out),
  object: (node, prefix, required, out) => {
    for (const [key, child] of Object.entries(node.properties)) {
      const path = prefix ? `${prefix}.${key}` : key;
      flatten(child, path, required && (node.required ?? []).includes(key), out);
    }
  },
  objectArray: (node, prefix, required, out) => flatten(node.items, `${prefix}[]`, required, out),
  leaf: (node, prefix, required, out) => {
    out[prefix] = { facets: facets(node), required };
  },
};

/**
 * Discriminated unions: merge per-branch fields; a field is required only if every branch has
 * and requires it, and enum values (from per-branch `const`) are unioned.
 * @param {any[]} branches @param {string} prefix @param {boolean} required
 * @param {Record<string, { facets: Record<string, unknown>, required: boolean }>} out
 */
function flattenObjectUnion(branches, prefix, required, out) {
  for (const branch of branches) {
    /** @type {typeof out} */
    const one = {};
    flatten(branch, prefix, required, one);
    for (const [path, info] of Object.entries(one)) {
      const prev = out[path];
      out[path] = prev
        ? { facets: mergeEnums(prev.facets, info.facets), required: prev.required && info.required }
        : info;
    }
  }
  for (const [path, info] of Object.entries(out)) {
    const key = path.split('.').pop() ?? path;
    if (!branches.every((b) => b.properties?.[key])) out[path] = { ...info, required: false };
  }
}

/** @param {z.ZodType} schema */
function fields(schema) {
  /** @type {Record<string, { facets: Record<string, unknown>, required: boolean }>} */
  const out = {};
  flatten(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), '', true, out);
  return out;
}

/** @returns {string[]} */
function differences() {
  return PAIRS.flatMap(({ name, form, api, map = {} }) => {
    const formFields = fields(form);
    const apiFields = fields(api);
    const mapped = new Set();
    const diffs = Object.entries(formFields).flatMap(([field, f]) => {
      const apiPath = map[field] ?? field;
      mapped.add(apiPath);
      const a = apiFields[apiPath];
      if (!a) return [`${name}.${field}: form-only`];
      const out = [];
      for (const k of new Set([...Object.keys(f.facets), ...Object.keys(a.facets)])) {
        const fv = JSON.stringify(f.facets[k]);
        const av = JSON.stringify(a.facets[k]);
        if (fv !== av) out.push(`${name}.${field}.${k}: form=${fv} api=${av}`);
      }
      if (f.required !== a.required) {
        out.push(`${name}.${field}.required: form=${f.required} api=${a.required}`);
      }
      return out;
    });
    const apiOnly = Object.keys(apiFields)
      .filter((p) => !mapped.has(p))
      .map((p) => `${name}.${p}: api-only${apiFields[p]?.required ? ' (required)' : ''}`);
    return [...diffs, ...apiOnly];
  });
}

/**
 * Every intentional divergence, grouped by reason (docs/adr/021-frontend-form-schema-parity.md).
 * A new divergence, or an entry here that is no longer real, fails the suite.
 */
const ALLOWED_DIFFERENCES = [
  // API-only optional fields the forms never edit (server defaults apply).
  'warehouse.isActive: api-only',
  'supplier.isActive: api-only',
  'product.isActive: api-only',
  // H1: the per-product service-level override is set through the API; null uses the org's.
  'product.serviceLevel: api-only',
  'movement.referenceType: api-only',
  'movement.referenceId: api-only',
  // Supplier documents are uploaded through POST /suppliers/:id/documents, not the create form.
  'supplier.docName: form-only',
  'supplier.docType: form-only',
  'supplier.documents[].name: api-only',
  'supplier.documents[].docType: api-only',
  'supplier.documents[].mimeType: api-only',
  'supplier.documents[].sizeBytes: api-only',
  // Form is stricter: it asks for values the API would default.
  'supplier.leadTimeDays.required: form=true api=false',
  // Ids come from <select> options populated by the API; the form checks presence, the API the ObjectId shape.
  'product.preferredSupplierId.type: form="string" api="null|string"',
  'product.preferredSupplierId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'movement.productId.minLength: form=1 api=undefined',
  'movement.productId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'movement.warehouseId.minLength: form=1 api=undefined',
  'movement.warehouseId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'movement.destinationWarehouseId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'requisition.warehouseId.minLength: form=1 api=undefined',
  'requisition.warehouseId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'requisition.supplierId.type: form="string" api="null|string"',
  'requisition.supplierId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  'requisition.productId.minLength: form=1 api=undefined',
  'requisition.productId.pattern: form=undefined api="^[a-fA-F0-9]{24}$"',
  // Equivalent for integers: min(1) on the form, positive() (> 0) on the API.
  'requisition.quantity.minimum: form=1 api=undefined',
  'requisition.quantity.exclusiveMinimum: form=undefined api=0',
  // Form is looser; the API rejects with VALIDATION_ERROR shown inline. Tracked as UI follow-ups in ADR-021.
  'login.password.maxLength: form=undefined api=128',
  'movement.quantity.exclusiveMinimum: form=undefined api=0',
];

describe('frontend form schemas <-> API request schemas', () => {
  const found = differences();

  it('has no divergence beyond the documented list', () => {
    expect(found.filter((d) => !ALLOWED_DIFFERENCES.includes(d))).toEqual([]);
  });

  it('has no stale entries in the documented list', () => {
    expect(ALLOWED_DIFFERENCES.filter((d) => !found.includes(d))).toEqual([]);
  });

  it('agrees on every shared constraint for the auth forms', () => {
    expect(found.filter((d) => /^(register|acceptInvite)\./.test(d))).toEqual([]);
  });
});
