// Purpose: Supplier document upload: size limit, magic-byte sniffing and safe storage paths against spoofed files.
// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import { AppError } from './envelope.js';

/** @type {Record<string, string>} */
const ALLOWED_MIME_TYPES = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MB

export const supplierUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOCUMENT_BYTES,
    files: 1,
  },
});

/**
 * Sniff actual magic bytes using `file-type` library (independent of user extension/headers).
 * @param {Buffer} buffer
 * @param {string | undefined} [declaredMime]
 * @returns {Promise<{ detectedMime: string, ext: string }>}
 */
async function sniffAndValidateFileType(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty');
  }
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'Document size cannot exceed 2MB');
  }

  const normalizedDeclared = normalizeDeclaredMime(declaredMime);
  const detected = await fileTypeFromBuffer(buffer);
  const detectedMime = detected?.mime;
  const ext = detectedMime ? ALLOWED_MIME_TYPES[detectedMime] : undefined;
  if (!detectedMime || !ext) {
    throw new AppError(
      400,
      'INVALID_FILE_SIGNATURE',
      'File signature could not be verified as PDF, PNG, or JPEG'
    );
  }
  if (normalizedDeclared && detectedMime !== normalizedDeclared) {
    throw new AppError(
      400,
      'INVALID_FILE_SIGNATURE',
      'Sniffed binary type does not match declared Content-Type'
    );
  }

  return {
    detectedMime,
    ext,
  };
}

/**
 * @param {string | undefined} declaredMime
 * @returns {string}
 */
function normalizeDeclaredMime(declaredMime) {
  const normalized =
    String(declaredMime || '')
      .split(';')[0]
      ?.trim()
      .toLowerCase() ?? '';
  if (normalized && !ALLOWED_MIME_TYPES[normalized]) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Only application/pdf, image/png, and image/jpeg documents are allowed'
    );
  }
  return normalized;
}

/**
 * @param {string | undefined} rawName
 * @returns {string}
 */
function sanitizeFilename(rawName) {
  const base = path.basename(String(rawName || 'document'));
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return clean || 'document';
}

/**
 * @param {{ buffer: Buffer, mimeType?: string | undefined, originalName?: string | undefined }} input
 */
export async function validateAndPrepareUpload({ buffer, mimeType, originalName }) {
  const { detectedMime, ext } = await sniffAndValidateFileType(buffer, mimeType);
  return {
    normalizedMime: detectedMime,
    ext,
    safeName: sanitizeFilename(originalName),
    sizeBytes: buffer.length,
  };
}

/**
 * @param {{ uploadDir?: string | undefined, orgId: string, buffer: Buffer, ext: string }} input
 */
export async function saveUploadedFile({ uploadDir, orgId, buffer, ext }) {
  const rootDir = path.resolve(uploadDir || './uploads');
  const orgDir = path.resolve(rootDir, String(orgId));
  if (!orgDir.startsWith(rootDir + path.sep) && orgDir !== rootDir) {
    throw new AppError(400, 'INVALID_PATH', 'Invalid storage directory');
  }

  await fs.mkdir(orgDir, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const fullPath = path.resolve(orgDir, fileName);
  await fs.writeFile(fullPath, buffer);

  return {
    storageKey: `${String(orgId)}/${fileName}`,
    fullPath,
  };
}

/**
 * Read a stored file of this org. Files live under <uploadDir>/<orgId>/; a key resolving outside
 * the caller's own folder is refused as not found, so another org's file cannot be read even if
 * a record came to hold its key (audit A4).
 * @param {{ uploadDir?: string | undefined, storageKey: string, orgId: unknown }} input
 */
export async function readUploadedFile({ uploadDir, storageKey, orgId }) {
  const rootDir = path.resolve(uploadDir || './uploads');
  const fullPath = path.resolve(rootDir, storageKey);
  if (!fullPath.startsWith(rootDir + path.sep)) {
    throw new AppError(400, 'INVALID_PATH', 'Invalid file path');
  }
  const orgDir = path.resolve(rootDir, String(orgId));
  if (!fullPath.startsWith(orgDir + path.sep)) {
    throw new AppError(404, 'NOT_FOUND', 'Supplier document not found');
  }
  try {
    return await fs.readFile(fullPath);
  } catch (err) {
    // G3: the record outlived its file (a lost volume, an ephemeral disk): say so, not 500.
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') {
      throw new AppError(
        404,
        'DOCUMENT_FILE_MISSING',
        'The stored file for this document is missing; upload it again'
      );
    }
    throw err;
  }
}

/**
 * Delete a stored file of this org (F24): the same path checks as reading, and a file already
 * gone is not an error.
 * @param {{ uploadDir?: string | undefined, storageKey: string, orgId: unknown }} input
 */
export async function deleteUploadedFile({ uploadDir, storageKey, orgId }) {
  const rootDir = path.resolve(uploadDir || './uploads');
  const fullPath = path.resolve(rootDir, storageKey);
  const orgDir = path.resolve(rootDir, String(orgId));
  if (!fullPath.startsWith(orgDir + path.sep)) return false;
  try {
    await fs.unlink(fullPath);
    return true;
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return false;
    throw err;
  }
}
