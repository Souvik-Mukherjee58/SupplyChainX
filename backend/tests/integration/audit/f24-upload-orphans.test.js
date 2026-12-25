// Purpose: J5 / audit-1 F24. A supplier document's file exists only while a record points at it: a failed upload transaction (or a supplier deleted meanwhile) removes the file it wrote, and deleting a supplier removes its documents' files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { supplierRepository } from '../../../src/modules/suppliers/repository.js';
import { supplierService } from '../../../src/modules/suppliers/service.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

afterEach(() => vi.restoreAllMocks());

/** Files stored for this org under the upload dir. */
const storedFiles = (/** @type {string} */ dir, /** @type {string} */ orgId) => {
  const orgDir = path.join(dir, orgId);
  return fs.existsSync(orgDir) ? fs.readdirSync(orgDir) : [];
};

async function setup() {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scx-f24-'));
  const orgId = new mongoose.Types.ObjectId().toString();
  const supplier = await Supplier.create({
    orgId,
    code: `SUP-F24-${Date.now()}`,
    name: 'F24 Supplies',
    category: 'test',
    contact: { name: 'Ana', email: 'ana@f24.test' },
    leadTimeDays: 5,
  });
  const upload = {
    orgId,
    id: String(supplier._id),
    actorUserId: new mongoose.Types.ObjectId(),
    actorRole: /** @type {const} */ ('owner'),
    buffer: PDF,
    mimeType: 'application/pdf',
    originalName: 'cert.pdf',
    docType: 'certification',
    uploadDir,
    requestId: null,
  };
  return { uploadDir, orgId, supplier, upload };
}

describe('supplier document files follow their records (F24)', () => {
  it('a failed upload transaction leaves no file behind', async () => {
    const { uploadDir, orgId, upload } = await setup();
    vi.spyOn(supplierRepository, 'pushDocument').mockResolvedValueOnce(null);
    await expect(supplierService.uploadDocument(upload)).rejects.toMatchObject({ statusCode: 404 });
    expect(storedFiles(uploadDir, orgId)).toEqual([]);
  });

  it('deleting a supplier removes its document files', async () => {
    const { uploadDir, orgId, supplier, upload } = await setup();
    await supplierService.uploadDocument(upload);
    expect(storedFiles(uploadDir, orgId)).toHaveLength(1);
    await supplierService.remove({
      orgId,
      id: String(supplier._id),
      actorUserId: upload.actorUserId,
      actorRole: 'owner',
      uploadDir,
    });
    expect(storedFiles(uploadDir, orgId)).toEqual([]);
  });
});
