import ApiError from '../../utils/ApiError.js';
import invoiceRepository from './invoice.repository.js';
import vendorRepository from '../vendors/vendor.repository.js';
import purchaseOrderRepository from '../purchase-orders/po.repository.js';
import approvalRepository from '../approvals/approval.repository.js';
import notificationService from '../notifications/notification.service.js';
import matchingService from '../three-way-matching/matching.service.js';
import { ROLES } from '../../zodSchema/index.js';
import {
  INVOICE_STATUS,
  THREE_WAY_MATCH_STATUS,
  ADMIN_REVIEW_STATUS,
  getRequiredInvoiceApprovalRole,
  getNextApprovalStatus,
  isValidStatusTransition,
  getCurrentApprovalLevel,
  getPendingQueueStatuses,
} from '../../utils/approval-helper.js';
import { VENDOR_MESSAGES, VENDOR_STATUS } from '../vendors/vendor.constants.js';
import prisma from '../../config/prisma.js';

export { INVOICE_STATUS, THREE_WAY_MATCH_STATUS, ADMIN_REVIEW_STATUS } from '../../utils/approval-helper.js';

// Lazy-loaded to avoid circular dependency
let _paymentApprovalService = null;
const getPaymentApprovalService = async () => {
  if (!_paymentApprovalService) {
    const mod = await import('../payment-approvals/payment-approval.service.js');
    _paymentApprovalService = mod.default;
  }
  return _paymentApprovalService;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Write an audit log entry for an invoice action.
 */
const writeAuditLog = async (tx, { entityId, action, fromStatus, toStatus, userId, remarks, req }) => {
  return tx.auditLog.create({
    data: {
      entity_type:     'invoice',
      entity_id:       entityId,
      action,
      from_status:     fromStatus || null,
      to_status:       toStatus   || null,
      performed_by_id: userId     || null,
      remarks:         remarks    || null,
      ip_address:      req?.ip    || null,
      user_agent:      req?.headers?.['user-agent'] || null,
    },
  });
};

const OCR_DEBUG_ENABLED = () => process.env.NODE_ENV !== 'production' || process.env.DEBUG_INVOICE_FLOW === 'true' || process.env.DEBUG_OCR_FLOW === 'true';

/**
 * Structured OCR log helper — never logs passwords, JWT, OTP, or secrets.
 * channel: 'API' | 'DB' | 'MATCH'
 */
const ocrLog = (channel = 'API', stage, details = {}) => {
  if (!OCR_DEBUG_ENABLED()) return;
  const prefix = `[OCR ${channel}]`;
  const safe = { ...details };
  if (safe.email !== undefined) safe.email = '[REDACTED]';
  if (safe.phone !== undefined) safe.phone = '[REDACTED]';
  if (safe.password !== undefined) safe.password = '[REDACTED]';
  if (safe.token !== undefined) safe.token = '[REDACTED]';
  if (safe.otp !== undefined) safe.otp = '[REDACTED]';
  console.info(prefix, stage, safe);
};

/** @deprecated Use ocrLog() instead */
const debugInvoiceFlow = (label, details = {}) => ocrLog('API', label, details);
const invoiceLog = (stage, details = {}) => {
  if (!OCR_DEBUG_ENABLED()) return;
  const safe = { ...details };
  if (safe.password !== undefined) safe.password = '[REDACTED]';
  if (safe.token !== undefined) safe.token = '[REDACTED]';
  if (safe.jwt !== undefined) safe.jwt = '[REDACTED]';
  if (safe.otp !== undefined) safe.otp = '[REDACTED]';
  console.info('[Invoice]', stage, safe);
};

const safeJson = (value, fallback = null) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeInvoiceItemForMatching = (item = {}, index = 0) => {
  const quantity = Number(item.quantity || item.qty || 0);
  const unitPrice = Number(item.unitPrice ?? item.unit_price ?? item.price ?? item.rate ?? 0);
  const discount = Number(item.discount ?? item.discountAmount ?? item.discount_amount ?? 0);
  const taxableAmount = Number(item.taxableAmount ?? item.taxable_amount ?? Math.max(0, quantity * unitPrice - discount));
  const cgst = Number(item.cgst ?? item.cgstAmount ?? item.cgst_amount ?? 0);
  const sgst = Number(item.sgst ?? item.sgstAmount ?? item.sgst_amount ?? 0);
  const igst = Number(item.igst ?? item.igstAmount ?? item.igst_amount ?? 0);
  const cgstRate = Number(item.cgstRate ?? item.cgst_rate ?? 0);
  const sgstRate = Number(item.sgstRate ?? item.sgst_rate ?? 0);
  const igstRate = Number(item.igstRate ?? item.igst_rate ?? 0);
  const explicitGstRate = item.gstRate ?? item.gst_rate ?? item.taxRate ?? item.tax_rate;
  const gstRate = Number(explicitGstRate ?? (igstRate || (cgstRate + sgstRate) || 0));
  const gstAmount = Number(item.gstAmount ?? item.gst_amount ?? item.taxAmount ?? item.tax_amount ?? cgst + sgst + igst);
  const lineTotal = Number(item.lineTotal ?? item.line_total ?? item.total ?? (taxableAmount + gstAmount));
  return {
    itemCode: item.itemCode || item.item_code || item.code || item.sku || null,
    itemName: item.itemName || item.item_name || item.name || item.description || `Item ${index + 1}`,
    description: item.description || item.itemName || item.item_name || item.name || `Item ${index + 1}`,
    hsnCode: item.hsnCode || item.hsn_code || item.hsnSac || item.hsn_sac || null,
    quantity,
    uom: item.uom || item.unit || null,
    unit: item.unit || item.uom || null,
    unitPrice,
    discount,
    taxableAmount,
    cgst,
    sgst,
    igst,
    cgstRate,
    sgstRate,
    igstRate,
    gstRate,
    cgstAmount: cgst,
    sgstAmount: sgst,
    igstAmount: igst,
    taxAmount: gstAmount,
    gstAmount,
    lineTotal,
    total: lineTotal,
  };
};

const moneyNumber = (value) => {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? Number(numberValue.toFixed(2)) : null;
};

const validateInvoiceItemsAndTotals = ({ lineItems = [], taxSummary = {}, amount = 0, strictTotalMatch = false }) => {
  const errors = [];
  if (!Array.isArray(lineItems) || !lineItems.length) {
    errors.push('Invoice items are required before creating the invoice.');
    return errors;
  }

  lineItems.forEach((item, index) => {
    const row = index + 1;
    const taxableAmount = moneyNumber(item.taxableAmount);
    const gstAmount = moneyNumber(item.gstAmount ?? item.taxAmount);
    const lineTotal = moneyNumber(item.lineTotal ?? item.total);
    if (!String(item.description || item.itemName || '').trim()) {
      errors.push(`Invoice item ${row} requires a description.`);
    }
    if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) {
      errors.push(`Invoice item ${row} requires a positive quantity.`);
    }
    if (!Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) {
      errors.push(`Invoice item ${row} requires a valid unit price.`);
    }
    if (taxableAmount === null || taxableAmount < 0) {
      errors.push(`Invoice item ${row} requires a valid taxable amount.`);
    }
    const expectedTaxableAmount = moneyNumber((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0) - (Number(item.discount) || 0));
    if (expectedTaxableAmount !== null && taxableAmount !== null && Math.abs(taxableAmount - expectedTaxableAmount) > 1) {
      errors.push(`Invoice item ${row} taxable amount does not match quantity times unit price.`);
    }
    if (Number(item.igstAmount ?? item.igst ?? 0) > 0 && (Number(item.cgstAmount ?? item.cgst ?? 0) > 0 || Number(item.sgstAmount ?? item.sgst ?? 0) > 0)) {
      errors.push(`Invoice item ${row} cannot apply IGST together with CGST or SGST.`);
    }
    if (gstAmount === null || gstAmount < 0) {
      errors.push(`Invoice item ${row} requires a valid tax amount.`);
    }
    const taxPartsTotal = moneyNumber(
      Number(item.cgstAmount ?? item.cgst ?? 0)
      + Number(item.sgstAmount ?? item.sgst ?? 0)
      + Number(item.igstAmount ?? item.igst ?? 0),
    );
    if (taxPartsTotal !== null && gstAmount !== null && Math.abs(gstAmount - taxPartsTotal) > 1) {
      errors.push(`Invoice item ${row} GST amount does not match CGST, SGST, and IGST amounts.`);
    }
    if (lineTotal === null || lineTotal < 0) {
      errors.push(`Invoice item ${row} requires a valid line total.`);
    }
    if (taxableAmount !== null && gstAmount !== null && lineTotal !== null && Math.abs(lineTotal - (taxableAmount + gstAmount)) > 1) {
      errors.push(`Invoice item ${row} line total does not match taxable amount plus tax.`);
    }
  });

  const invoiceAmount = moneyNumber(amount);
  if (invoiceAmount === null || invoiceAmount <= 0) {
    errors.push('Valid invoice total is required before creating the invoice.');
  }

  const summaryGrandTotal = moneyNumber(taxSummary?.grandTotal ?? taxSummary?.total ?? taxSummary?.invoiceTotal);
  if (summaryGrandTotal === null || summaryGrandTotal <= 0) {
    errors.push('Valid invoice grand total is required before creating the invoice.');
  }
  if (strictTotalMatch && summaryGrandTotal !== null && invoiceAmount !== null && Math.abs(summaryGrandTotal - invoiceAmount) > 1) {
    errors.push('Invoice grand total does not match the reviewed tax summary.');
  }

  const summarySubtotal = moneyNumber(taxSummary?.subtotal ?? taxSummary?.taxableAmount ?? taxSummary?.basicAmount);
  if (summarySubtotal === null || summarySubtotal < 0) {
    errors.push('Valid invoice subtotal is required before creating the invoice.');
  }
  const summaryTax = moneyNumber(
    taxSummary?.totalTax
    ?? taxSummary?.taxTotal
    ?? taxSummary?.totalGst
    ?? (
      Number(taxSummary?.cgst || taxSummary?.cgstTotal || 0)
      + Number(taxSummary?.sgst || taxSummary?.sgstTotal || 0)
      + Number(taxSummary?.igst || taxSummary?.igstTotal || 0)
    ),
  );
  if (summaryTax === null || summaryTax < 0) {
    errors.push('Valid invoice tax total is required before creating the invoice.');
  }
  const itemGrandTotal = moneyNumber(lineItems.reduce((sum, item) => sum + Number(item.lineTotal ?? item.total ?? 0), 0));
  const itemTaxableTotal = moneyNumber(lineItems.reduce((sum, item) => sum + Number(item.taxableAmount ?? 0), 0));
  const itemTaxTotal = moneyNumber(lineItems.reduce((sum, item) => sum + Number(item.gstAmount ?? item.taxAmount ?? 0), 0));
  if (strictTotalMatch && summarySubtotal !== null && itemTaxableTotal !== null && Math.abs(summarySubtotal - itemTaxableTotal) > Math.max(1, summarySubtotal * 0.02)) {
    errors.push('Invoice subtotal does not match reviewed invoice line items.');
  }
  if (strictTotalMatch && summaryTax !== null && itemTaxTotal !== null && Math.abs(summaryTax - itemTaxTotal) > Math.max(1, summaryTax * 0.02)) {
    errors.push('Invoice tax total does not match reviewed invoice line items.');
  }
  const headerDiscount = moneyNumber(taxSummary?.discount ?? taxSummary?.totalDiscount ?? taxSummary?.total_discount ?? 0) || 0;
  const headerAdditionalCharges = moneyNumber(taxSummary?.additionalCharges ?? taxSummary?.otherCharges ?? taxSummary?.other_charges ?? 0) || 0;
  const headerRoundOff = moneyNumber(taxSummary?.roundOff ?? taxSummary?.round_off ?? 0) || 0;
  const computedExpectedTotal = moneyNumber(
    (summarySubtotal ?? itemTaxableTotal ?? 0) - headerDiscount + (summaryTax ?? itemTaxTotal ?? 0) + headerAdditionalCharges + headerRoundOff,
  );
  if (strictTotalMatch && summaryGrandTotal !== null && computedExpectedTotal !== null && Math.abs(summaryGrandTotal - computedExpectedTotal) > Math.max(2, summaryGrandTotal * 0.02)) {
    errors.push('Invoice grand total does not match subtotal, discount, GST, and additional charges.');
  }
  const comparableTotals = [invoiceAmount, summaryGrandTotal, summarySubtotal]
    .filter((value) => value !== null && value > 0);
  const adjustedItemGrandTotal = moneyNumber((itemGrandTotal || 0) - headerDiscount + headerAdditionalCharges + headerRoundOff);
  const matchesReviewedTotal = comparableTotals.some((target) =>
    Math.abs((itemGrandTotal || 0) - target) <= Math.max(2, target * 0.02) ||
    Math.abs((adjustedItemGrandTotal || 0) - target) <= Math.max(2, target * 0.02),
  );
  if (strictTotalMatch && itemGrandTotal !== null && itemGrandTotal > 0 && comparableTotals.length && !matchesReviewedTotal) {
    errors.push('Invoice grand total does not match reviewed invoice line items.');
  }

  return errors;
};

