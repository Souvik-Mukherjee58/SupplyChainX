// Purpose: HTTP adapter for suppliers: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  supplierDocumentParamSchema,
  updateSupplierSchema,
} from './schema.js';
import { supplierService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * @param {unknown} body
 * @returns {string}
 */
function readBodyDocType(body) {
  if (typeof body === 'object' && body !== null && !Buffer.isBuffer(body) && 'docType' in body) {
    return typeof body.docType === 'string' ? body.docType : '';
  }
  return '';
}

/**
 * @param {AuthenticatedRequest} req
 * @param {Pick<AppConfig, 'UPLOAD_DIR'>} config
 */
function extractUploadPayload(req, config) {
  const file = req.file;
  const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const headers = req.headers;
  const actor = getActorContext(req);
  return {
    ...actor,
    id: String(req.params['id'] ?? ''),
    buffer: file ? file.buffer : rawBuffer,
    mimeType: file ? file.mimetype : headers['content-type'],
    originalName: file ? file.originalname : String(headers['x-file-name'] || 'document'),
    docType: String(readBodyDocType(req.body) || headers['x-doc-type'] || 'compliance'),
    uploadDir: config.UPLOAD_DIR,
  };
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleSupplierUpdate(req, res) {
  const body = getValidated(req, 'body', updateSupplierSchema);
  const actor = getActorContext(req);
  const updated = await supplierService.update({
    ...actor,
    id: String(req.params['id'] ?? ''),
    data: body,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, updated);
}

/**
 * @param {Pick<AppConfig, 'UPLOAD_DIR'>} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleSupplierRemove(config, req, res) {
  const actor = getActorContext(req);
  const result = await supplierService.remove({
    ...actor,
    id: String(req.params['id'] ?? ''),
    uploadDir: config.UPLOAD_DIR,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, result);
}

/**
 * @param {Pick<AppConfig, 'UPLOAD_DIR'>} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleSupplierDocumentDownload(config, req, res) {
  const params = getValidated(req, 'params', supplierDocumentParamSchema);
  const { doc, data } = await supplierService.downloadDocument({
    orgId: req.user?.orgId ?? '',
    id: params.id,
    docId: params.docId,
    uploadDir: config.UPLOAD_DIR,
  });
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${doc.name}"`);
  return res.status(200).send(data);
}

/** @param {Pick<AppConfig, 'UPLOAD_DIR'>} config */
export function createSupplierController(config) {
  return {
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async list(req, res) {
      const query = getValidated(req, 'query', listSuppliersQuerySchema);
      const result = await supplierService.list({ orgId: req.user?.orgId ?? '', ...query });
      return sendSuccess(res, result.items, result.meta);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async getById(req, res) {
      const item = await supplierService.getById({
        orgId: req.user?.orgId ?? '',
        id: String(req.params['id'] ?? ''),
      });
      return sendSuccess(res, item);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async create(req, res) {
      const body = getValidated(req, 'body', createSupplierSchema);
      const created = await supplierService.create({ ...getActorContext(req), data: body });
      return sendSuccess(res, created, {}, 201);
    },

    update: handleSupplierUpdate,
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    remove: (req, res) => handleSupplierRemove(config, req, res),

    uploadDocument: async (
      /** @type {AuthenticatedRequest} */ req,
      /** @type {ExpressResponse} */ res
    ) => {
      const result = await supplierService.uploadDocument(extractUploadPayload(req, config));
      return sendSuccess(res, result, {}, 201);
    },

    downloadDocument: (
      /** @type {AuthenticatedRequest} */ req,
      /** @type {ExpressResponse} */ res
    ) => handleSupplierDocumentDownload(config, req, res),
  };
}
