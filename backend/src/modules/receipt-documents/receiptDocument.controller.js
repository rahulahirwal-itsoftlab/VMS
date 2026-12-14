import fs from 'node:fs';
import asyncHandler from '../../middleware/asyncHandler.middleware.js';
import ApiError from '../../utils/ApiError.js';
import receiptDocumentService from './receiptDocument.service.js';
import {
  cancelReceiptSchema,
  createReceiptDocumentSchema,
  listReceiptDocumentsQuerySchema,
  updateReceiptDocumentSchema,
  uploadAttachmentBodySchema,
  verifyApproveReceiptSchema,
  verifyHoldReceiptSchema,
  verifyRejectReceiptSchema,
  verifyReturnReceiptSchema,
} from './receiptDocument.validation.js';
import { removeReceiptFile } from './receiptDocument.upload.js';

const validateBody = (schema, body) => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      400,
      parsed.error.issues.map((i) => i.message).join('; ') || 'Validation failed.',
    );
  }
  return parsed.data;
};

const sendSuccess = (res, statusCode, data, message) =>
  res.status(statusCode).json({
    success: true,
    statusCode,
    message,
    data,
  });

class ReceiptDocumentController {
  getApprovalConfig = asyncHandler(async (_req, res) => {
    const config = await receiptDocumentService.getApprovalConfig();
    return sendSuccess(res, 200, config, 'Approval configuration fetched.');
  });

  getEligiblePurchaseOrders = asyncHandler(async (req, res) => {
    const pos = await receiptDocumentService.getEligiblePurchaseOrders(req.query.search || '');
    return sendSuccess(res, 200, pos, 'Eligible Purchase Orders fetched.');
  });

  getActiveWarehouses = asyncHandler(async (_req, res) => {
    const warehouses = await receiptDocumentService.getActiveWarehouses();
    return sendSuccess(res, 200, warehouses, 'Active warehouses fetched.');
  });

  getPurchaseOrderReceivingContext = asyncHandler(async (req, res) => {
    const data = await receiptDocumentService.getPurchaseOrderReceivingDetails(
      req.params.poId,
      req.query.excludeReceiptId || null,
    );
    return sendSuccess(res, 200, data, 'Purchase Order receiving context fetched.');
  });

  list = asyncHandler(async (req, res) => {
    const parsed = listReceiptDocumentsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ApiError(
        400,
        parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid query parameters.',
      );
    }
    const result = await receiptDocumentService.listReceipts(parsed.data);
    return sendSuccess(res, 200, result, 'Receipt Documents fetched successfully.');
  });

  getById = asyncHandler(async (req, res) => {
    const receipt = await receiptDocumentService.getReceiptById(req.params.id);
    return sendSuccess(res, 200, receipt, 'Receipt Document fetched successfully.');
  });

  create = asyncHandler(async (req, res) => {
    const data = validateBody(createReceiptDocumentSchema, req.body);
    const created = await receiptDocumentService.createReceipt(data, req.user, req);
    return sendSuccess(res, 201, created, 'Receipt Document created successfully.');
  });

  update = asyncHandler(async (req, res) => {
    const data = validateBody(updateReceiptDocumentSchema, req.body);
    const updated = await receiptDocumentService.updateReceipt(req.params.id, data, req.user, req);
    return sendSuccess(res, 200, updated, 'Receipt Document updated successfully.');
  });

  uploadAttachments = asyncHandler(async (req, res) => {
    const parsed = uploadAttachmentBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      (req.files || []).forEach((f) => removeReceiptFile(f.path));
      throw new ApiError(400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const attachments = await receiptDocumentService.addAttachments(
      req.params.id,
      parsed.data.category,
      req.files || [],
      req.user,
      req,
    );
    return sendSuccess(res, 201, attachments, 'Receipt attachments uploaded successfully.');
  });

  deleteAttachment = asyncHandler(async (req, res) => {
    await receiptDocumentService.deleteAttachment(
      req.params.id,
      req.params.attachmentId,
      req.user,
      req,
    );
    return sendSuccess(res, 200, null, 'Attachment removed successfully.');
  });

  downloadAttachment = asyncHandler(async (req, res) => {
    const attachment = await receiptDocumentService.getAttachmentForDownload(
      req.params.id,
      req.params.attachmentId,
    );
    if (!attachment.storage_path || !fs.existsSync(attachment.storage_path)) {
      throw new ApiError(404, 'Attachment file is missing from server storage.');
    }
    const inline = req.query.inline === 'true';
    const safeFileName = String(attachment.original_file_name || 'document.pdf').replace(/["\r\n]/g, '');
    res.setHeader('Content-Type', attachment.mime_type || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${safeFileName}"`,
    );
    fs.createReadStream(attachment.storage_path).pipe(res);
  });

  submit = asyncHandler(async (req, res) => {
    const submitted = await receiptDocumentService.submitReceipt(req.params.id, req.user, req);
    return sendSuccess(res, 200, submitted, 'Receipt Document submitted for verification.');
  });

  startReview = asyncHandler(async (req, res) => {
    const reviewed = await receiptDocumentService.startReview(req.params.id, req.user, req);
    return sendSuccess(res, 200, reviewed, 'Verification review started.');
  });

  approve = asyncHandler(async (req, res) => {
    const data = validateBody(verifyApproveReceiptSchema, req.body || {});
    const approved = await receiptDocumentService.approveReceipt(req.params.id, data, req.user, req);
    return sendSuccess(res, 200, approved, 'Receipt Document verified and approved.');
  });

  reject = asyncHandler(async (req, res) => {
    const data = validateBody(verifyRejectReceiptSchema, req.body || {});
    const rejected = await receiptDocumentService.rejectReceipt(req.params.id, data, req.user, req);
    return sendSuccess(res, 200, rejected, 'Receipt Document rejected.');
  });

  hold = asyncHandler(async (req, res) => {
    const data = validateBody(verifyHoldReceiptSchema, req.body || {});
    const held = await receiptDocumentService.holdReceipt(req.params.id, data, req.user, req);
    return sendSuccess(res, 200, held, 'Receipt Document placed on hold.');
  });

  returnForCorrection = asyncHandler(async (req, res) => {
    const data = validateBody(verifyReturnReceiptSchema, req.body || {});
    const returned = await receiptDocumentService.returnForCorrection(
      req.params.id,
      data,
      req.user,
      req,
    );
    return sendSuccess(res, 200, returned, 'Receipt Document returned for correction.');
  });

  cancel = asyncHandler(async (req, res) => {
    const data = validateBody(cancelReceiptSchema, req.body || {});
    const cancelled = await receiptDocumentService.cancelReceipt(req.params.id, data, req.user, req);
    return sendSuccess(res, 200, cancelled, 'Receipt Document cancelled.');
  });

  retryInventoryPosting = asyncHandler(async (req, res) => {
    const updated = await receiptDocumentService.retryInventoryPosting(
      req.params.id,
      req.user,
      req,
    );
    return sendSuccess(res, 200, updated, 'Warehouse inventory posting completed successfully.');
  });

  getInvoiceComparison = asyncHandler(async (req, res) => {
    const summary = await receiptDocumentService.getInvoiceComparisonSummary(req.params.id);
    return sendSuccess(res, 200, summary, 'Invoice comparison summary fetched successfully.');
  });
}

export default new ReceiptDocumentController();