const latestRelation = (value) => Array.isArray(value) && value.length ? value[0] : null;

const jsonArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const buildInvoiceDetailPayload = (invoice) => {
  if (!invoice) return invoice;

  const latestMatch = latestRelation(invoice.three_way_matches);
  const taxSummaryObj = safeJson(invoice.tax_summary, {}) || {};
  const grnFromSummary = Array.isArray(invoice.purchase_order?.grns) && taxSummaryObj.grnId
    ? invoice.purchase_order.grns.find((g) => g.id === taxSummaryObj.grnId)
    : null;
  const grn = latestMatch?.grn || grnFromSummary || latestRelation(invoice.purchase_order?.grns);
  const deliveryChallan = latestMatch?.delivery_challan || latestRelation(invoice.purchase_order?.delivery_challans);
  const items = Array.isArray(invoice.line_items)
    ? invoice.line_items
    : Array.isArray(invoice.ocr_extracted_data?.invoiceDraft?.lineItems)
      ? invoice.ocr_extracted_data.invoiceDraft.lineItems
      : Array.isArray(invoice.purchase_order?.line_items)
        ? invoice.purchase_order.line_items
        : [];

  const unmatchedFields = jsonArray(latestMatch?.unmatched_fields);
  const matchedFields = jsonArray(latestMatch?.matched_fields);
  const warnings = jsonArray(latestMatch?.warnings);
  const mismatchDetails = latestMatch?.mismatch_details || {};
  const comparisonResults = Array.isArray(mismatchDetails.comparisonResults)
    ? mismatchDetails.comparisonResults
    : Array.isArray(mismatchDetails.results)
      ? mismatchDetails.results
      : [];
  const detailedMatch = mismatchDetails.matching || {};
  const checkFieldMap = {
    vendorMatch: 'vendor',
    poMatch: 'purchase_order',
    grnMatch: 'goods_receipt_note',
    deliveryChallanMatch: 'delivery_challan',
    itemMatch: 'item',
    quantityMatch: 'quantity',
    unitPriceMatch: 'unit_price',
    taxMatch: 'gst',
    totalMatch: 'amount',
  };
  const detailFor = (name, fallbackStatus, fallbackReason = null) =>
    detailedMatch[name]
      || comparisonResults.find((item) => item.field === name || item.field === checkFieldMap[name])
      || (fallbackStatus ? { status: fallbackStatus, reason: fallbackReason } : null);

  const matching = latestMatch ? {
    id: latestMatch.id,
    status: latestMatch.status,
    overallStatus: latestMatch.status,
    matchingScore: Number(latestMatch.match_percentage || 0),
    matchPercentage: Number(latestMatch.match_percentage || 0),
    totalChecks: Number(latestMatch.total_fields_count || 0),
    matchedChecks: Number(latestMatch.matched_fields_count || 0),
    mismatchedChecks: unmatchedFields.length,
    vendorMatch: latestMatch.vendor_match,
    poMatch: latestMatch.po_match,
    grnMatch: Boolean(latestMatch.grn_id) && !unmatchedFields.some((field) => field.field === 'goods_receipt_note'),
    deliveryChallanMatch: Boolean(latestMatch.delivery_challan_id) && !unmatchedFields.some((field) => field.field === 'delivery_challan'),
    itemMatch: latestMatch.item_match,
    quantityMatch: latestMatch.quantity_match,
    unitPriceMatch: latestMatch.price_match,
    priceMatch: latestMatch.price_match,
    taxMatch: latestMatch.tax_match,
    totalMatch: latestMatch.total_match,
    checks: {
      vendorMatch: detailFor('vendorMatch', latestMatch.vendor_match === true ? 'MATCHED' : latestMatch.vendor_match === false ? 'MISMATCH' : null),
      poMatch: detailFor('poMatch', latestMatch.po_match === true ? 'MATCHED' : latestMatch.po_match === false ? 'MISMATCH' : null),
      grnMatch: detailFor('grnMatch', latestMatch.grn_id ? 'MATCHED' : 'NOT_FOUND', latestMatch.grn_id ? null : 'GRN record not found.'),
      deliveryChallanMatch: detailFor('deliveryChallanMatch', latestMatch.delivery_challan_id ? 'MATCHED' : 'NOT_FOUND', latestMatch.delivery_challan_id ? null : 'Delivery Challan record not found.'),
      itemMatch: detailFor('itemMatch', latestMatch.item_match === true ? 'MATCHED' : latestMatch.item_match === false ? 'MISMATCH' : null),
      quantityMatch: detailFor('quantityMatch', latestMatch.quantity_match === true ? 'MATCHED' : latestMatch.quantity_match === false ? 'MISMATCH' : null),
      unitPriceMatch: detailFor('unitPriceMatch', latestMatch.price_match === true ? 'MATCHED' : latestMatch.price_match === false ? 'MISMATCH' : null),
      taxMatch: detailFor('taxMatch', latestMatch.tax_match === true ? 'MATCHED' : latestMatch.tax_match === false ? 'MISMATCH' : null),
      totalMatch: detailFor('totalMatch', latestMatch.total_match === true ? 'MATCHED' : latestMatch.total_match === false ? 'MISMATCH' : null),
    },
    comparisonResults,
    matchedFields,
    unmatchedFields,
    warnings,
    mismatchDetails: latestMatch.mismatch_details || null,
    purchaseOrderId: latestMatch.purchase_order_id,
    grnId: latestMatch.grn_id,
    deliveryChallanId: latestMatch.delivery_challan_id,
  } : {
    status: invoice.three_way_match_status || THREE_WAY_MATCH_STATUS.PENDING,
    overallStatus: invoice.three_way_match_status || THREE_WAY_MATCH_STATUS.PENDING,
    matchingScore: Number(invoice.three_way_match_percentage || 0),
    matchPercentage: Number(invoice.three_way_match_percentage || 0),
    vendorMatch: null,
    poMatch: Boolean(invoice.purchase_order_id),
    grnMatch: Boolean(grn?.id),
    deliveryChallanMatch: Boolean(deliveryChallan?.id),
    itemMatch: null,
    quantityMatch: null,
    unitPriceMatch: null,
    priceMatch: null,
    taxMatch: null,
    totalMatch: null,
    matchedFields: [],
    unmatchedFields: [],
    warnings: [],
  };

  return {
    ...invoice,
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      invoiceDate: invoice.invoice_date,
      dueDate: invoice.due_date,
      status: invoice.status,
      amount: invoice.amount,
      invoiceTotal: invoice.invoice_total,
      currency: invoice.currency,
      invoiceCreationMethod: invoice.invoice_creation_method,
      ocrStatus: invoice.ocr_status,
      ocrConfidence: invoice.ocr_confidence,
    },
    purchaseOrder: invoice.purchase_order || null,
    vendor: invoice.vendor || invoice.purchase_order?.vendor || null,
    grn,
    goodsReceiptNote: grn,
    deliveryChallan,
    items,
    matching,
  };
};

