import { sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { supplierService } from './service.js';

function extractUploadPayload(req, config) {
  const file = req.file;
  const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const bodyObj = req.body && !Buffer.isBuffer(req.body) ? req.body : {};
  const headers = req.headers;
  return {
    orgId: req.user.orgId,
    id: req.validated.params.id,
    actorUserId: req.user.userId,
    actorRole: req.user.role,
    buffer: file ? file.buffer : rawBuffer,
    mimeType: file ? file.mimetype : headers['content-type'],
    originalName: file ? file.originalname : headers['x-file-name'] || 'document',
    docType: bodyObj.docType || headers['x-doc-type'] || 'compliance',
    uploadDir: config.UPLOAD_DIR,
    requestId: req.id,
  };
}

export function createSupplierController(config) {
  return {
    async list(req, res) {
      const result = await supplierService.list({
        orgId: req.user.orgId,
        ...req.validated.query,
      });
      return sendSuccess(res, result.items, result.meta);
    },

    async getById(req, res) {
      const item = await supplierService.getById({
        orgId: req.user.orgId,
        id: req.validated.params.id,
      });
      return sendSuccess(res, item);
    },

    async create(req, res) {
      const created = await supplierService.create({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        data: req.validated.body,
        requestId: req.id,
      });
      return sendSuccess(res, created, {}, 201);
    },

    async update(req, res) {
      const updated = await supplierService.update({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        id: req.validated.params.id,
        data: req.validated.body,
        requestId: req.id,
      });
      await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
      return sendSuccess(res, updated);
    },

    async remove(req, res) {
      const result = await supplierService.remove({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        id: req.validated.params.id,
        requestId: req.id,
      });
      await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
      return sendSuccess(res, result);
    },

    async uploadDocument(req, res) {
      const args = extractUploadPayload(req, config);
      const result = await supplierService.uploadDocument(args);
      return sendSuccess(res, result, {}, 201);
    },

    async downloadDocument(req, res) {
      const { doc, data } = await supplierService.downloadDocument({
        orgId: req.user.orgId,
        id: req.validated.params.id,
        docId: req.validated.params.docId,
        uploadDir: config.UPLOAD_DIR,
      });
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${doc.name}"`);
      return res.status(200).send(data);
    },
  };
}

export const supplierController = createSupplierController({ UPLOAD_DIR: './uploads' });
