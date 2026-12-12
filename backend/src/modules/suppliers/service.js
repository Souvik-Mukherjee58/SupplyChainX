// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import {
  readUploadedFile,
  saveUploadedFile,
  validateAndPrepareUpload,
} from '../../utils/fileUpload.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from './repository.js';

export const supplierService = {
  async list({ orgId, page, limit, search, category }) {
    const { items, total } = await supplierRepository.findPaginated({
      orgId,
      page,
      limit,
      search,
      category,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async getById({ orgId, id }) {
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }
    return supplier;
  },

  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const created = await supplierRepository.create({ ...data, orgId }, session);
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.create',
          resource: 'suppliers',
          resourceId: created._id,
          details: { code: created.code, name: created.name },
          requestId,
        },
        session
      );
      return created;
    });
  },

  async update({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const updated = await supplierRepository.updateByIdAndOrg(id, orgId, data, session);
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.update',
          resource: 'suppliers',
          resourceId: updated._id,
          details: data,
          requestId,
        },
        session
      );
      return updated;
    });
  },

  async remove({ orgId, actorUserId, actorRole, id, requestId }) {
    return withTransaction(async (session) => {
      const deleted = await supplierRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.delete',
          resource: 'suppliers',
          resourceId: deleted._id,
          details: { code: deleted.code },
          requestId,
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },

  async uploadDocument({
    orgId,
    id,
    actorUserId,
    actorRole,
    buffer,
    mimeType,
    originalName,
    docType = 'compliance',
    uploadDir,
    requestId,
  }) {
    const prepared = await validateAndPrepareUpload({ buffer, mimeType, originalName });
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }

    const stored = await saveUploadedFile({
      uploadDir,
      orgId,
      buffer,
      ext: prepared.ext,
    });

    return withTransaction(async (session) => {
      const updated = await supplierRepository.pushDocument(
        {
          id,
          orgId,
          document: {
            name: prepared.safeName,
            docType: String(docType || 'compliance').slice(0, 60),
            mimeType: prepared.normalizedMime,
            sizeBytes: prepared.sizeBytes,
            storageKey: stored.storageKey,
            uploadedAt: new Date(),
          },
        },
        session
      );

      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }

      const addedDoc = updated.documents[updated.documents.length - 1];
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.document_upload',
          resource: 'suppliers',
          resourceId: updated._id,
          details: {
            documentId: addedDoc?._id?.toString(),
            name: prepared.safeName,
            mimeType: prepared.normalizedMime,
            sizeBytes: prepared.sizeBytes,
          },
          requestId,
        },
        session
      );

      return { supplier: updated, document: addedDoc };
    });
  },

  async downloadDocument({ orgId, id, docId, uploadDir }) {
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }

    const doc = (supplier.documents || []).find((d) => String(d._id) === String(docId));
    if (!doc || !doc.storageKey) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier document not found');
    }

    const data = await readUploadedFile({ uploadDir, storageKey: doc.storageKey });
    return { doc, data };
  },
};