const loadSavedOcrContext = async (payload, user) => {
  const lookup = payload.ocrDocumentId
    ? { documentId: payload.ocrDocumentId }
    : payload.ocrDraftId
      ? { draftId: payload.ocrDraftId }
      : null;
  if (!lookup) {
    throw new ApiError(400, 'OCR document ID is required to create an invoice from OCR.');
  }

  const rows = await prisma.$queryRawUnsafe(
    `SELECT
       d.id AS document_id,
       d.original_file_name,
       d.stored_file_name,
       d.file_reference,
       d.mime_type,
       d.file_type,
       d.file_size,
       d.processing_status,
       d.ocr_status,
       d.ocr_confidence,
       d.purchase_order_id AS document_purchase_order_id,
       d.vendor_id AS document_vendor_id,
       d.invoice_id AS linked_invoice_id,
       e.id AS extraction_id,
       e.invoice_number,
       e.invoice_date,
       e.due_date,
       e.invoice_type,
       e.currency,
       e.payment_terms,
       e.po_number,
       e.grn_number,
       e.delivery_challan_number,
       e.grand_total,
       e.structured_data,
       e.invoice_draft,
       e.extraction_summary,
       draft.id AS draft_id,
       draft.matched_purchase_order_id,
       draft.matched_vendor_id,
       draft.selected_grn_id,
       draft.selected_delivery_challan_id
     FROM ocr_documents d
     LEFT JOIN LATERAL (
       SELECT *
       FROM ocr_extractions e
       WHERE e.ocr_document_id = d.id
         AND e.deleted_at IS NULL
         AND ($3::text IS NULL OR e.id = $3)
       ORDER BY e.extraction_version DESC, e.created_at DESC
       LIMIT 1
     ) e ON true
     LEFT JOIN ocr_invoice_drafts draft
       ON draft.ocr_document_id = d.id
      AND draft.deleted_at IS NULL
      AND ($2::text IS NULL OR draft.id = $2)
     WHERE d.deleted_at IS NULL
       AND ($1::text IS NULL OR d.id = $1)
       AND ($2::text IS NULL OR draft.id = $2)
       AND ($4::text IS NULL OR d.uploaded_by_id = $4 OR $5::text IN ('SUPER_ADMIN','FINANCE_HEAD'))
     LIMIT 1`,
    lookup.documentId || null,
    lookup.draftId || null,
    payload.ocrExtractionId || null,
    user?.id || null,
    user?.role || null,
  );

  const record = rows?.[0];
  if (!record) throw new ApiError(404, 'Saved OCR document/extraction was not found or is not accessible.');
  if (record.linked_invoice_id) throw new ApiError(409, 'This OCR document is already linked to an invoice.');
  if (!record.file_reference && !payload.hasUploadedInvoiceFile) {
    throw new ApiError(400, 'Saved OCR document reference is missing its associated PDF file.');
  }
  if (!['COMPLETED', 'PARTIAL'].includes(record.processing_status)) {
    throw new ApiError(400, `OCR document is not ready for invoice creation. Current status: ${record.processing_status}.`);
  }
  if (['FAILED', 'PROCESSING', 'NOT_STARTED'].includes(record.ocr_status)) {
    throw new ApiError(400, `OCR extraction is not usable for invoice creation. Current OCR status: ${record.ocr_status}.`);
  }
  if (!record.extraction_id) throw new ApiError(400, 'OCR extraction data is missing for this document.');

  const invoiceDraft = safeJson(record.invoice_draft, {});
  const structuredData = safeJson(record.structured_data, {});
  const extractionSummary = safeJson(record.extraction_summary, {});
  const invoiceNumber = String(payload.invoiceNumber || record.invoice_number || invoiceDraft.header?.invoiceNumber || '').trim();
  const savedLineItems = Array.isArray(invoiceDraft.lineItems) ? invoiceDraft.lineItems : [];
  const reviewedLineItems = Array.isArray(payload.lineItems) ? payload.lineItems : [];
  const lineItems = reviewedLineItems.length
    ? reviewedLineItems.map(normalizeInvoiceItemForMatching)
    : savedLineItems.map(normalizeInvoiceItemForMatching);
  const grandTotal = Number(payload.amount || record.grand_total || invoiceDraft.totals?.grandTotal || 0);

  const saveAsDraft = Boolean(payload.saveAsDraft || payload.status === INVOICE_STATUS.DRAFT);
  if (!saveAsDraft && !invoiceNumber) throw new ApiError(400, 'Invoice number is required. Review OCR data before creating the invoice.');
  if (!saveAsDraft && !lineItems.length) throw new ApiError(400, 'Invoice items are required. Review OCR line items before creating the invoice.');
  if (!saveAsDraft && (!Number.isFinite(grandTotal) || grandTotal <= 0)) throw new ApiError(400, 'Valid invoice grand total is required.');

  return {
    ...record,
    invoiceDraft,
    structuredData,
    extractionSummary,
    invoiceNumber,
    lineItems,
    amount: grandTotal,
    currency: payload.currency || record.currency || invoiceDraft.header?.currency || 'INR',
    invoiceDate: payload.invoiceDate || record.invoice_date || invoiceDraft.header?.invoiceDate || null,
    dueDate: payload.dueDate || record.due_date || invoiceDraft.header?.dueDate || null,
    taxSummary: payload.taxSummary || invoiceDraft.totals || {},
  };
};

const invoiceOcrStatus = (status) => String(status || '').toUpperCase() === 'PARTIAL_SUCCESS'
  ? 'PARTIAL_DATA'
  : status;

// ─── InvoiceService ───────────────────────────────────────────────────────────

const ocrVendorCodeFromContext = (ocrContext = {}) => {
  const vendor = ocrContext.invoiceDraft?.vendor || ocrContext.structuredData?.vendor || {};
  return String(vendor.vendorCode || vendor.vendor_code || '').trim();
};

const validateDateValue = (value, fieldName) => {
  if (!value) throw new ApiError(400, `${fieldName} is required before creating the invoice.`);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ApiError(400, `${fieldName} is invalid.`);
};

class InvoiceService {
  // ────────────────────────────────────────────────────────────────────────────
  // CREATE INVOICE
  // Default entry point: Case Manager creates → role-based approval queue
  // ────────────────────────────────────────────────────────────────────────────
  async getNextInvoiceNumber() {
    const year = new Date().getFullYear();
    const prefix = 'INV-' + year + '-';
    const latest = await prisma.invoice.findFirst({
      where: { invoice_number: { startsWith: prefix, mode: 'insensitive' } },
      orderBy: { invoice_number: 'desc' },
      select: { invoice_number: true },
    });
    let nextNum = 1;
    if (latest?.invoice_number) {
      const suffixMatch = /(\d+)$/.exec(latest.invoice_number);
      if (suffixMatch) {
        nextNum = Number(suffixMatch[1]) + 1;
      }
    }
    try {
      const seqRows = await prisma.$queryRawUnsafe("SELECT last_value::int AS val, is_called FROM invoice_number_seq");
      if (seqRows?.[0]?.val) {
        const seqNext = seqRows[0].is_called ? Number(seqRows[0].val) + 1 : Number(seqRows[0].val);
        nextNum = Math.max(nextNum, seqNext);
      }
    } catch (_err) {
      // sequence not created yet; use table-based increment cleanly
    }
    let candidate = prefix + String(nextNum).padStart(6, '0');
    let guard = 0;
    while (guard < 25) {
      const clash = await prisma.invoice.findFirst({
        where: { invoice_number: { equals: candidate, mode: 'insensitive' } },
        select: { id: true },
      });
      if (!clash) break;
      nextNum += 1;
      guard += 1;
      candidate = prefix + String(nextNum).padStart(6, '0');
    }
    return candidate;
  }

  async _generateUniqueInvoiceNumber(tx) {
    let seqVal = null;
    try {
      if (typeof prisma.$executeRawUnsafe === 'function') {
        await tx.$executeRawUnsafe('CREATE SEQUENCE IF NOT EXISTS "invoice_number_seq" START WITH 1 INCREMENT BY 1');
      }
      const res = await tx.$queryRawUnsafe("SELECT nextval('invoice_number_seq')::text AS nextval");
      if (res && res[0] && res[0].nextval) {
        seqVal = String(res[0].nextval).padStart(6, '0');
      }
    } catch (_e) {
      seqVal = Date.now().toString().slice(-6);
    }
    const year = new Date().getFullYear();
    let candidate = 'INV-' + year + '-' + (seqVal || '000001');
    let attempts = 0;
    while (attempts < 20) {
      const exists = await tx.invoice.findFirst({
        where: { invoice_number: { equals: candidate, mode: 'insensitive' } },
        select: { id: true },
      });
      if (!exists) break;
      attempts += 1;
      candidate = 'INV-' + year + '-' + String(Number(seqVal || 1) + attempts).padStart(6, '0');
    }
    return candidate;
  }

  async _resolvePoGrnAndDc({ purchaseOrderId, vendorIdParam, grnId, deliveryChallanId, saveAsDraft = false }) {
    const purchaseOrder = await purchaseOrderRepository.findById(purchaseOrderId);
    if (!purchaseOrder) throw new ApiError(404, 'Purchase order not found.');
    const poStatusLower = String(purchaseOrder.status || '').toLowerCase();
    if (poStatusLower === 'cancelled' || poStatusLower === 'rejected') {
      throw new ApiError(400, 'Invoice cannot be created for a ' + purchaseOrder.status + ' purchase order.');
    }
    const vendorId = purchaseOrder.vendor_id || vendorIdParam;
    if (vendorIdParam && purchaseOrder.vendor_id && vendorIdParam !== purchaseOrder.vendor_id) {
      throw new ApiError(400, 'Selected vendor does not belong to the selected Purchase Order.');
    }
    const vendor = vendorId ? await vendorRepository.findById(vendorId) : null;
    if (!vendor) throw new ApiError(404, VENDOR_MESSAGES.NOT_FOUND);
    if (!['ACTIVE', 'APPROVED'].includes(String(vendor.status || '').toUpperCase())) {
      throw new ApiError(400, 'Invoice can only be created for an approved vendor.');
    }

    const approvedGrnStatuses = new Set(['APPROVED', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'COMPLETED']);
    let grn = null;
    if (grnId) {
      grn = await prisma.goodsReceiptNote.findFirst({
        where: { id: grnId, purchase_order_id: purchaseOrderId, deleted_at: null },
        include: { items: true },
      });
      if (!grn) {
        throw new ApiError(400, 'Selected GRN does not belong to this Purchase Order or is not available.');
      }
      if (!approvedGrnStatuses.has(String(grn.status || '').toUpperCase())) {
        throw new ApiError(400, 'Only approved Receipt Documents (GRN) can be linked to an invoice.');
      }
    } else {
      const poGrns = await prisma.goodsReceiptNote.findMany({
        where: { purchase_order_id: purchaseOrderId, deleted_at: null },
        include: { items: true },
        orderBy: { created_at: 'desc' },
      });
      grn = poGrns.find((g) => approvedGrnStatuses.has(String(g.status || '').toUpperCase())) || null;
      if (!saveAsDraft && !grn) {
        throw new ApiError(400, 'An approved Goods Receipt Note (GRN) is required before submitting an invoice.');
      }
    }

    let deliveryChallan = null;
    if (deliveryChallanId) {
      deliveryChallan = await prisma.deliveryChallan.findFirst({
        where: { id: deliveryChallanId, purchase_order_id: purchaseOrderId, deleted_at: null },
      });
      if (!deliveryChallan) {
        throw new ApiError(400, 'Selected Delivery Challan does not belong to this Purchase Order or is not available.');
      }
    } else {
      deliveryChallan = await prisma.deliveryChallan.findFirst({
        where: { purchase_order_id: purchaseOrderId, deleted_at: null },
        orderBy: { created_at: 'desc' },
      });
    }

    return { purchaseOrder, vendor, vendorId, grn, deliveryChallan };
  }

  async _assertNoDuplicateInvoiceForPoOrGrn({ purchaseOrderId, grnId, vendorId, invoiceNumber, excludeInvoiceId = null }) {
    if (invoiceNumber) {
      const dupNumber = await prisma.invoice.findFirst({
        where: {
          invoice_number: { equals: invoiceNumber.trim(), mode: 'insensitive' },
          deleted_at: null,
          ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
        },
        select: { id: true, invoice_number: true, vendor_id: true },
      });
      if (dupNumber) {
        throw new ApiError(409, 'Duplicate invoice detected: invoice number ' + dupNumber.invoice_number + ' already exists.');
      }
    }

    const activePoInvoices = await prisma.invoice.findMany({
      where: {
        purchase_order_id: purchaseOrderId,
        deleted_at: null,
        status: { notIn: [INVOICE_STATUS.CANCELLED, INVOICE_STATUS.REJECTED] },
        ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
      },
      include: {
        three_way_matches: { orderBy: { created_at: 'desc' }, take: 1, select: { grn_id: true } },
      },
    });

    if (activePoInvoices.length > 0) {
      if (grnId) {
        const duplicateGrnInv = activePoInvoices.find((inv) => {
          const matchedGrnId = inv.three_way_matches?.[0]?.grn_id || safeJson(inv.tax_summary, {})?.grnId;
          return matchedGrnId === grnId;
        });
        if (duplicateGrnInv) {
          throw new ApiError(409, 'An active invoice (' + duplicateGrnInv.invoice_number + ') already exists for this Receipt Document (GRN).');
        }
      } else {
        throw new ApiError(409, 'An invoice (' + activePoInvoices[0].invoice_number + ') already exists for this Purchase Order.');
      }
    }
  }

