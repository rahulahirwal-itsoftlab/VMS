import fs from 'node:fs';
import path from 'node:path';
import asyncHandler from '../../middleware/asyncHandler.middleware.js';
import ApiError from '../../utils/ApiError.js';
import quotationComparisonService from './quotationComparison.service.js';

const streamProtectedFile = (res, doc, mode = 'download') => {
  const resolved = path.resolve(doc.filePath);
  if (!fs.existsSync(resolved)) {
    throw new ApiError(404, 'Document file no longer exists on server storage.');
  }

  res.setHeader('Content-Type', doc.mimeType || 'application/pdf');
  const disposition = mode === 'preview' ? 'inline' : 'attachment';
  const safeFileName = String(doc.originalName || 'document.pdf').replace(/["\r\n]/g, '');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);
  return res.sendFile(resolved);
};

class QuotationComparisonController {
  getApprovalConfig = asyncHandler(async (_req, res) => {
    const config = quotationComparisonService.getApprovalConfig();
    res.status(200).json({ success: true, data: config });
  });

  getNextQuotationNumber = asyncHandler(async (_req, res) => {
    const data = await quotationComparisonService.getNextQuotationNumber();
    res.status(200).json({ success: true, data });
  });

  list = asyncHandler(async (req, res) => {
    const result = await quotationComparisonService.listComparisons(req.query, req.user);
    res.status(200).json({ success: true, data: result.comparisons, ...result });
  });

  getById = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.getComparisonById(req.params.id, req.user);
    res.status(200).json({ success: true, data });
  });

  create = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.createComparison(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Quotation comparison draft created.',
      data,
    });
  });

  update = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.updateComparison(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Quotation comparison updated.',
      data,
    });
  });

  upsertQuotation = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.upsertQuotation(
      req.params.id,
      req.body,
      req.file || null,
      req.user,
      req,
      req.params.quotationId || null,
    );
    res.status(req.params.quotationId ? 200 : 201).json({
      success: true,
      message: req.params.quotationId ? 'Vendor quotation updated.' : 'Vendor quotation saved.',
      data,
    });
  });

  deleteQuotation = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.deleteQuotation(
      req.params.id,
      req.params.quotationId,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Vendor quotation removed.',
      data,
    });
  });

  recommendVendor = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.recommendVendor(
      req.params.id,
      req.body,
      req.files || [],
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Vendor recommendation saved.',
      data,
    });
  });

  submit = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.submitForApproval(
      req.params.id,
      req.body?.remarks || '',
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison submitted for approval.',
      data,
    });
  });

  startReview = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.startReview(req.params.id, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Quotation comparison marked under review.',
      data,
    });
  });

  approve = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.approveComparison(
      req.params.id,
      req.body?.remarks || '',
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison approved.',
      data,
    });
  });

  reject = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.rejectComparison(
      req.params.id,
      req.body.rejectionReason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison rejected.',
      data,
    });
  });

  hold = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.holdComparison(
      req.params.id,
      req.body.holdReason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison placed on hold.',
      data,
    });
  });

  returnForCorrection = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.returnForCorrection(
      req.params.id,
      req.body.returnReason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison returned for correction.',
      data,
    });
  });

  cancel = asyncHandler(async (req, res) => {
    const data = await quotationComparisonService.cancelComparison(
      req.params.id,
      req.body?.remarks || '',
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Quotation comparison cancelled.',
      data,
    });
  });

  generatePurchaseOrder = asyncHandler(async (req, res) => {
    const result = await quotationComparisonService.generatePurchaseOrder(
      req.params.id,
      req.body || {},
      req.user,
      req,
    );
    res.status(201).json({
      success: true,
      message: `Purchase Order ${result.purchaseOrder?.po_number || ''} generated from approved comparison.`,
      data: result,
    });
  });

  downloadQuotationDocument = asyncHandler(async (req, res) => {
    const doc = await quotationComparisonService.getQuotationDocumentForAccess(
      req.params.id,
      req.params.quotationId,
      req.user,
    );
    return streamProtectedFile(res, doc, req.query.mode);
  });

  downloadSupportingDocument = asyncHandler(async (req, res) => {
    const doc = await quotationComparisonService.getSupportingDocumentForAccess(
      req.params.id,
      req.params.docId,
      req.user,
    );
    return streamProtectedFile(res, doc, req.query.mode);
  });
}

export default new QuotationComparisonController();
