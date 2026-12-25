// Purpose: J6 / audit-2 G3. A supplier document whose stored file is gone (a redeploy on ephemeral disk, a lost volume) answers 404 with a clear code, not a 500; the record stays and the user can upload it again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { supplierService } from '../../../src/modules/suppliers/service.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

describe('a supplier document whose file is missing (G3)', () => {
  it('answers 404 DOCUMENT_FILE_MISSING', async () => {
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scx-g3-'));
    const orgId = new mongoose.Types.ObjectId().toString();
    const supplier = await Supplier.create({
      orgId,
      code: `SUP-G3-${Date.now()}`,
      name: 'G3 Supplies',
      category: 'test',
      contact: { name: 'Ana', email: 'ana@g3.test' },
      leadTimeDays: 5,
    });
    const doc = /** @type {any} */ (
      await supplierService.uploadDocument({
        orgId,
        id: String(supplier._id),
        actorUserId: new mongoose.Types.ObjectId(),
        actorRole: 'owner',
        buffer: PDF,
        mimeType: 'application/pdf',
        originalName: 'cert.pdf',
        docType: 'certification',
        uploadDir,
        requestId: null,
      })
    );
    const stored = (await Supplier.findById(supplier._id).lean())?.documents?.[0];
    fs.rmSync(path.join(uploadDir, String(stored?.storageKey)));

    const outcome = await supplierService
      .downloadDocument({ orgId, id: String(supplier._id), docId: String(stored?._id), uploadDir })
      .catch((/** @type {any} */ err) => err);
    expect(doc).toBeTruthy();
    expect(outcome).toMatchObject({ statusCode: 404, code: 'DOCUMENT_FILE_MISSING' });
  });
});