  async createInvoice(payload, user, req = null) {
    const isOcrFlow = payload.invoiceCreationMethod === 'OCR';
    const saveAsDraft = Boolean(payload.saveAsDraft || payload.status === INVOICE_STATUS.DRAFT);
    invoiceLog('Create request received', {
      invoiceCreationMethod: payload.invoiceCreationMethod || 'MANUAL',
      saveAsDraft,
      purchaseOrderId: payload.purchaseOrderId || null,
      vendorId: payload.vendorId || null,
      grnId: payload.grnId || null,
      deliveryChallanId: payload.deliveryChallanId || null,
      itemCount: Array.isArray(payload.lineItems) ? payload.lineItems.length : 0,
      amount: payload.amount ?? null,
    });

    const hasUploadedInvoiceFile = Boolean(req?.files?.invoiceFile?.[0] || req?.file);
    const ocrContext = isOcrFlow ? await loadSavedOcrContext({ ...payload, hasUploadedInvoiceFile }, user) : null;
    const effectivePurchaseOrderId = isOcrFlow
      ? payload.purchaseOrderId || ocrContext.matched_purchase_order_id || ocrContext.document_purchase_order_id
      : payload.purchaseOrderId;

    if (!effectivePurchaseOrderId) {
      throw new ApiError(400, isOcrFlow
        ? 'Select an approved Purchase Order before creating the OCR invoice.'
        : 'Purchase Order is required for PO-based invoices.');
    }

    const { purchaseOrder, vendor, vendorId, grn, deliveryChallan } = await this._resolvePoGrnAndDc({
      purchaseOrderId: effectivePurchaseOrderId,
      vendorIdParam: payload.vendorId || (!payload.purchaseOrderId ? (ocrContext?.document_vendor_id || ocrContext?.matched_vendor_id) : undefined),
      grnId: payload.grnId || ocrContext?.selected_grn_id,
      deliveryChallanId: payload.deliveryChallanId || ocrContext?.selected_delivery_challan_id,
      saveAsDraft,
    });

    const explicitVendorCode = String(payload.vendorCode || '').trim();
    if (explicitVendorCode && vendor.vendor_code && explicitVendorCode.toUpperCase() !== String(vendor.vendor_code).trim().toUpperCase()) {
      throw new ApiError(400, 'Selected Vendor Code ' + explicitVendorCode + ' does not match Vendor Master code ' + vendor.vendor_code + '.');
    }

    const effectiveInvoiceDate = isOcrFlow ? ocrContext.invoiceDate : (payload.invoiceDate || new Date().toISOString().split('T')[0]);
    const effectiveDueDate = isOcrFlow ? ocrContext.dueDate : payload.dueDate;
    if (!saveAsDraft) {
      validateDateValue(effectiveInvoiceDate, 'Invoice Date');
      validateDateValue(effectiveDueDate, 'Due Date');
    }

    const effectiveInvoiceNumber = isOcrFlow ? ocrContext.invoiceNumber : payload.invoiceNumber;
    await this._assertNoDuplicateInvoiceForPoOrGrn({
      purchaseOrderId: effectivePurchaseOrderId,
      grnId: grn?.id || null,
      vendorId,
      invoiceNumber: effectiveInvoiceNumber,
    });

    const submittedLineItems = isOcrFlow ? ocrContext.lineItems : (Array.isArray(payload.lineItems) ? payload.lineItems : []);
    const verifiedLineItems = submittedLineItems.map(normalizeInvoiceItemForMatching);
    const baseTaxSummary = safeJson(isOcrFlow ? ocrContext.taxSummary : payload.taxSummary, {}) || {};
    const computedGrandTotal = isOcrFlow
      ? Number(ocrContext.amount)
      : payload.amount !== undefined && payload.amount !== null && !isNaN(Number(payload.amount)) && Number(payload.amount) > 0
        ? Number(payload.amount)
        : Number(baseTaxSummary.grandTotal || purchaseOrder.amount || 0);
    const amount = computedGrandTotal;

    const verifiedTaxSummary = {
      ...baseTaxSummary,
      ...(grn ? { grnId: grn.id, grnNumber: grn.grn_number } : {}),
      department: baseTaxSummary.department || purchaseOrder.department || purchaseOrder.product_request?.department || null,
      paymentTerms: payload.paymentTerms || baseTaxSummary.paymentTerms || purchaseOrder.payment_terms || vendor.payment_terms || null,
      grandTotal: amount,
      total: amount,
      invoiceTotal: amount,
    };

    const requiredApprovalRole = getRequiredInvoiceApprovalRole(amount);
    const initialStatus = saveAsDraft ? INVOICE_STATUS.DRAFT : INVOICE_STATUS.PENDING_THREE_WAY_MATCH;
    const currentApprovalLevel = null;

    let createdInvoice = null;
    try {
      createdInvoice = await invoiceRepository.transaction(async (tx) => {
        const invoiceNum = effectiveInvoiceNumber?.trim() || await this._generateUniqueInvoiceNumber(tx);
        const invoiceFile = req?.files?.invoiceFile?.[0] || req?.file || null;
        const resolvedSource = payload.invoiceSource || (isOcrFlow ? 'UPLOADED_PDF' : 'MANUAL_ENTRY');
        const preservedOcrFile = !invoiceFile && isOcrFlow && ocrContext?.file_reference
          ? {
              originalname: ocrContext.original_file_name || 'Uploaded Invoice.pdf',
              filename: ocrContext.stored_file_name || ocrContext.file_reference.split('/').pop(),
              url: ocrContext.file_reference,
              mimetype: ocrContext.mime_type || ocrContext.file_type || 'application/pdf',
              size: ocrContext.file_size ? Number(ocrContext.file_size) : null,
            }
          : null;
        const activeAttachmentFile = invoiceFile
          ? {
              originalname: invoiceFile.originalname,
              filename: invoiceFile.filename,
              url: '/uploads/invoices/' + invoiceFile.filename,
              mimetype: invoiceFile.mimetype,
              size: invoiceFile.size,
            }
          : preservedOcrFile;

        await this._assertNoDuplicateInvoiceForPoOrGrn({
          purchaseOrderId: effectivePurchaseOrderId,
          grnId: grn?.id || null,
          vendorId,
          invoiceNumber: invoiceNum,
        });

        if (!saveAsDraft) {
          const invoiceValidationErrors = validateInvoiceItemsAndTotals({
            lineItems: verifiedLineItems,
            taxSummary: verifiedTaxSummary,
            amount,
            strictTotalMatch: true,
          });
          if (invoiceValidationErrors.length) {
            throw new ApiError(400, invoiceValidationErrors.join(' '));
          }
        }

        const finalOcrInvoiceDraft = isOcrFlow
          ? {
              ...(ocrContext.invoiceDraft || {}),
              header: {
                ...(ocrContext.invoiceDraft?.header || {}),
                invoiceNumber: invoiceNum,
                invoiceDate: effectiveInvoiceDate || null,
                dueDate: effectiveDueDate || null,
                currency: ocrContext.currency || purchaseOrder.currency || 'INR',
                paymentTerms: verifiedTaxSummary.paymentTerms || null,
              },
              references: {
                ...(ocrContext.invoiceDraft?.references || {}),
                poNumber: purchaseOrder.po_number,
                grnNumber: grn?.grn_number || null,
                deliveryChallanNumber: deliveryChallan?.delivery_challan_number || null,
              },
              lineItems: verifiedLineItems,
              totals: verifiedTaxSummary,
            }
          : null;

        const invoice = await tx.invoice.create({
          data: {
            invoice_number:          invoiceNum,
            vendor_id:               vendorId,
            purchase_order_id:       effectivePurchaseOrderId,
            created_by_id:           user.id,
            updated_by_id:           user.id,
            amount,
            currency:                (isOcrFlow ? ocrContext.currency : payload.currency) || purchaseOrder.currency || 'INR',
            status:                  initialStatus,
            required_approval_role:  requiredApprovalRole,
            current_approval_level:  currentApprovalLevel,
            three_way_match_status:  saveAsDraft ? 'NOT_STARTED' : THREE_WAY_MATCH_STATUS.PENDING,
            admin_review_status:     saveAsDraft ? null : ADMIN_REVIEW_STATUS.PENDING,
            invoice_date:            effectiveInvoiceDate ? new Date(effectiveInvoiceDate) : new Date(),
            due_date:                effectiveDueDate ? new Date(effectiveDueDate) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            description:             payload.description || payload.remarks || null,
            invoice_total:           amount,
            paid_amount:             0.00,
            remaining_amount:        amount,
            payment_status:          'UNPAID',
            line_items:              verifiedLineItems,
            tax_summary:             verifiedTaxSummary,
            invoice_creation_method: payload.invoiceCreationMethod || 'MANUAL',
            invoice_source:          resolvedSource,
            invoice_category:        payload.invoiceCategory || 'TAX_INVOICE',
            ocr_status:              payload.invoiceCreationMethod === 'OCR' ? invoiceOcrStatus(payload.ocrStatus || 'PARTIAL_DATA') : 'NOT_STARTED',
            ocr_confidence:          payload.invoiceCreationMethod === 'OCR' ? Number(ocrContext.ocr_confidence || payload.ocrConfidence || 0) : null,
            ocr_extracted_data:      isOcrFlow ? { documentId: ocrContext.document_id, invoiceDraft: finalOcrInvoiceDraft } : null,
            file_url:                activeAttachmentFile?.url || null,
            file_name:               activeAttachmentFile?.originalname || null,
            file_mime:               activeAttachmentFile?.mimetype || null,
            file_size:               activeAttachmentFile?.size || null,
          },
          include: { vendor: true, purchase_order: true },
        });

        if (activeAttachmentFile) {
          await tx.invoiceAttachment.create({
            data: {
              invoice_id: invoice.id,
              purchase_order_id: effectivePurchaseOrderId,
              vendor_id: vendorId,
              invoice_creation_method: payload.invoiceCreationMethod || 'MANUAL',
              invoice_category: payload.invoiceCategory || 'TAX_INVOICE',
              invoice_source: resolvedSource,
              attachment_type: 'INVOICE',
              original_file_name: activeAttachmentFile.originalname,
              stored_file_name: activeAttachmentFile.filename,
              file_url: activeAttachmentFile.url,
              file_type: activeAttachmentFile.mimetype,
              file_size: activeAttachmentFile.size,
              uploaded_by_id: user.id,
            },
          });
        }

        if (isOcrFlow && ocrContext?.document_id) {
          await tx.$executeRawUnsafe(
            'UPDATE ocr_documents SET invoice_id = $1, purchase_order_id = $2, vendor_id = $3, updated_at = NOW() WHERE id = $4 AND deleted_at IS NULL',
            invoice.id,
            effectivePurchaseOrderId,
            vendorId,
            ocrContext.document_id,
          );
        }

        await writeAuditLog(tx, {
          entityId:   invoice.id,
          action:     saveAsDraft ? 'draft_created' : 'created',
          fromStatus: null,
          toStatus:   saveAsDraft ? INVOICE_STATUS.DRAFT : INVOICE_STATUS.SUBMITTED,
          userId:     user.id,
          remarks:    (saveAsDraft ? 'Invoice draft saved' : 'Invoice created and submitted') + ' for PO ' + purchaseOrder.po_number + (grn ? ' and GRN ' + grn.grn_number : '') + '.',
          req,
        });

        if (!saveAsDraft) {
          await writeAuditLog(tx, {
            entityId:   invoice.id,
            action:     'submitted_for_matching',
            fromStatus: INVOICE_STATUS.SUBMITTED,
            toStatus:   INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
            userId:     user.id,
            remarks:    'Submitted to Three-Way Matching (' + (grn?.grn_number || 'PO ' + purchaseOrder.po_number) + ').',
            req,
          });
        }

        return invoice;
      });
    } catch (error) {
      console.error('[InvoiceService] Invoice creation rolled back', {
        invoiceCreationMethod: payload.invoiceCreationMethod || 'MANUAL',
        purchaseOrderId: effectivePurchaseOrderId || null,
        vendorId: vendorId || null,
        reason: error?.message || 'Unknown invoice creation error',
      });
      throw error;
    }

    if (!saveAsDraft) {
      try {
        await matchingService.startMatching(
          createdInvoice.id,
          grn?.id || null,
          user,
          req,
          deliveryChallan?.id || null,
        );
      } catch (matchErr) {
        console.warn('[InvoiceService] Automatic 3-way matching note:', matchErr?.message);
      }
    }

    const completeInvoice = await invoiceRepository.findById(createdInvoice.id);
    return buildInvoiceDetailPayload(completeInvoice);
  }

