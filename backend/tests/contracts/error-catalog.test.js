// Purpose: Prove every emitted error code is catalogued and every catalogued code is emitted or documented as unreachable.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CODE_CATALOG, errorCode, isKnownErrorCode } from '@supplychainx/shared/errorCodes';
import { duplicateSets } from '../../../scripts/find-duplicate-enums.js';
import { AppError, DomainError } from '../../src/utils/errors.js';

const REPO = path.resolve(process.cwd(), '..');
const SOURCE_ROOTS = ['shared', 'backend/src', 'frontend/src', 'ml-service/app'];
const SOURCE_EXT = /\.(js|jsx|py)$/;

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full);
    return SOURCE_EXT.test(entry.name) ? [full] : [];
  });
}

// The catalog itself is excluded: its `code: '...'` entries would otherwise count as emissions.
const CATALOG_FILE = path.join(REPO, 'shared', 'errorCodes.js');

const sources = SOURCE_ROOTS.flatMap((root) => walk(path.join(REPO, root)))
  .filter((file) => file !== CATALOG_FILE)
  .map((file) => ({
    file: path.relative(REPO, file),
    text: fs.readFileSync(file, 'utf8'),
  }));

// Every syntactic position where a code is emitted: constructors, envelope literals, ML class attributes.
const EMIT_PATTERNS = [
  /new (?:AppError|DomainError)\(\s*(?:\d+\s*,\s*)?'([A-Z][A-Z0-9_]+)'/g,
  /super\(\s*\d+\s*,\s*'([A-Z][A-Z0-9_]+)'/g,
  /UnauthorizedError\([^)]*,\s*'([A-Z][A-Z0-9_]+)'\)/g,
  /\bcode:\s*(?:[\w.]+\s*\?\s*)?'([A-Z][A-Z0-9_]+)'/g,
  /\bcode:\s*[\w.]+\s*\?\s*'[A-Z0-9_]+'\s*:\s*'([A-Z][A-Z0-9_]+)'/g,
  /\bcode\s*=\s*'([A-Z][A-Z0-9_]+)'\s*\)/g,
  /\berrorCode\(\s*'([A-Z][A-Z0-9_]+)'\s*\)/g,
  /\bcode(?::\s*str)?\s*=\s*"([A-Z][A-Z0-9_]+)"/g,
];

/** @returns {Map<string, string[]>} code -> files emitting it */
function emittedCodes() {
  /** @type {Map<string, string[]>} */
  const found = new Map();
  for (const { file, text } of sources) {
    for (const pattern of EMIT_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const code = match[1] ?? '';
        found.set(code, [...(found.get(code) ?? []), file]);
      }
    }
  }
  return found;
}

describe('shared error-code catalog', () => {
  it('has unique codes with a status and family', () => {
    const codes = ERROR_CODE_CATALOG.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const entry of ERROR_CODE_CATALOG) {
      expect(entry.code).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(['4xx', '5xx', 'client']).toContain(entry.family);
      expect(entry.message.length).toBeGreaterThan(0);
    }
  });

  it('every code emitted by backend, frontend, or ml-service exists in the catalog', () => {
    const unknown = [...emittedCodes().entries()]
      .filter(([code]) => !isKnownErrorCode(code))
      .map(([code, files]) => `${code} (${files.join(', ')})`);
    expect(unknown).toEqual([]);
  });

  it('every catalogued code is emitted somewhere or documented as unreachable', () => {
    const emitted = emittedCodes();
    const orphans = ERROR_CODE_CATALOG.filter(
      (entry) => !emitted.has(entry.code) && !(entry.reachable === false && entry.note)
    ).map((entry) => entry.code);
    expect(orphans).toEqual([]);
  });

  it('exists only in shared/: no service carries its own copy of the catalog', () => {
    const definesCatalog = /ERROR_CODE_CATALOG\s*=|code: 'VALIDATION_ERROR',\s*status: 400/;
    const copies = sources.filter(({ text }) => definesCatalog.test(text)).map(({ file }) => file);
    expect(copies).toEqual([]);

    /** @param {string} dir @returns {string[]} */
    const allFiles = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (!entry.isDirectory()) return [full];
        return entry.name === 'node_modules' ? [] : allFiles(full);
      });
    const strayCatalogFiles = ['backend/src', 'frontend/src', 'ml-service/app']
      .flatMap((root) => allFiles(path.join(REPO, root)))
      .filter((file) => /error_?codes\.(js|json)$/i.test(file))
      .map((file) => path.relative(REPO, file));
    expect(strayCatalogFiles).toEqual([]);
  });

  it('every closed value set (roles, statuses, carriers) is defined once, in shared/domain.js', () => {
    expect(duplicateSets()).toEqual([]);
  });

  it('errorCode returns known codes and rejects unknown ones', () => {
    expect(errorCode('NOT_FOUND')).toBe('NOT_FOUND');
    expect(() => errorCode('NOT_A_REAL_CODE')).toThrow('Unknown error code: NOT_A_REAL_CODE');
  });

  it('AppError and DomainError refuse uncatalogued codes', () => {
    expect(() => new AppError(400, 'MADE_UP_CODE', 'x')).toThrow(
      'Unknown error code: MADE_UP_CODE'
    );
    expect(() => new DomainError('MADE_UP_CODE', 'x')).toThrow('Unknown error code: MADE_UP_CODE');
    const ok = new AppError(404, 'NOT_FOUND', 'missing');
    expect(ok.code).toBe('NOT_FOUND');
    expect(ok.statusCode).toBe(404);
  });
});
