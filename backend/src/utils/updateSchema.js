// Purpose: Build a PATCH schema from a create schema (audit-1 F1): every field optional and without its create-time default, so a partial update changes only the fields it sends. In Zod 4, `.partial()` keeps defaults and would silently reset the omitted fields.
// @ts-check
import { z } from 'zod';

/**
 * The field's schema without a top-level default (other wrappers, such as nullable, are kept).
 * @param {z.ZodType} field
 * @returns {z.ZodType}
 */
function withoutDefault(field) {
  return field instanceof z.ZodDefault
    ? withoutDefault(/** @type {z.ZodType} */ (field.unwrap()))
    : field;
}

/**
 * @template {z.ZodRawShape} S
 * @param {z.ZodObject<S>} createSchema
 */
export function updateSchemaFrom(createSchema) {
  /** @type {Record<string, z.ZodType>} */
  const shape = {};
  for (const [key, field] of Object.entries(createSchema.shape)) {
    shape[key] = withoutDefault(/** @type {z.ZodType} */ (field)).optional();
  }
  // Typed as each field made optional: the defaults are gone at runtime, and an absent field's
  // value is undefined, which is what the optional types say.
  return /** @type {z.ZodObject<{ [K in keyof S]: z.ZodOptional<S[K]> }>} */ (
    /** @type {unknown} */ (z.object(shape))
  );
}