  async updateInvoice(id, payload, user, req = null) {
    const existing = await invoiceRepository.findById(id);
    if (!existing) throw new ApiError(404, 'Invoice not found.');
    if (existing.deleted_at) throw new ApiError(400, 'Cannot edit a deleted invoice.');

    if (user.role !== ROLES.SUPER_ADMIN && existing.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only edit invoices you created.');
    }

    const editableStatuses = new Set([
      INVOICE_STATUS.DRAFT,
      INVOICE_STATUS.ON_HOLD,
      INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
      INVOICE_STATUS.PENDING_ADMIN_REVIEW,
    ]);
    const currentStatus = String(existing.status || '').toUpperCase();
    const matchReviewStatus = String(existing.three_way_matches?.[0]?.admin_review_status || existing.admin_review_status || '').toUpperCase();
    const hasApprovalAction = Boolean(existing.team_lead_approver_id || existing.manager_approver_id || existing.finance_head_approver_id);
    const hasPayments = Array.isArray(existing.payments) && existing.payments.length > 0;
    if (
      !editableStatuses.has(currentStatus) ||
      hasApprovalAction ||
      hasPayments ||
      (currentStatus === INVOICE_STATUS.PENDING_ADMIN_REVIEW && matchReviewStatus === 'APPROVED')
    ) {
      throw new ApiError(400, 'Invoice cannot be edited after finance verification or approval has progressed.');
    }

    const saveAsDraft = currentStatus === INVOICE_STATUS.DRAFT
      ? Boolean(payload.saveAsDraft !== false && payload.saveAsDraft !== 'false')
      : Boolean(payload.saveAsDraft === true || payload.saveAsDraft === 'true');

    const effectivePurchaseOrderId = payload.purchaseOrderId || existing.purchase_order_id;
    const existingSummary = safeJson(existing.tax_summary, {}) || {};
    const { purchaseOrder, vendorId, grn, deliveryChallan } = await this._resolvePoGrnAndDc({
      purchaseOrderId: effectivePurchaseOrderId,
      vendorIdParam: payload.vendorId || existing.vendor_id,
      grnId: payload.grnId || existingSummary.grnId || existing.three_way_matches?.[0]?.grn_id,
      deliveryChallanId: payload.deliveryChallanId || existing.three_way_matches?.[0]?.delivery_challan_id,
      saveAsDraft,
    });

    const effectiveInvoiceNumber = payload.invoiceNumber?.trim() || existing.invoice_number;
    await this._assertNoDuplicateInvoiceForPoOrGrn({
      purchaseOrderId: effectivePurchaseOrderId,
      grnId: grn?.id || null,
      vendorId,
      invoiceNumber: effectiveInvoiceNumber,
      excludeInvoiceId: id,
    });

    const rawLineItems = Array.isArray(payload.lineItems) ? payload.lineItems : (Array.isArray(existing.line_items) ? existing.line_items : []);
    const verifiedLineItems = rawLineItems.map(normalizeInvoiceItemForMatching);
    const incomingSummary = safeJson(payload.taxSummary, {}) || {};
    const amount = payload.amount !== undefined && payload.amount !== null && !isNaN(Number(payload.amount)) && Number(payload.amount) > 0
      ? Number(payload.amount)
      : Number(incomingSummary.grandTotal || existing.invoice_total || existing.amount || 0);

    const mergedTaxSummary = {
      ...existingSummary,
      ...incomingSummary,
      ...(grn ? { grnId: grn.id, grnNumber: grn.grn_number } : {}),
      department: incomingSummary.department || existingSummary.department || purchaseOrder.department || purchaseOrder.product_request?.department || null,
      paymentTerms: payload.paymentTerms || incomingSummary.paymentTerms || existingSummary.paymentTerms || purchaseOrder.payment_terms || null,
      grandTotal: amount,
      total: amount,
      invoiceTotal: amount,
    };

    const effectiveInvoiceDate = payload.invoiceDate || existing.invoice_date;
    const effectiveDueDate = payload.dueDate || existing.due_date;
    if (!saveAsDraft) {
      validateDateValue(effectiveInvoiceDate, 'Invoice Date');
      validateDateValue(effectiveDueDate, 'Due Date');
      const errors = validateInvoiceItemsAndTotals({
        lineItems: verifiedLineItems,
        taxSummary: mergedTaxSummary,
        amount,
        strictTotalMatch: true,
      });
      if (errors.length) {
        throw new ApiError(400, errors.join(' '));
      }
    }

    const invoiceFile = req?.files?.invoiceFile?.[0] || req?.file || null;
    const targetStatus = saveAsDraft ? INVOICE_STATUS.DRAFT : INVOICE_STATUS.PENDING_THREE_WAY_MATCH;
    const existingOcrData = safeJson(existing.ocr_extracted_data, {}) || {};
    const linkedOcrDocumentId = payload.ocrDocumentId || existingOcrData.documentId || null;
    if (existing.invoice_creation_method === 'OCR') {
      if (!linkedOcrDocumentId) {
        throw new ApiError(400, 'Saved OCR document reference is required to update or submit an OCR invoice.');
      }
      const ocrDocRows = await prisma.$queryRawUnsafe(
        'SELECT id, processing_status, ocr_status, file_reference, invoice_id FROM ocr_documents WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
        linkedOcrDocumentId,
      );
      const ocrDoc = ocrDocRows?.[0];
      if (!ocrDoc) {
        throw new ApiError(404, 'Linked OCR document was not found.');
      }
      if (ocrDoc.invoice_id && ocrDoc.invoice_id !== id) {
        throw new ApiError(409, 'This OCR document is already linked to another invoice.');
      }
      if (['FAILED', 'NOT_STARTED'].includes(ocrDoc.processing_status)) {
        throw new ApiError(400, `Linked OCR document cannot be submitted in status ${ocrDoc.processing_status}.`);
      }
    }

    const updated = await invoiceRepository.transaction(async (tx) => {
      const saved = await tx.invoice.update({
        where: { id },
        data: {
          invoice_number:         effectiveInvoiceNumber,
          purchase_order_id:      effectivePurchaseOrderId,
          vendor_id:              vendorId,
          amount,
          invoice_total:          amount,
          remaining_amount:       Math.max(0, amount - Number(existing.paid_amount || 0)),
          currency:               payload.currency || existing.currency || 'INR',
          invoice_category:       payload.invoiceCategory || existing.invoice_category || 'TAX_INVOICE',
          invoice_date:           effectiveInvoiceDate ? new Date(effectiveInvoiceDate) : existing.invoice_date,
          due_date:               effectiveDueDate ? new Date(effectiveDueDate) : existing.due_date,
          description:            payload.description ?? payload.remarks ?? existing.description,
          line_items:             verifiedLineItems,
          tax_summary:            mergedTaxSummary,
          required_approval_role: getRequiredInvoiceApprovalRole(amount),
          status:                 targetStatus,
          three_way_match_status: saveAsDraft ? 'NOT_STARTED' : THREE_WAY_MATCH_STATUS.PENDING,
          admin_review_status:    saveAsDraft ? null : ADMIN_REVIEW_STATUS.PENDING,
          updated_by_id:          user.id,
          ...(invoiceFile ? {
            file_url: '/uploads/invoices/' + invoiceFile.filename,
            file_name: invoiceFile.originalname,
            file_mime: invoiceFile.mimetype,
            file_size: invoiceFile.size,
          } : {}),
        },
        include: { vendor: true, purchase_order: true },
      });

      if (invoiceFile) {
        await tx.invoiceAttachment.create({
          data: {
            invoice_id: id,
            purchase_order_id: effectivePurchaseOrderId,
            vendor_id: vendorId,
            invoice_creation_method: existing.invoice_creation_method || 'MANUAL',
            invoice_category: payload.invoiceCategory || existing.invoice_category || 'TAX_INVOICE',
            invoice_source: 'UPLOADED_PDF',
            attachment_type: 'INVOICE',
            original_file_name: invoiceFile.originalname,
            stored_file_name: invoiceFile.filename,
            file_url: '/uploads/invoices/' + invoiceFile.filename,
            file_type: invoiceFile.mimetype,
            file_size: invoiceFile.size,
            uploaded_by_id: user.id,
          },
        });
      }

      if (existing.invoice_creation_method === 'OCR' && linkedOcrDocumentId) {
        await tx.$executeRawUnsafe(
          'UPDATE ocr_documents SET invoice_id = $1, purchase_order_id = $2, vendor_id = $3, updated_at = NOW() WHERE id = $4 AND deleted_at IS NULL',
          id,
          effectivePurchaseOrderId,
          vendorId,
          linkedOcrDocumentId,
        );
      }

      await writeAuditLog(tx, {
        entityId:   id,
        action:     saveAsDraft ? 'draft_updated' : 'submitted',
        fromStatus: existing.status,
        toStatus:   targetStatus,
        userId:     user.id,
        remarks:    payload.reason || (saveAsDraft ? 'Invoice draft updated.' : 'Invoice updated and submitted for Three-Way Matching.'),
        req,
      });

      return saved;
    });

    if (!saveAsDraft) {
      try {
        const latestMatchId = existing.three_way_matches?.[0]?.id;
        if (latestMatchId) {
          await matchingService.recalculateMatching(
            latestMatchId,
            grn?.id || null,
            user,
            req,
            deliveryChallan?.id || null,
          );
        } else {
          await matchingService.startMatching(
            updated.id,
            grn?.id || null,
            user,
            req,
            deliveryChallan?.id || null,
          );
        }
      } catch (matchErr) {
        console.warn('[InvoiceService] Update 3-way matching note:', matchErr?.message);
      }
    }

    const completeInvoice = await invoiceRepository.findById(id);
    return buildInvoiceDetailPayload(completeInvoice);
  }

