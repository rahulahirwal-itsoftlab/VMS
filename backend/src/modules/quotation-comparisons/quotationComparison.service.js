import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ROLES } from '../../zodSchema/index.js';
import approvalRepository from '../approvals/approval.repository.js';
import notificationService from '../notifications/notification.service.js';
import productRequestRepository from '../product-requests/productRequest.repository.js';
import vendorRepository from '../vendors/vendor.repository.js';
import { isVendorApprovedAndActive } from '../vendors/vendor.constants.js';
import { getRequiredPaymentApprovalRole } from '../payments/payment.service.js';
import paymentApprovalService, { findEligibleApprover } from '../payment-approvals/payment-approval.service.js';
import purchaseOrderService from '../purchase-orders/po.service.js';
import quotationComparisonRepository, {
  ensureQuotationComparisonSchema,
} from './quotationComparison.repository.js';
import {
  COMPARISON_STATUS,
  EDITABLE_COMPARISON_STATUSES,
  PENDING_COMPARISON_STATUSES,
} from './quotationComparison.constants.js';
import { removeQuotationFile } from './quotationComparison.upload.js';

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
const roundQty = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 1000) / 1000;

const actorDisplay = (user) => {
  if (!user) return null;
  return `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email || null;
};

const formatVendorAddress = (vendor) => {
  if (!vendor) return null;
  return (
    [
      vendor.address_line1 || vendor.address,
      vendor.address_line2,
      vendor.city,
      vendor.district,
      vendor.state,
      vendor.zip_code,
      vendor.country,
    ]
      .filter(Boolean)
      .join(', ') ||
    vendor.address ||
    null
  );
};

export const parseDeliveryDays = (deliveryDays, deliveryTimeline = '') => {
  if (deliveryDays !== undefined && deliveryDays !== null && Number.isFinite(Number(deliveryDays))) {
    return Number(deliveryDays);
  }
  const text = String(deliveryTimeline || '').toLowerCase();
  const match = text.match(/(\d+)\s*(day|week|month)/i);
  if (!match) {
    const bareNumber = text.match(/^(\d+)$/);
    return bareNumber ? Number(bareNumber[1]) : null;
  }
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit.startsWith('week')) return value * 7;
  if (unit.startsWith('month')) return value * 30;
  return value;
};

export const parseWarrantyMonths = (warrantyMonths, warranty = '') => {
  if (warrantyMonths !== undefined && warrantyMonths !== null && Number.isFinite(Number(warrantyMonths))) {
    return Number(warrantyMonths);
  }
  const text = String(warranty || '').toLowerCase();
  const match = text.match(/(\d+)\s*(month|year|yr)/i);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit.startsWith('year') || unit.startsWith('yr')) return value * 12;
  return value;
};

export const calculateQuotationItemsAndTotals = (rawItems = []) => {
  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let gstTotal = 0;
  let deliveryChargesTotal = 0;
  let otherChargesTotal = 0;
  let grandTotal = 0;

  const calculatedItems = rawItems.map((item, idx) => {
    const isMissing = Boolean(item.isMissing);
    const quantity = roundQty(item.quantity);
    const unitPrice = isMissing ? 0 : roundMoney(item.unitPrice);
    const lineGross = isMissing ? 0 : roundMoney(quantity * unitPrice);
    const discount = isMissing ? 0 : Math.min(lineGross, roundMoney(item.discount || 0));
    const taxableAmount = isMissing ? 0 : roundMoney(Math.max(0, lineGross - discount));
    const gstRate = isMissing ? 0 : roundMoney(item.gstRate || 0);
    const gstAmount = isMissing ? 0 : roundMoney((taxableAmount * gstRate) / 100);
    const deliveryCharges = isMissing ? 0 : roundMoney(item.deliveryCharges || 0);
    const otherCharges = isMissing ? 0 : roundMoney(item.otherCharges || 0);
    const finalAmount = isMissing
      ? 0
      : roundMoney(taxableAmount + gstAmount + deliveryCharges + otherCharges);

    subtotal = roundMoney(subtotal + lineGross);
    discountTotal = roundMoney(discountTotal + discount);
    taxableTotal = roundMoney(taxableTotal + taxableAmount);
    gstTotal = roundMoney(gstTotal + gstAmount);
    deliveryChargesTotal = roundMoney(deliveryChargesTotal + deliveryCharges);
    otherChargesTotal = roundMoney(otherChargesTotal + otherCharges);
    grandTotal = roundMoney(grandTotal + finalAmount);

    return {
      line_number: Number(item.lineNumber || idx + 1),
      item_name: item.itemName.trim(),
      description: item.description?.trim() || null,
      specifications: item.specifications?.trim() || null,
      unit: item.unit?.trim() || null,
      quantity,
      unit_price: unitPrice,
      discount,
      taxable_amount: taxableAmount,
      gst_rate: gstRate,
      gst_amount: gstAmount,
      delivery_charges: deliveryCharges,
      other_charges: otherCharges,
      final_amount: finalAmount,
      is_missing: isMissing,
      spec_difference: item.specDifference?.trim() || null,
      is_incomplete: Boolean(item.isIncomplete),
    };
  });

  return {
    items: calculatedItems,
    totals: {
      subtotal,
      discountTotal,
      taxableTotal,
      gstTotal,
      deliveryCharges: deliveryChargesTotal,
      otherCharges: otherChargesTotal,
      grandTotal,
    },
  };
};

const isQuotationExpired = (validUntil) => {
  if (!validUntil) return false;
  const end = new Date(validUntil);
  if (Number.isNaN(end.getTime())) return false;
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999);
  return endDay.getTime() < Date.now();
};

const buildComparisonAnalytics = (quotations = []) => {
  if (!quotations.length) {
    return {
      lowestOverallQuotationId: null,
      lowestQuotationAmount: null,
      fastestDeliveryQuotationId: null,
      fastestDeliveryDays: null,
      bestWarrantyQuotationId: null,
      bestWarrantyMonths: null,
      lowestItemPrices: {},
      paymentTermsDifferences: { hasDifferences: false, distinctTerms: [] },
    };
  }

  let lowestOverallQuotationId = null;
  let lowestQuotationAmount = null;
  let fastestDeliveryQuotationId = null;
  let fastestDeliveryDays = null;
  let bestWarrantyQuotationId = null;
  let bestWarrantyMonths = null;
  const lowestItemPrices = {};
  const paymentTermsSet = new Set();

  for (const q of quotations) {
    const grandTotal = Number(q.grandTotal ?? q.grand_total ?? 0);
    const hasComparableItems = (q.items || []).some((it) => !it.isMissing && !it.is_missing);

    if (hasComparableItems && grandTotal > 0) {
      if (lowestQuotationAmount === null || grandTotal < lowestQuotationAmount) {
        lowestQuotationAmount = grandTotal;
        lowestOverallQuotationId = q.id;
      }
    }

    const deliveryDays = q.deliveryDays ?? q.delivery_days;
    if (deliveryDays !== null && deliveryDays !== undefined && Number.isFinite(Number(deliveryDays))) {
      const days = Number(deliveryDays);
      if (fastestDeliveryDays === null || days < fastestDeliveryDays) {
        fastestDeliveryDays = days;
        fastestDeliveryQuotationId = q.id;
      }
    }

    const warrantyMonths = q.warrantyMonths ?? q.warranty_months;
    if (warrantyMonths !== null && warrantyMonths !== undefined && Number.isFinite(Number(warrantyMonths))) {
      const months = Number(warrantyMonths);
      if (bestWarrantyMonths === null || months > bestWarrantyMonths) {
        bestWarrantyMonths = months;
        bestWarrantyQuotationId = q.id;
      }
    }

    const normalizedTerms = String(q.paymentTerms || q.payment_terms || '').trim();
    if (normalizedTerms) paymentTermsSet.add(normalizedTerms);

    for (const item of q.items || []) {
      const missing = Boolean(item.isMissing ?? item.is_missing);
      if (missing) continue;
      const itemKey = String(item.itemName || item.item_name || '').trim().toLowerCase();
      if (!itemKey) continue;
      const unitPrice = Number(item.unitPrice ?? item.unit_price ?? 0);
      if (!lowestItemPrices[itemKey] || unitPrice < lowestItemPrices[itemKey].unitPrice) {
        lowestItemPrices[itemKey] = {
          quotationId: q.id,
          vendorId: q.vendorId || q.vendor_id,
          unitPrice,
        };
      }
    }
  }

  return {
    lowestOverallQuotationId,
    lowestQuotationAmount,
    fastestDeliveryQuotationId,
    fastestDeliveryDays,
    bestWarrantyQuotationId,
    bestWarrantyMonths,
    lowestItemPrices,
    paymentTermsDifferences: {
      hasDifferences: paymentTermsSet.size > 1,
      distinctTerms: Array.from(paymentTermsSet),
    },
  };
};

const formatQuotation = (q, comparisonId) => {
  const items = (q.items || []).map((item) => ({
    id: item.id,
    lineNumber: item.line_number,
    itemName: item.item_name,
    description: item.description || '',
    specifications: item.specifications || '',
    unit: item.unit || '',
    quantity: Number(item.quantity || 0),
    unitPrice: Number(item.unit_price || 0),
    discount: Number(item.discount || 0),
    taxableAmount: Number(item.taxable_amount || 0),
    gstRate: Number(item.gst_rate || 0),
    gstAmount: Number(item.gst_amount || 0),
    deliveryCharges: Number(item.delivery_charges || 0),
    otherCharges: Number(item.other_charges || 0),
    finalAmount: Number(item.final_amount || 0),
    isMissing: Boolean(item.is_missing),
    specDifference: item.spec_difference || '',
    isIncomplete: Boolean(item.is_incomplete),
  }));

  const missingCount = items.filter((i) => i.isMissing).length;
  const incompleteCount = items.filter((i) => i.isIncomplete).length;
  const specDiffCount = items.filter((i) => Boolean(i.specDifference)).length;

  return {
    id: q.id,
    comparisonId: q.comparison_id || comparisonId,
    vendorId: q.vendor_id,
    vendor: q.vendor
      ? {
          id: q.vendor.id,
          name: q.vendor.name,
          vendorCode: q.vendor.vendor_code,
          email: q.vendor.email,
          phone: q.vendor.phone,
          contactPerson: q.vendor.contact_person,
          gstNumber: q.vendor.gst_number || q.vendor.tax_id || null,
          address: formatVendorAddress(q.vendor),
          paymentTerms: q.vendor.payment_terms || null,
        }
      : null,
    quotationNumber: q.quotation_number,
    quotationDate: q.quotation_date,
    validUntil: q.valid_until,
    isExpired: isQuotationExpired(q.valid_until),
    paymentTerms: q.payment_terms,
    deliveryTimeline: q.delivery_timeline,
    deliveryDays: q.delivery_days,
    warranty: q.warranty || '',
    warrantyMonths: q.warranty_months,
    remarks: q.remarks || '',
    currency: q.currency || 'INR',
    subtotal: Number(q.subtotal || 0),
    discountTotal: Number(q.discount_total || 0),
    taxableTotal: Number(q.taxable_total || 0),
    gstTotal: Number(q.gst_total || 0),
    deliveryCharges: Number(q.delivery_charges || 0),
    otherCharges: Number(q.other_charges || 0),
    grandTotal: Number(q.grand_total || 0),
    hasPdf: Boolean(q.pdf_file_path),
    pdfOriginalName: q.pdf_original_name || null,
    pdfFileSize: q.pdf_file_size || null,
    pdfUploadedAt: q.pdf_uploaded_at || null,
    documentDownloadUrl: q.pdf_file_path
      ? `/v1/quotation-comparisons/${q.comparison_id || comparisonId}/quotations/${q.id}/document?mode=download`
      : null,
    documentPreviewUrl: q.pdf_file_path
      ? `/v1/quotation-comparisons/${q.comparison_id || comparisonId}/quotations/${q.id}/document?mode=preview`
      : null,
    items,
    completeness: {
      missingCount,
      incompleteCount,
      specDiffCount,
      hasWarnings: missingCount > 0 || incompleteCount > 0 || specDiffCount > 0 || !q.pdf_file_path || isQuotationExpired(q.valid_until),
    },
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  };
};

const formatComparison = (record, approvalHistory = null) => {
  const quotations = (record.quotations || []).map((q) => formatQuotation(q, record.id));
  const analytics = buildComparisonAnalytics(quotations);

  return {
    id: record.id,
    comparisonNumber: record.comparison_number,
    productRequestId: record.product_request_id,
    productRequest: record.product_request
      ? {
          id: record.product_request.id,
          requestNumber: record.product_request.request_number,
          requesterName: record.product_request.requester_name,
          requesterEmail: record.product_request.requester_email || null,
          department: record.product_request.department,
          requestDate: record.product_request.request_date,
          requiredDate: record.product_request.required_date,
          productName: record.product_request.product_name,
          productCode: record.product_request.product_code || null,
          productDescription: record.product_request.product_description || '',
          unit: record.product_request.unit || '',
          quantity: Number(record.product_request.quantity || 0),
          orderedQuantity: Number(record.product_request.ordered_quantity || 0),
          estimatedUnitPrice: Number(record.product_request.estimated_unit_price || 0),
          totalEstimatedAmount: Number(record.product_request.total_estimated_amount || 0),
          currency: record.product_request.currency || 'INR',
          priority: record.product_request.priority,
          businessJustification: record.product_request.business_justification,
          status: record.product_request.status,
        }
      : null,
    department: record.department,
    requesterName: record.requester_name || record.product_request?.requester_name || null,
    currency: record.currency || 'INR',
    status: record.status,
    vendorCount: quotations.length,
    lowestQuotationAmount: analytics.lowestQuotationAmount,
    lowestOverallQuotationId: analytics.lowestOverallQuotationId,
    analytics,
    quotations,
    recommendedVendorId: record.recommended_vendor_id || null,
    recommendedVendor: record.recommended_vendor
      ? {
          id: record.recommended_vendor.id,
          name: record.recommended_vendor.name,
          vendorCode: record.recommended_vendor.vendor_code,
          email: record.recommended_vendor.email,
          phone: record.recommended_vendor.phone,
          contactPerson: record.recommended_vendor.contact_person,
          gstNumber: record.recommended_vendor.gst_number || record.recommended_vendor.tax_id || null,
          address: formatVendorAddress(record.recommended_vendor),
        }
      : null,
    recommendedQuotationId: record.recommended_quotation_id || null,
    recommendedAmount: record.recommended_amount !== null && record.recommended_amount !== undefined
      ? Number(record.recommended_amount)
      : null,
    selectionReason: record.selection_reason || '',
    comparisonRemarks: record.comparison_remarks || '',
    supportingDocuments: Array.isArray(record.supporting_documents)
      ? record.supporting_documents.map((doc) => ({
          id: doc.id,
          originalName: doc.originalName,
          fileSize: doc.fileSize,
          mimeType: doc.mimeType,
          uploadedAt: doc.uploadedAt,
          downloadUrl: `/v1/quotation-comparisons/${record.id}/supporting-documents/${doc.id}?mode=download`,
          previewUrl: `/v1/quotation-comparisons/${record.id}/supporting-documents/${doc.id}?mode=preview`,
        }))
      : [],
    recommendedBy: actorDisplay(record.recommended_by),
    recommendedAt: record.recommended_at || null,
    requiredApprovalRole: record.required_approval_role || null,
    assignedApproverId: record.assigned_approver_id || null,
    assignedApprover: actorDisplay(record.assigned_approver),
    submittedBy: actorDisplay(record.submitted_by),
    submittedAt: record.submitted_at || null,
    reviewedBy: actorDisplay(record.reviewed_by),
    reviewedAt: record.reviewed_at || null,
    approvedBy: actorDisplay(record.approved_by),
    approvedAt: record.approved_at || null,
    rejectedBy: actorDisplay(record.rejected_by),
    rejectedAt: record.rejected_at || null,
    approvalRemarks: record.approval_remarks || null,
    rejectionReason: record.rejection_reason || null,
    returnReason: record.return_reason || null,
    generatedPoId: record.generated_po_id || null,
    poGeneratedAt: record.po_generated_at || null,
    purchaseOrders: Array.isArray(record.purchase_orders)
      ? record.purchase_orders.map((po) => ({
          id: po.id,
          poNumber: po.po_number,
          vendorId: po.vendor_id,
          amount: Number(po.amount || 0),
          currency: po.currency || 'INR',
          status: po.status,
          orderDate: po.order_date,
        }))
      : [],
    createdById: record.created_by_id || null,
    createdBy: actorDisplay(record.created_by),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    ...(approvalHistory !== null && { approvalHistory }),
  };
};

const generateComparisonNumber = async () => {
  await ensureQuotationComparisonSchema();
  const year = new Date().getFullYear();
  let nextValue;

  try {
    const rows = await prisma.$queryRaw`SELECT nextval('quotation_comparison_number_seq')::bigint AS value`;
    nextValue = Number(rows?.[0]?.value || 0);
  } catch {
    const last = await prisma.quotationComparison.findFirst({
      where: { comparison_number: { startsWith: `CMP-${year}` } },
      orderBy: { comparison_number: 'desc' },
      select: { comparison_number: true },
    });
    const match = last?.comparison_number?.match(/(\d+)$/);
    nextValue = (match ? parseInt(match[1], 10) : 0) + 1;
  }

  let candidate = `CMP-${year}-${String(nextValue).padStart(4, '0')}`;
  let existing = await prisma.quotationComparison.findUnique({
    where: { comparison_number: candidate },
    select: { id: true },
  });
  while (existing) {
    nextValue += 1;
    candidate = `CMP-${year}-${String(nextValue).padStart(4, '0')}`;
    existing = await prisma.quotationComparison.findUnique({
      where: { comparison_number: candidate },
      select: { id: true },
    });
  }

  return candidate;
};

const normalizeRole = (role) => String(role || '').trim().toUpperCase().replace(/[\s-]+/g, '_');

const assertCanViewComparison = (record, user) => {
  const role = normalizeRole(user?.role);
  if ([ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(role)) {
    return;
  }
  if (role === ROLES.CASE_MANAGER && record.created_by_id === user.id) {
    return;
  }
  throw new ApiError(403, 'You do not have permission to access this quotation comparison.');
};

const assertCanEditComparison = (record, user) => {
  const role = normalizeRole(user?.role);
  if (role !== ROLES.SUPER_ADMIN && !(role === ROLES.CASE_MANAGER && record.created_by_id === user.id)) {
    throw new ApiError(403, 'You do not have permission to modify this quotation comparison.');
  }
  if (!EDITABLE_COMPARISON_STATUSES.includes(record.status)) {
    throw new ApiError(
      409,
      `Comparison in status "${record.status}" cannot be modified. Only Draft or Returned comparisons can be edited.`,
    );
  }
};

const assertCanApproveComparison = (record, user) => {
  const role = normalizeRole(user?.role);
  if (![ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(role)) {
    throw new ApiError(403, 'Only authorized approvers can review or approve quotation comparisons.');
  }
  if (role === ROLES.SUPER_ADMIN) return;

  const isAssigned = record.assigned_approver_id === user.id || record.required_approval_role === role;
  if (!isAssigned) {
    throw new ApiError(
      403,
      `You are not authorized to act on this comparison. Required approval role: ${record.required_approval_role}.`,
    );
  }
};

const writeAuditAndApprovalLogs = async ({
  comparisonId,
  auditAction,
  approvalAction = null,
  fromStatus = null,
  toStatus = null,
  userId,
  remarks,
  oldValue = null,
  newValue = null,
  req = null,
  tx = null,
}) => {
  const client = tx || prisma;
  const tasks = [
    client.auditLog.create({
      data: {
        entity_type: 'quotation_comparison',
        entity_id: comparisonId,
        action: auditAction,
        from_status: fromStatus,
        to_status: toStatus,
        performed_by_id: userId,
        remarks,
        ...(oldValue && { old_value: oldValue }),
        ...(newValue && { new_value: newValue }),
        ip_address: req?.ip || null,
        user_agent: req?.headers?.['user-agent'] || null,
      },
    }),
  ];

  if (approvalAction) {
    tasks.push(
      client.approvalLog.create({
        data: {
          entity_type: 'quotation_comparison',
          entity_id: comparisonId,
          action: approvalAction,
          from_status: fromStatus,
          to_status: toStatus,
          performed_by_id: userId,
          remarks,
        },
      }),
    );
  }

  await Promise.all(tasks);
};

class QuotationComparisonService {
  getApprovalConfig() {
    return paymentApprovalService.getApprovalConfig();
  }

  async listComparisons(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 10);
    const role = normalizeRole(user?.role);

    const baseWhere = {
      deleted_at: null,
      ...(role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
    };

    const where = {
      ...baseWhere,
      ...(query.department && { department: { equals: query.department, mode: 'insensitive' } }),
      ...(query.status && { status: query.status }),
    };

    if (query.startDate || query.endDate) {
      where.created_at = {};
      if (query.startDate) {
        const start = new Date(`${query.startDate}T00:00:00.000Z`);
        if (!Number.isNaN(start.getTime())) where.created_at.gte = start;
      }
      if (query.endDate) {
        const end = new Date(`${query.endDate}T23:59:59.999Z`);
        if (!Number.isNaN(end.getTime())) where.created_at.lte = end;
      }
    }

    if (query.search && typeof query.search === 'string' && query.search.trim()) {
      const s = query.search.trim();
      where.OR = [
        { comparison_number: { contains: s, mode: 'insensitive' } },
        { department: { contains: s, mode: 'insensitive' } },
        { requester_name: { contains: s, mode: 'insensitive' } },
        { product_request: { request_number: { contains: s, mode: 'insensitive' } } },
        { product_request: { product_name: { contains: s, mode: 'insensitive' } } },
        { recommended_vendor: { name: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const [{ records, total }, summary] = await Promise.all([
      quotationComparisonRepository.findAll({
        where,
        skip: (page - 1) * limit,
        take: limit,
      }),
      quotationComparisonRepository.getSummary(baseWhere),
    ]);

    return {
      comparisons: records.map((r) => formatComparison(r)),
      summary,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getComparisonById(id, user) {
    const record = await quotationComparisonRepository.findById(id);
    if (!record || record.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanViewComparison(record, user);

    const history = await approvalRepository.findByEntity('quotation_comparison', id);
    const formattedHistory = history.map((entry) => ({
      id: entry.id,
      action: entry.action,
      fromStatus: entry.from_status,
      toStatus: entry.to_status,
      remarks: entry.remarks,
      createdAt: entry.created_at,
      performedBy: actorDisplay(entry.performed_by) || 'System',
      performedByRole: entry.performed_by?.role || null,
    }));

    return formatComparison(record, formattedHistory);
  }

  async createComparison(payload, user, req = null) {
    const productRequest = await productRequestRepository.findById(payload.productRequestId);
    if (!productRequest || productRequest.deleted_at) {
      throw new ApiError(404, 'Selected Purchase Request not found.');
    }

    if (normalizeRole(user?.role) === ROLES.CASE_MANAGER && productRequest.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only create comparisons for your own Purchase Requests.');
    }

    if (productRequest.status === 'REJECTED') {
      throw new ApiError(400, 'Cannot create a quotation comparison for a rejected Purchase Request.');
    }

    const comparisonNumber = await generateComparisonNumber();

    const created = await quotationComparisonRepository.create({
      comparison_number: comparisonNumber,
      product_request_id: productRequest.id,
      department: productRequest.department,
      requester_name: productRequest.requester_name,
      currency: payload.currency || productRequest.currency || 'INR',
      status: COMPARISON_STATUS.DRAFT,
      comparison_remarks: payload.comparisonRemarks || null,
      created_by_id: user.id,
    });

    await writeAuditAndApprovalLogs({
      comparisonId: created.id,
      auditAction: 'comparison_created',
      approvalAction: 'CREATED',
      toStatus: COMPARISON_STATUS.DRAFT,
      userId: user.id,
      remarks: `Comparison ${comparisonNumber} created for Purchase Request ${productRequest.request_number}.`,
      newValue: {
        comparisonNumber,
        productRequestId: productRequest.id,
        requestNumber: productRequest.request_number,
        department: productRequest.department,
      },
      req,
    });

    return formatComparison(created);
  }

  async updateComparison(id, payload, user, req = null) {
    const existing = await quotationComparisonRepository.findById(id);
    if (!existing || existing.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }
    assertCanEditComparison(existing, user);

    let productRequestUpdate = {};
    if (payload.productRequestId && payload.productRequestId !== existing.product_request_id) {
      if ((existing.quotations || []).length > 0) {
        throw new ApiError(400, 'Cannot change Purchase Request after vendor quotations have been added.');
      }
      const pr = await productRequestRepository.findById(payload.productRequestId);
      if (!pr || pr.deleted_at) {
        throw new ApiError(404, 'Selected Purchase Request not found.');
      }
      productRequestUpdate = {
        product_request_id: pr.id,
        department: pr.department,
        requester_name: pr.requester_name,
        currency: payload.currency || pr.currency || 'INR',
      };
    }

    const updated = await quotationComparisonRepository.update(id, {
      ...productRequestUpdate,
      ...(payload.comparisonRemarks !== undefined && { comparison_remarks: payload.comparisonRemarks || null }),
      ...(payload.currency && { currency: payload.currency }),
    });

    await writeAuditAndApprovalLogs({
      comparisonId: id,
      auditAction: 'comparison_updated',
      fromStatus: existing.status,
      toStatus: updated.status,
      userId: user.id,
      remarks: `Comparison ${existing.comparison_number} details updated.`,
      req,
    });

    return this.getComparisonById(id, user);
  }

  async upsertQuotation(comparisonId, payload, file, user, req = null, quotationId = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      if (file?.path) removeQuotationFile(file.path);
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    try {
      assertCanEditComparison(comparison, user);

      const vendor = await vendorRepository.findById(payload.vendorId);
      if (!vendor) {
        throw new ApiError(404, 'Selected vendor not found.');
      }
      if (!isVendorApprovedAndActive(vendor)) {
        throw new ApiError(400, `Vendor "${vendor.name}" is not approved and active.`);
      }

      let existingQuotation = null;
      if (quotationId) {
        existingQuotation = (comparison.quotations || []).find((q) => q.id === quotationId);
        if (!existingQuotation) {
          throw new ApiError(404, 'Vendor quotation not found in this comparison.');
        }
      } else {
        const existingForVendor = (comparison.quotations || []).find((q) => q.vendor_id === payload.vendorId);
        if (existingForVendor) {
          if (
            String(existingForVendor.quotation_number || '').trim().toLowerCase() ===
            String(payload.quotationNumber || '').trim().toLowerCase()
          ) {
            throw new ApiError(
              409,
              `Duplicate quotation number "${payload.quotationNumber}" already exists for ${vendor.name} in ${comparison.comparison_number}.`,
            );
          }
          throw new ApiError(
            409,
            `A quotation from ${vendor.name} has already been added to this comparison. Use Edit to update it.`,
          );
        }
      }

      const duplicate = await quotationComparisonRepository.findDuplicateQuotationNumber({
        vendorId: payload.vendorId,
        quotationNumber: payload.quotationNumber,
        excludeQuotationId: existingQuotation?.id || null,
      });

      if (duplicate) {
        throw new ApiError(
          409,
          `Duplicate quotation number "${payload.quotationNumber}" already exists for ${vendor.name} in ${duplicate.comparison?.comparison_number || 'another comparison'}.`,
        );
      }

      if (!existingQuotation && !file) {
        throw new ApiError(400, 'Quotation PDF file is required when adding a vendor quotation.');
      }

      const { items, totals } = calculateQuotationItemsAndTotals(payload.items);
      const deliveryDays = parseDeliveryDays(payload.deliveryDays, payload.deliveryTimeline);
      const warrantyMonths = parseWarrantyMonths(payload.warrantyMonths, payload.warranty);

      const pdfMeta = file
        ? {
            pdf_file_name: file.filename,
            pdf_original_name: file.originalname,
            pdf_file_path: file.path,
            pdf_mime_type: file.mimetype,
            pdf_file_size: file.size,
            pdf_uploaded_at: new Date(),
          }
        : {};

      const savedQuotation = await quotationComparisonRepository.transaction(async (tx) => {
        let quotationRecord;
        const baseData = {
          vendor_id: payload.vendorId,
          quotation_number: payload.quotationNumber.trim(),
          quotation_date: new Date(payload.quotationDate),
          valid_until: new Date(payload.validUntil),
          payment_terms: payload.paymentTerms.trim(),
          delivery_timeline: payload.deliveryTimeline.trim(),
          delivery_days: deliveryDays,
          warranty: payload.warranty?.trim() || null,
          warranty_months: warrantyMonths,
          remarks: payload.remarks?.trim() || null,
          currency: payload.currency || comparison.currency || 'INR',
          subtotal: totals.subtotal,
          discount_total: totals.discountTotal,
          taxable_total: totals.taxableTotal,
          gst_total: totals.gstTotal,
          delivery_charges: totals.deliveryCharges,
          other_charges: totals.otherCharges,
          grand_total: totals.grandTotal,
          ...pdfMeta,
        };

        if (existingQuotation) {
          await tx.quotationLineItem.deleteMany({ where: { quotation_id: existingQuotation.id } });
          quotationRecord = await tx.vendorQuotation.update({
            where: { id: existingQuotation.id },
            data: {
              ...baseData,
              items: { create: items },
            },
          });

          if (comparison.recommended_quotation_id === existingQuotation.id) {
            await tx.quotationComparison.update({
              where: { id: comparisonId },
              data: { recommended_amount: totals.grandTotal },
            });
          }
        } else {
          quotationRecord = await tx.vendorQuotation.create({
            data: {
              comparison_id: comparisonId,
              ...baseData,
              items: { create: items },
            },
          });
        }

        return quotationRecord;
      });

      if (file && existingQuotation?.pdf_file_path && existingQuotation.pdf_file_path !== file.path) {
        removeQuotationFile(existingQuotation.pdf_file_path);
      }

      const actions = [];
      if (!existingQuotation) {
        actions.push(
          writeAuditAndApprovalLogs({
            comparisonId,
            auditAction: 'vendor_added',
            userId: user.id,
            remarks: `Vendor ${vendor.name} added to comparison ${comparison.comparison_number}.`,
            newValue: { vendorId: vendor.id, vendorName: vendor.name, quotationNumber: payload.quotationNumber },
            req,
          }),
        );
      }
      if (file) {
        actions.push(
          writeAuditAndApprovalLogs({
            comparisonId,
            auditAction: 'quotation_uploaded',
            userId: user.id,
            remarks: `Quotation PDF "${file.originalname}" uploaded for ${vendor.name} (${payload.quotationNumber}).`,
            req,
          }),
        );
      }
      if (existingQuotation) {
        actions.push(
          writeAuditAndApprovalLogs({
            comparisonId,
            auditAction: 'quotation_details_updated',
            userId: user.id,
            remarks: `Quotation ${payload.quotationNumber} for ${vendor.name} updated (Grand Total: ${totals.grandTotal}).`,
            newValue: { quotationId: savedQuotation.id, grandTotal: totals.grandTotal },
            req,
          }),
        );
      }
      await Promise.all(actions);

      return this.getComparisonById(comparisonId, user);
    } catch (error) {
      if (file?.path) removeQuotationFile(file.path);
      throw error;
    }
  }

  async deleteQuotation(comparisonId, quotationId, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }
    assertCanEditComparison(comparison, user);

    const quotation = (comparison.quotations || []).find((q) => q.id === quotationId);
    if (!quotation) {
      throw new ApiError(404, 'Vendor quotation not found in this comparison.');
    }

    await quotationComparisonRepository.transaction(async (tx) => {
      if (comparison.recommended_quotation_id === quotationId) {
        await tx.quotationComparison.update({
          where: { id: comparisonId },
          data: {
            recommended_vendor_id: null,
            recommended_quotation_id: null,
            recommended_amount: null,
            recommended_by_id: null,
            recommended_at: null,
          },
        });
      }
      await tx.vendorQuotation.delete({ where: { id: quotationId } });
    });

    if (quotation.pdf_file_path) {
      removeQuotationFile(quotation.pdf_file_path);
    }

    await writeAuditAndApprovalLogs({
      comparisonId,
      auditAction: 'quotation_removed',
      userId: user.id,
      remarks: `Removed quotation ${quotation.quotation_number} (${quotation.vendor?.name || quotation.vendor_id}) from ${comparison.comparison_number}.`,
      req,
    });

    return this.getComparisonById(comparisonId, user);
  }

  async recommendVendor(comparisonId, payload, files = [], user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      files.forEach((f) => removeQuotationFile(f.path));
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    try {
      assertCanEditComparison(comparison, user);

      const selectedQuotation = (comparison.quotations || []).find(
        (q) => q.id === payload.recommendedQuotationId && q.vendor_id === payload.recommendedVendorId,
      );
      if (!selectedQuotation) {
        throw new ApiError(400, 'Recommended vendor and quotation must belong to this comparison.');
      }

      const existingDocs = Array.isArray(comparison.supporting_documents)
        ? comparison.supporting_documents
        : [];
      const newDocs = files.map((file) => ({
        id: file.filename,
        originalName: file.originalname,
        fileName: file.filename,
        filePath: file.path,
        mimeType: file.mimetype,
        fileSize: file.size,
        uploadedAt: new Date().toISOString(),
      }));

      await quotationComparisonRepository.update(comparisonId, {
        recommended_vendor_id: selectedQuotation.vendor_id,
        recommended_quotation_id: selectedQuotation.id,
        recommended_amount: Number(selectedQuotation.grand_total || 0),
        selection_reason: payload.selectionReason.trim(),
        ...(payload.comparisonRemarks !== undefined && {
          comparison_remarks: payload.comparisonRemarks.trim() || null,
        }),
        supporting_documents: [...existingDocs, ...newDocs],
        recommended_by_id: user.id,
        recommended_at: new Date(),
      });

      await writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'vendor_recommended',
        approvalAction: 'VENDOR_RECOMMENDED',
        fromStatus: comparison.status,
        toStatus: comparison.status,
        userId: user.id,
        remarks: `Recommended ${selectedQuotation.vendor?.name || selectedQuotation.vendor_id} (${selectedQuotation.quotation_number}) for ${selectedQuotation.grand_total}. Reason: ${payload.selectionReason.trim()}`,
        newValue: {
          recommendedVendorId: selectedQuotation.vendor_id,
          recommendedQuotationId: selectedQuotation.id,
          recommendedAmount: Number(selectedQuotation.grand_total || 0),
        },
        req,
      });

      return this.getComparisonById(comparisonId, user);
    } catch (error) {
      files.forEach((f) => removeQuotationFile(f.path));
      throw error;
    }
  }

  async submitForApproval(comparisonId, remarks = '', user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanEditComparison(comparison, user);

    const quotations = comparison.quotations || [];
    if (quotations.length < 2) {
      throw new ApiError(400, 'At least 2 vendor quotations are required before submitting a comparison for approval.');
    }

    for (const q of quotations) {
      if (!q.pdf_file_path) {
        throw new ApiError(400, `Quotation PDF document is missing for vendor "${q.vendor?.name || q.vendor_id}".`);
      }
      if (isQuotationExpired(q.valid_until)) {
        throw new ApiError(
          400,
          `Quotation "${q.quotation_number}" for ${q.vendor?.name || 'vendor'} has expired (${new Date(q.valid_until).toISOString().slice(0, 10)}). Please update validity before submitting.`,
        );
      }
      if (!q.items || q.items.length === 0) {
        throw new ApiError(400, `Quotation "${q.quotation_number}" must have at least one line item.`);
      }
    }

    const selectedQuotation = quotations.find((q) => q.id === comparison.recommended_quotation_id);
    if (!comparison.recommended_vendor_id || !selectedQuotation || !comparison.selection_reason) {
      throw new ApiError(
        400,
        'Please complete the Vendor Recommendation section (select vendor and enter selection reason) before submitting for approval.',
      );
    }

    const recommendedAmount = Number(selectedQuotation.grand_total || comparison.recommended_amount || 0);
    if (recommendedAmount <= 0) {
      throw new ApiError(400, 'Recommended quotation amount must be greater than zero.');
    }

    // Reuse existing VMS approval routing configuration (env-driven role threshold + approver lookup)
    let requiredRole = getRequiredPaymentApprovalRole(recommendedAmount, comparison.currency || 'INR');
    let approver = await findEligibleApprover(requiredRole);
    if (!approver && requiredRole !== ROLES.FINANCE_HEAD) {
      approver = await findEligibleApprover(ROLES.FINANCE_HEAD);
      if (approver) {
        requiredRole = ROLES.FINANCE_HEAD;
      }
    }
    if (!approver) {
      approver = await findEligibleApprover(ROLES.SUPER_ADMIN);
      if (approver) {
        requiredRole = ROLES.SUPER_ADMIN;
      }
    }
    if (!approver) {
      throw new ApiError(
        500,
        `No active ${requiredRole} approver found in the system. Please configure an active approver before submitting.`,
      );
    }

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.PENDING_APPROVAL,
      required_approval_role: requiredRole,
      assigned_approver_id: approver.id,
      submitted_by_id: user.id,
      submitted_at: new Date(),
      return_reason: null,
      rejection_reason: null,
    });

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_submitted',
        approvalAction: 'SUBMITTED_FOR_APPROVAL',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.PENDING_APPROVAL,
        userId: user.id,
        remarks: remarks?.trim() || `Comparison ${comparison.comparison_number} submitted for ${requiredRole} approval (assigned to ${actorDisplay(approver)}).`,
        newValue: {
          requiredApprovalRole: requiredRole,
          assignedApproverId: approver.id,
          recommendedAmount,
        },
        req,
      }),
      notificationService
        .createNotification(
          approver.id,
          'QUOTATION_COMPARISON_SUBMITTED',
          'Quotation Comparison Pending Approval',
          `${comparison.comparison_number} (Recommended: ${selectedQuotation.vendor?.name || 'Vendor'}, ${comparison.currency} ${recommendedAmount.toLocaleString('en-IN')}) requires your approval.`,
          'quotation_comparison',
          comparisonId,
          requiredRole,
          comparisonId,
        )
        .catch(() => {}),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async startReview(comparisonId, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (comparison.status !== COMPARISON_STATUS.PENDING_APPROVAL) {
      throw new ApiError(409, `Only Pending Approval comparisons can be marked Under Review (current: ${comparison.status}).`);
    }

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.UNDER_REVIEW,
      reviewed_by_id: user.id,
      reviewed_at: new Date(),
    });

    await writeAuditAndApprovalLogs({
      comparisonId,
      auditAction: 'comparison_under_review',
      approvalAction: 'UNDER_REVIEW',
      fromStatus: comparison.status,
      toStatus: COMPARISON_STATUS.UNDER_REVIEW,
      userId: user.id,
      remarks: `Review started by ${actorDisplay(user) || user.role}.`,
      req,
    });

    return this.getComparisonById(comparisonId, user);
  }

  async approveComparison(comparisonId, remarks = '', user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (!PENDING_COMPARISON_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be approved.`);
    }

    const cleanRemarks = remarks?.trim() || `Approved by ${actorDisplay(user) || user.role}.`;

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.APPROVED,
      approved_by_id: user.id,
      approved_at: new Date(),
      approval_remarks: cleanRemarks,
      rejection_reason: null,
      return_reason: null,
    });

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_approved',
        approvalAction: 'APPROVED',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.APPROVED,
        userId: user.id,
        remarks: cleanRemarks,
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_APPROVED',
                'Quotation Comparison Approved',
                `${comparison.comparison_number} has been approved by ${actorDisplay(user) || user.role}. You can now generate the Purchase Order.`,
                'quotation_comparison',
                comparisonId,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async rejectComparison(comparisonId, rejectionReason, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (!PENDING_COMPARISON_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be rejected.`);
    }

    const cleanReason = rejectionReason.trim();

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.REJECTED,
      rejected_by_id: user.id,
      rejected_at: new Date(),
      rejection_reason: cleanReason,
    });

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_rejected',
        approvalAction: 'REJECTED',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.REJECTED,
        userId: user.id,
        remarks: cleanReason,
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_REJECTED',
                'Quotation Comparison Rejected',
                `${comparison.comparison_number} was rejected: ${cleanReason}`,
                'quotation_comparison',
                comparisonId,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async returnForCorrection(comparisonId, returnReason, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (!PENDING_COMPARISON_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be returned for correction.`);
    }

    const cleanReason = returnReason.trim();

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.RETURNED_FOR_CORRECTION,
      return_reason: cleanReason,
      reviewed_by_id: user.id,
      reviewed_at: new Date(),
    });

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_returned',
        approvalAction: 'RETURNED_FOR_CORRECTION',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.RETURNED_FOR_CORRECTION,
        userId: user.id,
        remarks: cleanReason,
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_RETURNED',
                'Quotation Comparison Returned for Correction',
                `${comparison.comparison_number} was returned for correction: ${cleanReason}`,
                'quotation_comparison',
                comparisonId,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async cancelComparison(comparisonId, remarks = '', user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    const role = normalizeRole(user?.role);
    if (role !== ROLES.SUPER_ADMIN && !(role === ROLES.CASE_MANAGER && comparison.created_by_id === user.id)) {
      throw new ApiError(403, 'You do not have permission to cancel this comparison.');
    }
    if (comparison.status === COMPARISON_STATUS.PO_GENERATED) {
      throw new ApiError(409, 'Cannot cancel a comparison after Purchase Order has been generated.');
    }

    await quotationComparisonRepository.update(comparisonId, {
      status: COMPARISON_STATUS.CANCELLED,
    });

    await writeAuditAndApprovalLogs({
      comparisonId,
      auditAction: 'comparison_cancelled',
      approvalAction: 'CANCELLED',
      fromStatus: comparison.status,
      toStatus: COMPARISON_STATUS.CANCELLED,
      userId: user.id,
      remarks: remarks?.trim() || `Comparison ${comparison.comparison_number} cancelled.`,
      req,
    });

    return this.getComparisonById(comparisonId, user);
  }

  async generatePurchaseOrder(comparisonId, overrides = {}, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    const role = normalizeRole(user?.role);
    if (
      role !== ROLES.SUPER_ADMIN &&
      !(role === ROLES.CASE_MANAGER && comparison.created_by_id === user.id)
    ) {
      throw new ApiError(403, 'Only authorized Case Manager or Admin can generate a Purchase Order from this comparison.');
    }

    if (comparison.status === COMPARISON_STATUS.PO_GENERATED || comparison.generated_po_id) {
      throw new ApiError(409, 'A Purchase Order has already been generated for this approved comparison.');
    }

    if (comparison.status !== COMPARISON_STATUS.APPROVED) {
      throw new ApiError(
        409,
        `Purchase Order can only be generated once comparison is APPROVED (current status: ${comparison.status}).`,
      );
    }

    const selectedQuotation = (comparison.quotations || []).find(
      (q) => q.id === comparison.recommended_quotation_id,
    );
    if (!selectedQuotation) {
      throw new ApiError(400, 'Approved comparison is missing the selected vendor quotation.');
    }

    const comparableItems = (selectedQuotation.items || []).filter((item) => !item.is_missing);
    if (!comparableItems.length) {
      throw new ApiError(400, 'Selected quotation does not contain any valid line items for Purchase Order creation.');
    }

    const extraCharges = comparableItems.reduce(
      (sum, item) => roundMoney(sum + Number(item.delivery_charges || 0) + Number(item.other_charges || 0)),
      0,
    );

    const poItems = comparableItems.map((item) => {
      const qty = Number(item.quantity || 1);
      const taxable = Number(item.taxable_amount || 0);
      const netUnitRate = qty > 0 ? roundMoney(taxable / qty) : Number(item.unit_price || 0);
      return {
        itemName: item.item_name,
        description: item.description || item.specifications || '',
        unit: item.unit || 'PCS',
        quantity: qty,
        unitPrice: netUnitRate,
        rate: netUnitRate,
        gstRate: Number(item.gst_rate || 0),
      };
    });

    const pr = comparison.product_request;
    const poPayload = {
      vendorId: selectedQuotation.vendor_id,
      quotationComparisonId: comparison.id,
      selectedQuotationId: selectedQuotation.id,
      ...(pr?.status && ['APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status) && { productRequestId: pr.id }),
      orderDate: overrides.orderDate || new Date().toISOString().slice(0, 10),
      expectedDeliveryDate:
        overrides.expectedDeliveryDate ||
        (pr?.required_date ? new Date(pr.required_date).toISOString().slice(0, 10) : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)),
      deliveryAddress: overrides.deliveryAddress || undefined,
      billingAddress: overrides.billingAddress || undefined,
      paymentTerms: overrides.paymentTerms || selectedQuotation.payment_terms,
      paymentType: overrides.paymentType || 'ONE_TIME',
      installmentDurationMonths: overrides.installmentDurationMonths,
      installments: overrides.installments,
      otherCharges: extraCharges,
      currency: selectedQuotation.currency || comparison.currency || 'INR',
      purchaseRequisitionNumber: pr?.request_number || undefined,
      department: comparison.department || pr?.department,
      requester: comparison.requester_name || pr?.requester_name,
      quotationDate: selectedQuotation.quotation_date
        ? new Date(selectedQuotation.quotation_date).toISOString().slice(0, 10)
        : undefined,
      description:
        overrides.notes ||
        `Generated from approved Quotation Comparison ${comparison.comparison_number} (Quotation ${selectedQuotation.quotation_number}).`,
    };

    const po = await purchaseOrderService.createPurchaseOrder({ ...poPayload, items: poItems }, user, req);

    await writeAuditAndApprovalLogs({
      comparisonId,
      auditAction: 'po_generated',
      approvalAction: 'PO_GENERATED',
      fromStatus: COMPARISON_STATUS.APPROVED,
      toStatus: COMPARISON_STATUS.PO_GENERATED,
      userId: user.id,
      remarks: `Purchase Order ${po.po_number} generated from comparison ${comparison.comparison_number} and quotation ${selectedQuotation.quotation_number}.`,
      newValue: { poId: po.id, poNumber: po.po_number, quotationId: selectedQuotation.id },
      req,
    });

    const recipients = new Set([comparison.created_by_id, comparison.assigned_approver_id].filter(Boolean));
    await Promise.all(
      Array.from(recipients).map((recipientId) =>
        notificationService
          .createNotification(
            recipientId,
            'QUOTATION_COMPARISON_PO_GENERATED',
            'Purchase Order Generated from Quotation Comparison',
            `Purchase Order ${po.po_number} was generated from ${comparison.comparison_number}.`,
            'quotation_comparison',
            comparisonId,
          )
          .catch(() => {}),
      ),
    );

    return {
      comparison: await this.getComparisonById(comparisonId, user),
      purchaseOrder: po,
    };
  }

  async getQuotationDocumentForAccess(comparisonId, quotationId, user) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }
    assertCanViewComparison(comparison, user);

    const quotation = (comparison.quotations || []).find((q) => q.id === quotationId);
    if (!quotation || !quotation.pdf_file_path) {
      throw new ApiError(404, 'Quotation PDF document not found.');
    }

    return {
      filePath: quotation.pdf_file_path,
      originalName: quotation.pdf_original_name || `${quotation.quotation_number || 'quotation'}.pdf`,
      mimeType: quotation.pdf_mime_type || 'application/pdf',
    };
  }

  async getSupportingDocumentForAccess(comparisonId, docId, user) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }
    assertCanViewComparison(comparison, user);

    const docs = Array.isArray(comparison.supporting_documents) ? comparison.supporting_documents : [];
    const target = docs.find((d) => d.id === docId || d.fileName === docId);
    if (!target || !target.filePath) {
      throw new ApiError(404, 'Supporting document not found.');
    }

    return {
      filePath: target.filePath,
      originalName: target.originalName || 'supporting-document.pdf',
      mimeType: target.mimeType || 'application/pdf',
    };
  }
}

export default new QuotationComparisonService();
