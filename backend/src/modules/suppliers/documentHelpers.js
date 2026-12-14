// Purpose: Records an uploaded compliance document on the supplier and audits it in one transaction.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * @param {{
 *   orgId: string,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   docType: string,
 *   prepared: { safeName: string, normalizedMime: string, sizeBytes: number },
 *   storageKey: string,
 *   requestId?: string | null | undefined
 * }} params
 */
export async function persistSupplierDocumentInTx({
  orgId,
  id,
  actorUserId,
  actorRole,
  docType,
  prepared,
  storageKey,
  requestId,
}) {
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
          storageKey,
          uploadedAt: new Date(),
        },
      },
      session
    );
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');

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
}