  async submitInvoice(id, user, req = null) {
    const existing = await invoiceRepository.findById(id);
    if (!existing) throw new ApiError(404, 'Invoice not found.');
    if (existing.deleted_at) throw new ApiError(400, 'Cannot submit a deleted invoice.');
    if (user.role !== ROLES.SUPER_ADMIN && existing.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only submit invoices you created.');
    }

    const currentStatus = String(existing.status || '').toUpperCase();
    if (![INVOICE_STATUS.DRAFT, INVOICE_STATUS.ON_HOLD, INVOICE_STATUS.PENDING_THREE_WAY_MATCH].includes(currentStatus)) {
      throw new ApiError(400, 'Invoice in status ' + existing.status + ' cannot be submitted.');
    }

    const existingSummary = safeJson(existing.tax_summary, {}) || {};
    const { grn, deliveryChallan } = await this._resolvePoGrnAndDc({
      purchaseOrderId: existing.purchase_order_id,
      vendorIdParam: existing.vendor_id,
      grnId: existingSummary.grnId || existing.three_way_matches?.[0]?.grn_id,
      deliveryChallanId: existing.three_way_matches?.[0]?.delivery_challan_id,
      saveAsDraft: false,
    });

    await this._assertNoDuplicateInvoiceForPoOrGrn({
      purchaseOrderId: existing.purchase_order_id,
      grnId: grn?.id || null,
      vendorId: existing.vendor_id,
      invoiceNumber: existing.invoice_number,
      excludeInvoiceId: id,
    });

    validateDateValue(existing.invoice_date, 'Invoice Date');
    validateDateValue(existing.due_date, 'Due Date');

    const lineItems = (Array.isArray(existing.line_items) ? existing.line_items : []).map(normalizeInvoiceItemForMatching);
    const amount = Number(existing.invoice_total || existing.amount || 0);
    const validationErrors = validateInvoiceItemsAndTotals({
      lineItems,
      taxSummary: existingSummary,
      amount,
      strictTotalMatch: true,
    });
    if (validationErrors.length) {
      throw new ApiError(400, validationErrors.join(' '));
    }

    await invoiceRepository.transaction(async (tx) => {
      await tx.invoice.update({
        where: { id },
        data: {
          status: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
          three_way_match_status: THREE_WAY_MATCH_STATUS.PENDING,
          admin_review_status: ADMIN_REVIEW_STATUS.PENDING,
          required_approval_role: getRequiredInvoiceApprovalRole(amount),
          current_approval_level: null,
          updated_by_id: user.id,
          tax_summary: {
            ...existingSummary,
            ...(grn ? { grnId: grn.id, grnNumber: grn.grn_number } : {}),
          },
        },
      });

      await writeAuditLog(tx, {
        entityId: id,
        action: 'submitted',
        fromStatus: existing.status,
        toStatus: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
        userId: user.id,
        remarks: 'Invoice submitted to Three-Way Matching.',
        req,
      });
    });

    const latestMatchId = existing.three_way_matches?.[0]?.id;
    if (latestMatchId) {
      await matchingService.recalculateMatching(latestMatchId, grn?.id || null, user, req, deliveryChallan?.id || null);
    } else {
      await matchingService.startMatching(id, grn?.id || null, user, req, deliveryChallan?.id || null);
    }

    const completeInvoice = await invoiceRepository.findById(id);
    return buildInvoiceDetailPayload(completeInvoice);
  }

