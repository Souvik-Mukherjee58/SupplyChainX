// Purpose: Business rules for suppliers; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { referenceRepository } from '../procurement/references.repository.js';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import {
  deleteUploadedFile,
  readUploadedFile,
  saveUploadedFile,
  validateAndPrepareUpload,
} from '../../utils/fileUpload.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from './repository.js';
import { persistSupplierDocumentInTx } from './documentHelpers.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateSupplierInput} CreateSupplierInput */
/** @typedef {import('../../types/requests.js').UpdateSupplierInput} UpdateSupplierInput */
/** @typedef {import('../../types/requests.js').ListSuppliersQuery} ListSuppliersQuery */

export const supplierService = {
  /** @param {ListSuppliersQuery & { orgId: IdLike }} params */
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

  /** @param {{ orgId: IdLike, id: string }} params */
  async getById({ orgId, id }) {
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }
    return supplier;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateSupplierInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const created = await supplierRepository.create({ ...data, orgId }, session);
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'supplier.create',
          resource: 'suppliers',
          resourceId: created._id,
          details: { code: created.code, name: created.name },
        },
        session
      );
      return created;
    });
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: string,
   *   data: UpdateSupplierInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async update({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const updated = await supplierRepository.updateByIdAndOrg(id, orgId, data, session);
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'supplier.update',
          resource: 'suppliers',
          resourceId: updated._id,
          details: data,
        },
        session
      );
      return updated;
    });
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: string,
   *   requestId?: string | null | undefined,
   *   uploadDir?: string | undefined
   * }} params
   */
  async remove({ orgId, actorUserId, actorRole, id, requestId, uploadDir }) {
    const result = await withTransaction(async (session) => {
      // Audit A10: never strand stock or open orders; K7, R4: nor a shipment on its way.
      if (await referenceRepository.isInUse({ orgId, supplierId: id }, session)) {
        throw new AppError(
          409,
          'IN_USE',
          'Supplier still holds stock, is referenced by an open order, or has a shipment on its way'
        );
      }
      const deleted = await supplierRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'supplier.delete',
          resource: 'suppliers',
          resourceId: deleted._id,
          details: { code: deleted.code },
        },
        session
      );
      return { deleted: true, id: deleted._id.toString(), documents: deleted.documents ?? [] };
    });
    // F24: once the delete has committed, its documents' files go too (best effort: a file that
    // cannot be removed is left, never the delete undone).
    await Promise.allSettled(
      result.documents
        .filter((doc) => doc.storageKey)
        .map((doc) => deleteUploadedFile({ uploadDir, storageKey: String(doc.storageKey), orgId }))
    );
    return { deleted: result.deleted, id: result.id };
  },

  /**
   * @param {{
   *   orgId: string,
   *   id: string,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   buffer: Buffer,
   *   mimeType?: string | undefined,
   *   originalName?: string | undefined,
   *   docType?: string | undefined,
   *   uploadDir?: string | undefined,
   *   requestId?: string | null | undefined
   * }} params
   */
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
    if (!supplier) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');

    const stored = await saveUploadedFile({
      uploadDir,
      orgId,
      buffer,
      ext: prepared.ext,
    });

    try {
      return await persistSupplierDocumentInTx({
        orgId,
        id,
        actorUserId,
        actorRole,
        docType,
        prepared,
        storageKey: stored.storageKey,
        requestId,
      });
    } catch (err) {
      // F24: no record points at the file, so it goes too.
      await deleteUploadedFile({ uploadDir, storageKey: stored.storageKey, orgId });
      throw err;
    }
  },

  /**
   * @param {{ orgId: IdLike, id: string, docId: string, uploadDir?: string | undefined }} params
   */
  async downloadDocument({ orgId, id, docId, uploadDir }) {
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }

    const doc = (supplier.documents || []).find((d) => String(d._id) === String(docId));
    if (!doc || !doc.storageKey) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier document not found');
    }

    const data = await readUploadedFile({ uploadDir, storageKey: doc.storageKey, orgId });
    return { doc, data };
  },
};