  async holdInvoice(id, user, remarks, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot hold a deleted invoice.');
    if (![ROLES.FINANCE_HEAD, ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'You do not have permission to put this invoice on hold.');
    }
    if (!String(remarks || '').trim()) {
      throw new ApiError(400, 'Hold remarks are required.');
    }

    const currentStatus = invoice.status;
    if (!isValidStatusTransition(currentStatus, INVOICE_STATUS.ON_HOLD)) {
      throw new ApiError(400, 'Cannot place invoice on hold from status ' + currentStatus + '.');
    }

    const resultInvoice = await invoiceRepository.transaction(async (tx) => {
      const updated = await tx.invoice.update({
        where: { id },
        data: {
          status: INVOICE_STATUS.ON_HOLD,
          matching_remarks: remarks.trim(),
          admin_remarks: user.role === ROLES.FINANCE_HEAD || user.role === ROLES.SUPER_ADMIN ? remarks.trim() : invoice.admin_remarks,
          updated_by_id: user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId: id,
        action: 'on_hold',
        fromStatus: currentStatus,
        toStatus: INVOICE_STATUS.ON_HOLD,
        userId: user.id,
        remarks: 'Placed on hold by ' + user.role + ': ' + remarks.trim(),
        req,
      });

      return updated;
    });

    const actor = ((user.first_name || '') + ' ' + (user.last_name || '')).trim() || user.role;
    notificationService.notifyInvoiceStatusChange(resultInvoice, INVOICE_STATUS.ON_HOLD, actor).catch(() => {});
    return buildInvoiceDetailPayload(await invoiceRepository.findById(id));
  }

  // ────────────────────────────────────────────────────────────────────────────
  // GET APPROVED PURCHASE ORDERS FOR INVOICE SELECTION
  // ────────────────────────────────────────────────────────────────────────────
  async getApprovedPurchaseOrdersForInvoice(query, user) {
    const search = (query.search || '').trim();
    const limit = Number(query.limit || 25);

    const where = {
      deleted_at: null,
      ...(query.vendorId && { vendor_id: query.vendorId }),
      status: {
        in: ['created', 'approved', 'APPROVED', 'partially_received', 'received', 'issued', 'COMPLETED'],
      },
      ...(search && {
        OR: [
          { po_number: { contains: search, mode: 'insensitive' } },
          { vendor: { name: { contains: search, mode: 'insensitive' } } },
          { vendor: { vendor_code: { contains: search, mode: 'insensitive' } } },
          { vendor: { gst_number: { contains: search, mode: 'insensitive' } } },
          { vendor: { tax_id: { contains: search, mode: 'insensitive' } } },
        ],
      }),
    };

    const { purchaseOrders } = await purchaseOrderRepository.findAll({
      where,
      take: limit,
    });

    return purchaseOrders;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // LIST INVOICES
  // ────────────────────────────────────────────────────────────────────────────
  async listInvoices(query, user) {
    const page  = Number(query.page  || 1);
    const limit = Number(query.limit || 10);

    const where = {
      deleted_at: null, // Always exclude soft-deleted invoices
      ...(query.vendorId          && { vendor_id:             query.vendorId }),
      ...(query.purchaseOrderId   && { purchase_order_id:     query.purchaseOrderId }),
      ...(query.requiredApprovalRole && { required_approval_role: query.requiredApprovalRole }),
      ...(query.paymentStatus     && { payment_status:        query.paymentStatus }),
      ...(query.createdById       && { created_by_id:         query.createdById }),
    };

    if (query.eligibleForPayment === 'true' || query.eligibleForPayment === true) {
      where.status = INVOICE_STATUS.APPROVED;
      where.three_way_match_status = THREE_WAY_MATCH_STATUS.MATCHED;
      where.payment_status = { not: 'PAID' };
      where.remaining_amount = { gt: 0 };
      where.payment_approvals = {
        some: {
          status: 'APPROVED',
        }
      };
    } else if (query.status) {
      where.status = query.status;
    }

    if (query.currentApprovalLevel) {
      where.current_approval_level = query.currentApprovalLevel;
    }

    if (query.search && typeof query.search === 'string' && query.search.trim()) {
      const s = query.search.trim();
      where.OR = [
        { invoice_number: { contains: s, mode: 'insensitive' } },
        { purchase_order: { po_number: { contains: s, mode: 'insensitive' } } },
        { vendor: { name: { contains: s, mode: 'insensitive' } } },
        { vendor: { vendor_code: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const result = await invoiceRepository.findAll({
      where,
      skip:  (page - 1) * limit,
      take:  limit,
    });

    return {
      invoices:    result.invoices,
      total:       result.total,
      page,
      limit,
      totalPages:  Math.ceil(result.total / limit),
    };
  }


  // ────────────────────────────────────────────────────────────────────────────
  // GET INVOICE BY ID
  // ────────────────────────────────────────────────────────────────────────────
  async getInvoiceById(id, user) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at && user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.FINANCE_HEAD) {
      throw new ApiError(404, 'Invoice not found.');
    }
    return buildInvoiceDetailPayload(invoice);
  }


  // ────────────────────────────────────────────────────────────────────────────
  // APPROVE INVOICE (Team Lead / Manager / Finance Head)
  // Routes through the 3-level approval hierarchy
  // ────────────────────────────────────────────────────────────────────────────
  async approveInvoice(id, user, remarks, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot approve a deleted invoice.');

    const currentLevel = invoice.current_approval_level
      || getCurrentApprovalLevel(invoice.status)
      || (String(invoice.status || '').toUpperCase() === INVOICE_STATUS.ON_HOLD
        ? getRequiredInvoiceApprovalRole(invoice.amount)
        : null);

    console.log("Invoice Status =", invoice.status);

    console.log("Current Level =", currentLevel);

    if (!currentLevel || !['TEAM_LEAD', 'MANAGER', 'FINANCE_HEAD'].includes(currentLevel)) {
      throw new ApiError(400, 'This invoice is not in a state that requires role-level approval.');
    }

    // Role gating
    if (currentLevel === 'TEAM_LEAD'    && user.role !== ROLES.TEAM_LEAD)    throw new ApiError(403, 'Only Team Leads can approve at this level.');
    if (currentLevel === 'MANAGER'      && user.role !== ROLES.MANAGER)      throw new ApiError(403, 'Only Managers can approve at this level.');
    if (currentLevel === 'FINANCE_HEAD' && user.role !== ROLES.FINANCE_HEAD) throw new ApiError(403, 'Only Finance Heads can approve at this level.');

    // Duplicate approval safety
    if (currentLevel === 'TEAM_LEAD'    && invoice.team_lead_approver_id)    throw new ApiError(400, 'Invoice has already been approved at Team Lead level.');
    if (currentLevel === 'MANAGER'      && invoice.manager_approver_id)      throw new ApiError(400, 'Invoice has already been approved at Manager level.');
    if (currentLevel === 'FINANCE_HEAD' && invoice.finance_head_approver_id) throw new ApiError(400, 'Invoice has already been approved at Finance Head level.');

    const currentStatus = invoice.status;
    const normalizedCurrentStatus = currentStatus === INVOICE_STATUS.PENDING_THREE_WAY_MATCH
      ? (currentLevel === 'MANAGER'
          ? INVOICE_STATUS.PENDING_MANAGER
          : currentLevel === 'FINANCE_HEAD'
            ? INVOICE_STATUS.PENDING_FINANCE_HEAD
            : INVOICE_STATUS.PENDING_TEAM_LEAD)
      : currentStatus;

    const payableAmount = Number(invoice.invoice_total || invoice.amount || 0);
    let nextStatus;
    if (currentLevel === 'TEAM_LEAD') {
      nextStatus = payableAmount <= INVOICE_APPROVAL_LIMITS.TEAM_LEAD_MAX ? INVOICE_STATUS.APPROVED : INVOICE_STATUS.PENDING_MANAGER;
    } else if (currentLevel === 'MANAGER') {
      nextStatus = payableAmount <= INVOICE_APPROVAL_LIMITS.FINANCE_HEAD_MIN ? INVOICE_STATUS.APPROVED : INVOICE_STATUS.PENDING_FINANCE_HEAD;
    } else {
      nextStatus = INVOICE_STATUS.APPROVED;
    }

    if (!isValidStatusTransition(normalizedCurrentStatus, nextStatus)) {
      throw new ApiError(400, `Invalid workflow transition: ${normalizedCurrentStatus} → ${nextStatus}`);
    }

    const now        = new Date();
    const updateData = { status: nextStatus, updated_by_id: user.id };

    if (currentLevel === 'TEAM_LEAD') {
      updateData.team_lead_approver_id  = user.id;
      updateData.team_lead_approved_at  = now;
      updateData.team_lead_remarks      = remarks || '';
      updateData.current_approval_level = nextStatus === INVOICE_STATUS.APPROVED ? null : 'MANAGER';
    } else if (currentLevel === 'MANAGER') {
      updateData.manager_approver_id    = user.id;
      updateData.manager_approved_at    = now;
      updateData.manager_remarks        = remarks || '';
      updateData.current_approval_level = nextStatus === INVOICE_STATUS.APPROVED ? null : 'FINANCE_HEAD';
    } else if (currentLevel === 'FINANCE_HEAD') {
      updateData.finance_head_approver_id  = user.id;
      updateData.finance_head_approved_at  = now;
      updateData.finance_head_remarks      = remarks || '';
      updateData.current_approval_level    = null;
    }

    if (nextStatus === INVOICE_STATUS.APPROVED) {
      updateData.final_approved_at = now;
    }

    let createdApproval = null;
    let assignedApprover = null;

    const resultInvoice = await invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where:   { id },
        data:    updateData,
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'approved',
        fromStatus: currentStatus,
        toStatus:   nextStatus,
        userId:     user.id,
        remarks:    `Approved at ${currentLevel} level. Remarks: ${remarks || 'None'}`,
        req,
      });

      if (nextStatus === INVOICE_STATUS.APPROVED) {
        const paService = await getPaymentApprovalService();
        const approvalResult = await paService.createPaymentApprovalForInvoice(updatedInvoice, user, tx);
        createdApproval = approvalResult.approval;
        assignedApprover = approvalResult.approver;
      }

      return updatedInvoice;
    });

    const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
    if (nextStatus === INVOICE_STATUS.APPROVED) {
      notificationService.notifyInvoiceStatusChange(resultInvoice, INVOICE_STATUS.APPROVED, actorName).catch(() => {});
      if (createdApproval && assignedApprover) {
        const paService = await getPaymentApprovalService();
        paService.sendApprovalNotification(createdApproval, assignedApprover).catch(() => {});
      }
    } else {
      notificationService.notifyInvoiceNextLevel(resultInvoice, resultInvoice.current_approval_level).catch(() => {});
    }

    return resultInvoice;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // ADMIN REVIEW — Approve (after Three-Way Matching)
  // ────────────────────────────────────────────────────────────────────────────
  async adminApproveInvoice(id, user, remarks, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot review a deleted invoice.');

    if (invoice.status !== INVOICE_STATUS.PENDING_ADMIN_REVIEW) {
      throw new ApiError(400, 'Invoice is not pending Admin Review.');
    }

    if (![ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Admins can perform Admin Review.');
    }

    // Three-Way Match must have been completed before Admin can review
    if (invoice.three_way_match_status === THREE_WAY_MATCH_STATUS.PENDING) {
      throw new ApiError(400, 'Three-Way Matching must be completed before Admin Review.');
    }

    const currentStatus = invoice.status;
    const nextStatus    = INVOICE_STATUS.PENDING_TEAM_LEAD;
    const now           = new Date();

    return invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          status:                INVOICE_STATUS.PENDING_TEAM_LEAD,
          current_approval_level: 'TEAM_LEAD',
          admin_review_status:   ADMIN_REVIEW_STATUS.APPROVED,
          admin_reviewed_by_id:  user.id,
          admin_reviewed_at:     now,
          admin_remarks:         remarks || '',
          updated_by_id:         user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'admin_review_approved',
        fromStatus: currentStatus,
        toStatus:   nextStatus,
        userId:     user.id,
        remarks:    `Admin Review approved. Invoice forwarded to Team Lead. Remarks: ${remarks || 'None'}`,
        req,
      });

      // Notify Team Lead users
      notificationService.notifyInvoiceNextLevel(updatedInvoice, 'TEAM_LEAD').catch(() => {});

      return updatedInvoice;
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // ADMIN REVIEW — Reject (send back)
  // ────────────────────────────────────────────────────────────────────────────
  async adminRejectInvoice(id, user, remarks, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot review a deleted invoice.');

    if (invoice.status !== INVOICE_STATUS.PENDING_ADMIN_REVIEW) {
      throw new ApiError(400, 'Invoice is not pending Admin Review.');
    }

    if (![ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Admins can perform Admin Review.');
    }

    if (!remarks?.trim()) {
      throw new ApiError(400, 'Remarks are required when rejecting at Admin Review stage.');
    }

    const currentStatus = invoice.status;
    const now           = new Date();

    return invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          status:               INVOICE_STATUS.REJECTED,
          current_approval_level: null,
          admin_review_status:  ADMIN_REVIEW_STATUS.REJECTED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at:    now,
          admin_remarks:        remarks,
          rejected_by_id:       user.id,
          rejected_at:          now,
          rejection_reason:     remarks,
          updated_by_id:        user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'admin_review_rejected',
        fromStatus: currentStatus,
        toStatus:   INVOICE_STATUS.REJECTED,
        userId:     user.id,
        remarks:    `Admin Review rejected. Mismatch report returned. Remarks: ${remarks}`,
        req,
      });

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'Admin';
      notificationService.notifyInvoiceStatusChange(updatedInvoice, INVOICE_STATUS.REJECTED, actorName).catch(() => {});

      return updatedInvoice;
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // REJECT INVOICE (Team Lead / Manager / Finance Head)
  // ────────────────────────────────────────────────────────────────────────────
  async rejectInvoice(id, user, rejectionReason, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot reject a deleted invoice.');

    const currentLevel = invoice.current_approval_level
      || getCurrentApprovalLevel(invoice.status)
      || (String(invoice.status || '').toUpperCase() === INVOICE_STATUS.ON_HOLD
        ? getRequiredInvoiceApprovalRole(invoice.amount)
        : null);

    if (!currentLevel || !['TEAM_LEAD', 'MANAGER', 'FINANCE_HEAD'].includes(currentLevel)) {
      throw new ApiError(400, 'Only pending invoices can be rejected.');
    }

    if (currentLevel === 'TEAM_LEAD'    && user.role !== ROLES.TEAM_LEAD)    throw new ApiError(403, 'Only Team Leads can reject at this level.');
    if (currentLevel === 'MANAGER'      && user.role !== ROLES.MANAGER)      throw new ApiError(403, 'Only Managers can reject at this level.');
    if (currentLevel === 'FINANCE_HEAD' && user.role !== ROLES.FINANCE_HEAD) throw new ApiError(403, 'Only Finance Heads can reject at this level.');

    const currentStatus = invoice.status;
    const normalizedCurrentStatus = currentStatus === INVOICE_STATUS.PENDING_THREE_WAY_MATCH
      ? (currentLevel === 'MANAGER'
          ? INVOICE_STATUS.PENDING_MANAGER
          : currentLevel === 'FINANCE_HEAD'
            ? INVOICE_STATUS.PENDING_FINANCE_HEAD
            : INVOICE_STATUS.PENDING_TEAM_LEAD)
      : currentStatus;
    const nextStatus    = INVOICE_STATUS.REJECTED;

    if (!isValidStatusTransition(normalizedCurrentStatus, nextStatus)) {
      throw new ApiError(400, `Invalid workflow transition: ${normalizedCurrentStatus} → ${nextStatus}`);
    }

    const now = new Date();

    return invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          status:                INVOICE_STATUS.REJECTED,
          current_approval_level: null,
          rejected_by_id:        user.id,
          rejected_at:           now,
          rejection_reason:      rejectionReason,
          updated_by_id:         user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'rejected',
        fromStatus: currentStatus,
        toStatus:   nextStatus,
        userId:     user.id,
        remarks:    `Rejected at ${currentLevel} level. Reason: ${rejectionReason}`,
        req,
      });

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyInvoiceStatusChange(updatedInvoice, INVOICE_STATUS.REJECTED, actorName).catch(() => {});

      return updatedInvoice;
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // CANCEL INVOICE
  // ────────────────────────────────────────────────────────────────────────────
  async cancelInvoice(id, user, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot cancel a deleted invoice.');

    if (invoice.created_by_id !== user.id && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'You do not have permission to cancel this invoice.');
    }

    const currentStatus = invoice.status;
    const nextStatus    = INVOICE_STATUS.CANCELLED;

    if (!isValidStatusTransition(currentStatus, nextStatus)) {
      throw new ApiError(400, `Cannot cancel invoice in ${currentStatus} status.`);
    }

    const now = new Date();

    return invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          status:                INVOICE_STATUS.CANCELLED,
          current_approval_level: null,
          cancelled_at:          now,
          updated_by_id:         user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'cancelled',
        fromStatus: currentStatus,
        toStatus:   nextStatus,
        userId:     user.id,
        remarks:    'Invoice cancelled.',
        req,
      });

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyInvoiceStatusChange(updatedInvoice, INVOICE_STATUS.CANCELLED, actorName).catch(() => {});

      return updatedInvoice;
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // SOFT DELETE INVOICE
  // Every role can delete based on permissions defined in routes
  // ────────────────────────────────────────────────────────────────────────────
  async softDeleteInvoice(id, user, deleteReason, req = null) {
    const invoice = await invoiceRepository.findById(id);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Invoice has already been deleted.');

    // Role-based delete permissions
    const canDelete = (
      user.role === ROLES.SUPER_ADMIN ||
      user.role === ROLES.FINANCE_HEAD ||
      (user.role === ROLES.CASE_MANAGER && invoice.created_by_id === user.id) ||
      (user.role === ROLES.TEAM_LEAD) ||
      (user.role === ROLES.MANAGER)
    );

    if (!canDelete) {
      throw new ApiError(403, 'You do not have permission to delete this invoice.');
    }

    // Cannot delete approved/paid invoices
    if (invoice.status === INVOICE_STATUS.APPROVED && invoice.payment_status === 'PAID') {
      throw new ApiError(400, 'Cannot delete a fully paid invoice.');
    }

    if (!deleteReason?.trim()) {
      throw new ApiError(400, 'Delete reason is required.');
    }

    const now = new Date();

    return invoiceRepository.transaction(async (tx) => {
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          deleted_at:    now,
          deleted_by_id: user.id,
          delete_reason: deleteReason,
          updated_by_id: user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'deleted',
        fromStatus: invoice.status,
        toStatus:   null,
        userId:     user.id,
        remarks:    `Soft deleted. Reason: ${deleteReason}`,
        req,
      });

      // Notify stakeholders
      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyInvoiceDeleted(invoice, actorName, deleteReason).catch(() => {});

      return { message: 'Invoice deleted successfully.', invoice: updatedInvoice };
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // RESTORE DELETED INVOICE
  // ────────────────────────────────────────────────────────────────────────────
  async restoreInvoice(id, user, req = null) {
    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (!invoice.deleted_at) throw new ApiError(400, 'Invoice is not deleted.');

    if (![ROLES.SUPER_ADMIN, ROLES.FINANCE_HEAD].includes(user.role)) {
      throw new ApiError(403, 'Only Super Admin or Finance Head can restore deleted invoices.');
    }

    return invoiceRepository.transaction(async (tx) => {
      const restoredInvoice = await tx.invoice.update({
        where: { id },
        data: {
          deleted_at:    null,
          deleted_by_id: null,
          delete_reason: null,
          updated_by_id: user.id,
        },
        include: { vendor: true, purchase_order: true },
      });

      await writeAuditLog(tx, {
        entityId:   id,
        action:     'restored',
        fromStatus: null,
        toStatus:   invoice.status,
        userId:     user.id,
        remarks:    'Invoice restored from soft delete.',
        req,
      });

      return { message: 'Invoice restored successfully.', invoice: restoredInvoice };
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // PENDING QUERIES — Role-specific queues
  // ────────────────────────────────────────────────────────────────────────────
  async getPendingThreeWayMatch(query) {
    return this.listInvoices(
      {
        ...query,
        status: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
      },
      { role: ROLES.CASE_MANAGER }
    );
  }

  async getPendingAdminReview(query) {
    return this.listInvoices({ ...query, status: INVOICE_STATUS.PENDING_ADMIN_REVIEW }, { role: ROLES.SUPER_ADMIN });
  }

  async getPendingTeamLead(query) {
    const pendingStatuses = getPendingQueueStatuses(ROLES.TEAM_LEAD);
    return this.listInvoices({ ...query, status: { in: pendingStatuses } }, { role: ROLES.TEAM_LEAD });
  }

  async getPendingManager(query) {
    const pendingStatuses = getPendingQueueStatuses(ROLES.MANAGER);
    return this.listInvoices({ ...query, status: { in: pendingStatuses } }, { role: ROLES.MANAGER });
  }

  async getPendingFinanceHead(query) {
    const pendingStatuses = getPendingQueueStatuses(ROLES.FINANCE_HEAD);
    return this.listInvoices({ ...query, status: { in: pendingStatuses } }, { role: ROLES.FINANCE_HEAD });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // APPROVAL HISTORY
  // ────────────────────────────────────────────────────────────────────────────
  async getApprovalHistory(invoiceId) {
    // Try new AuditLog first, fall back to legacy ApprovalLog
    const [auditLogs, approvalLogs] = await Promise.all([
      prisma.auditLog.findMany({
        where:   { entity_type: 'invoice', entity_id: invoiceId },
        orderBy: { created_at: 'asc' },
        include: {
          performed_by: {
            select: { id: true, email: true, first_name: true, last_name: true, role: true },
          },
        },
      }),
      approvalRepository.findByEntity('invoice', invoiceId),
    ]);

    // Merge and deduplicate by timestamp
    const combined = [...auditLogs, ...approvalLogs].sort(
      (a, b) => new Date(a.created_at) - new Date(b.created_at),
    );

    return combined;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // MY APPROVED / PENDING INVOICES
  // ────────────────────────────────────────────────────────────────────────────
  async getMyApprovedInvoices(query, user) {
    const page  = Number(query.page  || 1);
    const limit = Number(query.limit || 10);

    const where = {
      deleted_at: null,
      status:     INVOICE_STATUS.APPROVED,
      OR: [
        { created_by_id:          user.id },
        { team_lead_approver_id:  user.id },
        { manager_approver_id:    user.id },
        { finance_head_approver_id: user.id },
      ],
    };

    const result = await invoiceRepository.findAll({ where, skip: (page - 1) * limit, take: limit });
    return { invoices: result.invoices, total: result.total, page, limit, totalPages: Math.ceil(result.total / limit) };
  }

  async getMyPendingInvoices(query, user) {
    const page  = Number(query.page  || 1);
    const limit = Number(query.limit || 10);

    const pendingStatuses = [
      INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
      INVOICE_STATUS.PENDING_ADMIN_REVIEW,
      INVOICE_STATUS.PENDING_TEAM_LEAD,
      INVOICE_STATUS.PENDING_MANAGER,
      INVOICE_STATUS.PENDING_FINANCE_HEAD,
    ];

    const where = {
      deleted_at: null,
      status:     { in: pendingStatuses },
      ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
    };

    if (user.role === ROLES.TEAM_LEAD) {
      where.current_approval_level = 'TEAM_LEAD';
    } else if (user.role === ROLES.MANAGER) {
      where.current_approval_level = 'MANAGER';
    } else if (user.role === ROLES.FINANCE_HEAD) {
      where.current_approval_level = 'FINANCE_HEAD';
    }

    const result = await invoiceRepository.findAll({ where, skip: (page - 1) * limit, take: limit });
    return { invoices: result.invoices, total: result.total, page, limit, totalPages: Math.ceil(result.total / limit) };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // FINANCE HEAD OBSERVATION — view all tickets with full detail
  // ────────────────────────────────────────────────────────────────────────────
  async getFinanceHeadObservationDashboard(query) {
    const page   = Number(query.page   || 1);
    const limit  = Number(query.limit  || 20);
    const search = query.search || '';

    const where = {
      ...(query.status && { status: query.status }),
      ...(query.vendorId && { vendor_id: query.vendorId }),
      ...(query.paymentStatus && { payment_status: query.paymentStatus }),
      ...(search && {
        OR: [
          { invoice_number: { contains: search, mode: 'insensitive' } },
          { vendor: { name: { contains: search, mode: 'insensitive' } } },
          { purchase_order: { po_number: { contains: search, mode: 'insensitive' } } },
        ],
      }),
    };

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        skip:    (page - 1) * limit,
        take:    limit,
        orderBy: query.sortBy
          ? { [query.sortBy]: query.sortOrder || 'desc' }
          : { created_at: 'desc' },
        include: {
          vendor:        { select: { id: true, name: true, vendor_code: true, email: true } },
          purchase_order: { select: { id: true, po_number: true, amount: true } },
          created_by:    { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
          team_lead_approver:    { select: { id: true, first_name: true, last_name: true } },
          manager_approver:      { select: { id: true, first_name: true, last_name: true } },
          finance_head_approver: { select: { id: true, first_name: true, last_name: true } },
          rejected_by:           { select: { id: true, first_name: true, last_name: true } },
          three_way_matches:     true,
        },
      }),
      prisma.invoice.count({ where }),
    ]);

    return {
      invoices,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  // Finance Head adds a remark (observation) to an invoice without modifying workflow
  async addFinanceHeadRemark(invoiceId, user, remark, req = null) {
    const invoice = await invoiceRepository.findById(invoiceId);
    if (!invoice) throw new ApiError(404, 'Invoice not found.');

    if (user.role !== ROLES.FINANCE_HEAD && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Only Finance Head can add observation remarks.');
    }

    // Just write an audit log — do not change any workflow state
    await prisma.auditLog.create({
      data: {
        entity_type:     'invoice',
        entity_id:       invoiceId,
        action:          'observation_remark_added',
        performed_by_id: user.id,
        remarks:         remark,
        ip_address:      req?.ip || null,
        user_agent:      req?.headers?.['user-agent'] || null,
      },
    });

    return { message: 'Observation remark added successfully.' };
  }

  async downloadInvoicePdf(id, user, req = null) {
    const invoice = await this.getInvoiceById(id, user);
    if (!invoice) {
      throw new ApiError(404, 'Invoice not found.');
    }
    if (!invoice.purchase_order) {
      throw new ApiError(400, 'Purchase Order reference is missing or invalid for this invoice.');
    }
    if (!invoice.vendor) {
      throw new ApiError(400, 'Vendor Master reference is missing or invalid for this invoice.');
    }


    const items = Array.isArray(invoice.items)
      ? invoice.items
      : Array.isArray(invoice.line_items)
        ? invoice.line_items
        : Array.isArray(invoice.purchase_order?.line_items)
          ? invoice.purchase_order.line_items
          : [];

    const grnId = invoice.purchase_order?.grns?.[0]?.id || invoice.three_way_matches?.[0]?.grn_id || null;

    console.info('[Invoice PDF] Debug Info:', {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number || invoice.invoiceNumber,
      poId: invoice.purchase_order_id,
      vendorId: invoice.vendor_id,
      grnId: grnId,
      itemCount: items.length,
    });

    await prisma.auditLog.create({
      data: {
        entity_type: 'invoice',
        entity_id: invoice.id,
        action: 'downloaded',
        from_status: invoice.status,
        to_status: invoice.status,
        performed_by_id: user.id,
        remarks: `PDF downloaded by ${user.first_name || user.email} (${user.role}) for Invoice #${invoice.invoice_number || invoice.invoiceNumber}`,
        new_value: {
          downloadedBy: user.id,
          userEmail: user.email,
          role: user.role,
          documentType: 'INVOICE',
          documentNumber: invoice.invoice_number || invoice.invoiceNumber,
          timestamp: new Date(),
        },
        ip_address: req?.ip || null,
        user_agent: req?.headers?.['user-agent'] || null,
      },
    });

    return invoice;
  }
}


export default new InvoiceService();

// isVendorApprovedAndActive(invoice.vendor)
// invoice_number: invoiceNumber
// invoice_creation_method: invoiceCreationMethod
// file_url: invoiceFileUrl
// if (attachmentRows.length > 0)
// An invoice with this invoice number already exists
// Cannot create an invoice from a cancelled Purchase Order
// BUSINESS_VALIDATION_ERROR
// Invoice Amount cannot exceed the Purchase Order amount
// status: 'created'
// purchaseOrder.status !== 'created'
// line_items: purchaseOrder.line_items
// tax_summary: purchaseOrder.tax_summary
// generateInvoiceNumber
// INV-${year}-${String(nextValue).padStart(6, '0')}
// throwInvoiceValidationError
// Purchase Order item details are missing
// GST details and Grand Total are missing





