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
  ACTIONABLE_APPROVAL_STATUSES,
  COMPARISON_APPROVAL_STAGES,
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

const formatVendorSummary = (vendor) => {
  if (!vendor) return null;
  const registeredAddress = formatVendorAddress(vendor);
  return {
    id: vendor.id,
    name: vendor.name,
    vendorCode: vendor.vendor_code,
    email: vendor.email || null,
    phone: vendor.phone || null,
    contactPerson: vendor.contact_person || null,
    gstNumber: vendor.gst_number || vendor.tax_id || null,
    panNumber: vendor.pan_number || null,
    category: vendor.category || null,
    taxType: vendor.tax_type || null,
    state: vendor.state || null,
    address: registeredAddress,
    registeredAddress,
    billingAddress: vendor.billing_address || registeredAddress || null,
    paymentTerms: vendor.payment_terms || null,
    bankName: vendor.bank_name || null,
    accountHolder: vendor.account_holder || null,
    bankAccountNo: vendor.bank_account_no || null,
    ifscCode: vendor.ifsc_code || null,
    bankBranch: vendor.bank_branch || null,
    status: vendor.status || null,
    approvalStatus: vendor.approval_status || null,
    isActive: vendor.is_active,
  };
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

const formatQuotation = (q, comparisonId, productRequest = null) => {
  const defaultRequestedQty = productRequest
    ? roundQty(
        Math.max(
          0,
          Number(productRequest.quantity || 0) - Number(productRequest.ordered_quantity || 0),
        ) || Number(productRequest.quantity || 0),
      )
    : null;

  const items = (q.items || []).map((item) => ({
    id: item.id,
    lineNumber: item.line_number,
    itemName: item.item_name,
    productCode: item.product_code || productRequest?.product_code || '',
    description: item.description || '',
    specifications: item.specifications || '',
    unit: item.unit || '',
    requestedQuantity: defaultRequestedQty,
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
  const quotedQuantity = roundQty(
    items.reduce((sum, item) => (item.isMissing ? sum : sum + Number(item.quantity || 0)), 0),
  );
  const approvedQuantity = productRequest ? roundQty(Number(productRequest.quantity || 0)) : null;
  const remainingQuantity = productRequest
    ? roundQty(Math.max(0, Number(productRequest.quantity || 0) - Number(productRequest.ordered_quantity || 0)))
    : null;
  const matchesApprovedQuantity =
    approvedQuantity !== null ? Math.abs(quotedQuantity - approvedQuantity) <= 1e-6 : true;
  const exceedsApprovedQuantity =
    remainingQuantity !== null && remainingQuantity > 0
      ? quotedQuantity > remainingQuantity + 1e-6
      : false;

  return {
    id: q.id,
    comparisonId: q.comparison_id || comparisonId,
    vendorId: q.vendor_id,
    vendor: formatVendorSummary(q.vendor),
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
    quantityCheck: {
      approvedQuantity,
      remainingQuantity,
      quotedQuantity,
      matchesApprovedQuantity,
      exceedsApprovedQuantity,
    },
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  };
};

const COMPARISON_STAGE_ORDER = {
  SUBMITTED: 1,
  SUBMITTED_FOR_APPROVAL: 1,
  RESUBMITTED: 2,
  APPROVED_TEAM_LEAD: 3,
  APPROVED_MANAGER: 4,
  APPROVED_FINANCE_HEAD: 5,
  APPROVED_FINAL: 6,
  APPROVED: 6,
  UNDER_REVIEW: 7,
  ON_HOLD: 8,
  RETURNED_FOR_CORRECTION: 9,
  REJECTED: 10,
  PO_GENERATED: 11,
};

const resolveStageByRole = (role) => {
  const normalized = String(role || '').trim().toUpperCase();
  return COMPARISON_APPROVAL_STAGES.find((stage) => stage.role === normalized) || null;
};

const getCurrentComparisonStage = (record) => {
  if (!record) return null;
  if (record.status === COMPARISON_STATUS.PENDING_TEAM_LEAD) {
    return COMPARISON_APPROVAL_STAGES[0];
  }
  if (record.status === COMPARISON_STATUS.PENDING_MANAGER) {
    return COMPARISON_APPROVAL_STAGES[1];
  }
  if (record.status === COMPARISON_STATUS.PENDING_FINANCE_HEAD) {
    return COMPARISON_APPROVAL_STAGES[2];
  }
  if (
    [
      COMPARISON_STATUS.PENDING_APPROVAL,
      COMPARISON_STATUS.UNDER_REVIEW,
      COMPARISON_STATUS.ON_HOLD,
    ].includes(record.status)
  ) {
    return (
      resolveStageByRole(record.required_approval_role) ||
      resolveStageByRole(record.current_approval_level) ||
      COMPARISON_APPROVAL_STAGES[0]
    );
  }
  return null;
};

const getNextComparisonStage = (currentStage) => {
  if (!currentStage) return null;
  const idx = COMPARISON_APPROVAL_STAGES.findIndex((s) => s.role === currentStage.role);
  if (idx === -1 || idx + 1 >= COMPARISON_APPROVAL_STAGES.length) return null;
  return COMPARISON_APPROVAL_STAGES[idx + 1];
};

const buildComparisonApprovalTimeline = (record, rawHistory = []) => {
  const chronological = [...(Array.isArray(rawHistory) ? rawHistory : [])].sort((a, b) => {
    const tDiff = new Date(a.createdAt || a.created_at || 0).getTime() - new Date(b.createdAt || b.created_at || 0).getTime();
    if (tDiff !== 0) return tDiff;
    return (COMPARISON_STAGE_ORDER[a.action] || 99) - (COMPARISON_STAGE_ORDER[b.action] || 99);
  });

  let cycleStartIdx = 0;
  for (let i = chronological.length - 1; i >= 0; i -= 1) {
    if (['SUBMITTED', 'SUBMITTED_FOR_APPROVAL', 'RESUBMITTED'].includes(chronological[i].action)) {
      cycleStartIdx = i;
      break;
    }
  }
  const cycleLogs = chronological.slice(cycleStartIdx);
  const submitLog = cycleLogs.find((entry) =>
    ['SUBMITTED', 'SUBMITTED_FOR_APPROVAL', 'RESUBMITTED'].includes(entry.action),
  );

  const isFinalized = [COMPARISON_STATUS.APPROVED, COMPARISON_STATUS.PO_GENERATED].includes(record.status);
  const isRejected = record.status === COMPARISON_STATUS.REJECTED;
  const isReturned = record.status === COMPARISON_STATUS.RETURNED_FOR_CORRECTION;
  const isOnHold = record.status === COMPARISON_STATUS.ON_HOLD;
  const currentStage = getCurrentComparisonStage(record);
  const currentPendingIdx = currentStage
    ? COMPARISON_APPROVAL_STAGES.findIndex((s) => s.role === currentStage.role)
    : -1;

  const entryPerformedBy = (entry) => entry?.performedBy || actorDisplay(entry?.performed_by) || null;
  const entryPerformedRole = (entry, fallback) => entry?.performedByRole || entry?.performed_by?.role || fallback;
  const entryCreatedAt = (entry) => entry?.createdAt || entry?.created_at || null;
  const entryFromStatus = (entry) => entry?.fromStatus || entry?.from_status || null;

  const approvalTimeline = COMPARISON_APPROVAL_STAGES.map((stage, stageIdx) => {
    const stageApprovedLog = cycleLogs.find(
      (entry) =>
        entry.action === `APPROVED_${stage.role}` ||
        (entry.action === 'APPROVED' &&
          (entryFromStatus(entry) === stage.status ||
            (entryFromStatus(entry) === COMPARISON_STATUS.PENDING_APPROVAL &&
              entryPerformedRole(entry, '') === stage.role))),
    );
    if (stageApprovedLog) {
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'Approved',
        approverName: entryPerformedBy(stageApprovedLog) || (isFinalized ? actorDisplay(record.approved_by) : null),
        approverRole: entryPerformedRole(stageApprovedLog, stage.role),
        decisionAt: entryCreatedAt(stageApprovedLog),
        remarks: stageApprovedLog.remarks || null,
      };
    }

    const matchesStageEntry = (entry) =>
      entryFromStatus(entry) === stage.status ||
      (entryPerformedRole(entry, '') === stage.role &&
        [
          COMPARISON_STATUS.PENDING_APPROVAL,
          COMPARISON_STATUS.UNDER_REVIEW,
          COMPARISON_STATUS.ON_HOLD,
        ].includes(entryFromStatus(entry)));

    const rejectLog = [...cycleLogs]
      .reverse()
      .find((entry) => entry.action === 'REJECTED' && matchesStageEntry(entry));
    if (isRejected && (rejectLog || currentPendingIdx === stageIdx)) {
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'Rejected',
        approverName: entryPerformedBy(rejectLog) || actorDisplay(record.rejected_by),
        approverRole: entryPerformedRole(rejectLog, stage.role),
        decisionAt: entryCreatedAt(rejectLog) || record.rejected_at || null,
        remarks: record.rejection_reason || rejectLog?.remarks || null,
      };
    }

    if (isReturned) {
      const returnLog = [...cycleLogs]
        .reverse()
        .find((entry) => entry.action === 'RETURNED_FOR_CORRECTION' && matchesStageEntry(entry));
      if (returnLog) {
        return {
          level: stage.level,
          role: stage.role,
          label: stage.label,
          status: 'Returned for Correction',
          approverName: entryPerformedBy(returnLog) || actorDisplay(record.reviewed_by),
          approverRole: entryPerformedRole(returnLog, stage.role),
          decisionAt: entryCreatedAt(returnLog) || record.reviewed_at || null,
          remarks: record.return_reason || returnLog.remarks || null,
        };
      }
    }

    if (isOnHold && currentPendingIdx === stageIdx) {
      const holdLog = [...cycleLogs]
        .reverse()
        .find((entry) => entry.action === 'ON_HOLD');
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'On Hold',
        approverName: entryPerformedBy(holdLog) || actorDisplay(record.reviewed_by) || actorDisplay(record.assigned_approver),
        approverRole: entryPerformedRole(holdLog, stage.role),
        decisionAt: entryCreatedAt(holdLog) || record.reviewed_at || null,
        remarks: holdLog?.remarks || record.approval_remarks || null,
      };
    }

    if (currentPendingIdx === stageIdx) {
      const isUnderReview = record.status === COMPARISON_STATUS.UNDER_REVIEW;
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: isUnderReview ? 'Under Review' : 'Pending',
        approverName: actorDisplay(record.assigned_approver),
        approverRole: stage.role,
        decisionAt: isUnderReview ? record.reviewed_at || null : null,
        remarks: null,
      };
    }

    if (currentPendingIdx > stageIdx) {
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'Approved',
        approverName: null,
        approverRole: stage.role,
        decisionAt: null,
        remarks: null,
      };
    }

    if (isFinalized) {
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'Approved',
        approverName: actorDisplay(record.approved_by),
        approverRole: record.approved_by?.role || stage.role,
        decisionAt: record.approved_at || null,
        remarks: record.approval_remarks || 'Finalized',
      };
    }

    if (isRejected) {
      return {
        level: stage.level,
        role: stage.role,
        label: stage.label,
        status: 'Cancelled',
        approverName: null,
        approverRole: stage.role,
        decisionAt: null,
        remarks: null,
      };
    }

    return {
      level: stage.level,
      role: stage.role,
      label: stage.label,
      status: 'Not Started',
      approverName: null,
      approverRole: stage.role,
      decisionAt: null,
      remarks: null,
    };
  });

  const nextStage = getNextComparisonStage(currentStage);
  let nextApprovalStage = null;
  if (currentStage) {
    nextApprovalStage = nextStage ? nextStage.role : 'FINAL_APPROVAL';
  } else if (isFinalized) {
    nextApprovalStage = 'COMPLETED';
  }

  return {
    submittedEvent: record.submitted_at || submitLog
      ? {
          status: submitLog?.action === 'RESUBMITTED' ? 'Resubmitted' : 'Submitted',
          submittedBy: entryPerformedBy(submitLog) || actorDisplay(record.submitted_by) || actorDisplay(record.created_by),
          submittedAt: entryCreatedAt(submitLog) || record.submitted_at || null,
          remarks: submitLog?.remarks || null,
        }
      : null,
    approvalTimeline,
    currentPendingApproverRole: currentStage?.role || null,
    currentApprovalLevel: currentStage?.level || (isFinalized ? COMPARISON_APPROVAL_STAGES.length : null),
    currentApprovalStageLabel: currentStage?.label || (isFinalized ? 'Completed' : null),
    nextApprovalStage,
  };
};

const formatComparison = (record, approvalHistory = null) => {
  const quotations = (record.quotations || []).map((q) =>
    formatQuotation(q, record.id, record.product_request),
  );
  const analytics = buildComparisonAnalytics(quotations);
  const timelineMeta = buildComparisonApprovalTimeline(record, approvalHistory || []);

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
          remainingQuantity: roundQty(
            Math.max(
              0,
              Number(record.product_request.quantity || 0) -
                Number(record.product_request.ordered_quantity || 0),
            ),
          ),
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
    recommendedVendor: formatVendorSummary(record.recommended_vendor),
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
    approvedById: record.approved_by_id || null,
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
    ...timelineMeta,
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

const AUTO_QUOTATION_NUMBER_REGEX = /^QTN-\d{4}-\d+$/i;

const isQuotationNumberTaken = async (candidate) => {
  if (typeof quotationComparisonRepository.findQuotationByNumber === 'function') {
    const found = await quotationComparisonRepository.findQuotationByNumber(candidate);
    if (found) return true;
  }
  if (typeof prisma.vendorQuotation?.findFirst === 'function') {
    const found = await prisma.vendorQuotation.findFirst({
      where: {
        quotation_number: { equals: candidate, mode: 'insensitive' },
        comparison: {
          deleted_at: null,
          status: { not: COMPARISON_STATUS.CANCELLED },
        },
      },
      select: { id: true },
    });
    return Boolean(found);
  }
  return false;
};

const generateQuotationNumber = async () => {
  await ensureQuotationComparisonSchema();
  const year = new Date().getFullYear();
  let nextValue;

  try {
    const rows = await prisma.$queryRaw`SELECT nextval('vendor_quotation_number_seq')::bigint AS value`;
    nextValue = Number(rows?.[0]?.value || 0);
  } catch {
    let last = null;
    if (typeof prisma.vendorQuotation?.findFirst === 'function') {
      last = await prisma.vendorQuotation.findFirst({
        where: { quotation_number: { startsWith: `QTN-${year}-` } },
        orderBy: { quotation_number: 'desc' },
        select: { quotation_number: true },
      });
    }
    const match = last?.quotation_number?.match(/(\d+)$/);
    nextValue = (match ? parseInt(match[1], 10) : 0) + 1;
  }

  let candidate = `QTN-${year}-${String(nextValue).padStart(4, '0')}`;
  while (await isQuotationNumberTaken(candidate)) {
    try {
      const rows = await prisma.$queryRaw`SELECT nextval('vendor_quotation_number_seq')::bigint AS value`;
      const seqVal = Number(rows?.[0]?.value || 0);
      nextValue = seqVal > nextValue ? seqVal : nextValue + 1;
    } catch {
      nextValue += 1;
    }
    candidate = `QTN-${year}-${String(nextValue).padStart(4, '0')}`;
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
  if (record.created_by_id === user.id && role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You cannot approve or decide on a quotation comparison you submitted.');
  }
  if (role === ROLES.SUPER_ADMIN) return;

  const currentStage = getCurrentComparisonStage(record);
  const requiredRole = currentStage?.role || record.required_approval_role;
  const matchesStageRole = requiredRole && requiredRole === role;
  const isDirectlyAssignedSameRole =
    record.assigned_approver_id === user.id && (!requiredRole || requiredRole === role);

  if (!matchesStageRole && !isDirectlyAssignedSameRole) {
    throw new ApiError(
      403,
      `You are not authorized to act on this comparison at its current stage. Required approval role: ${requiredRole}.`,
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

const assertEligibleProductRequestForComparison = async (
  productRequest,
  user,
  excludeComparisonId = null,
) => {
  if (!productRequest || productRequest.deleted_at) {
    throw new ApiError(404, 'Selected Purchase Request not found.');
  }

  if (normalizeRole(user?.role) === ROLES.CASE_MANAGER && productRequest.created_by_id !== user.id) {
    throw new ApiError(403, 'You can only create comparisons for your own Purchase Requests.');
  }

  if (!['APPROVED', 'PARTIALLY_ORDERED'].includes(productRequest.status)) {
    throw new ApiError(
      400,
      `Purchase Request ${productRequest.request_number} must be fully approved before creating a comparison (current status: ${productRequest.status}).`,
    );
  }

  const remainingQty = roundQty(
    Number(productRequest.quantity || 0) - Number(productRequest.ordered_quantity || 0),
  );
  if (remainingQty <= 0) {
    throw new ApiError(
      400,
      `Purchase Request ${productRequest.request_number} has no remaining quantity available for comparison.`,
    );
  }

  if (typeof quotationComparisonRepository.findActiveByProductRequestId === 'function') {
    const existingActive = await quotationComparisonRepository.findActiveByProductRequestId(
      productRequest.id,
      excludeComparisonId,
    );
    if (existingActive) {
      throw new ApiError(
        409,
        `A quotation comparison (${existingActive.comparison_number}) already exists for Purchase Request ${productRequest.request_number}.`,
      );
    }
  }
};

class QuotationComparisonService {
  getApprovalConfig() {
    return paymentApprovalService.getApprovalConfig();
  }

  async getNextQuotationNumber() {
    const quotationNumber = await generateQuotationNumber();
    return { quotationNumber };
  }

  async listComparisons(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 10);
    const role = normalizeRole(user?.role);

    const baseWhere = {
      deleted_at: null,
      ...(role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
    };

    const statusFilter = query.status
      ? query.status === COMPARISON_STATUS.PENDING_APPROVAL
        ? { status: { in: PENDING_COMPARISON_STATUSES } }
        : { status: query.status }
      : {};

    const where = {
      ...baseWhere,
      ...(query.department && { department: { equals: query.department, mode: 'insensitive' } }),
      ...statusFilter,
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
    await assertEligibleProductRequestForComparison(productRequest, user);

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
        referenceNumber: comparisonNumber,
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
      await assertEligibleProductRequestForComparison(pr, user, id);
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
            payload.quotationNumber &&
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

      let resolvedQuotationNumber;
      if (existingQuotation) {
        // Retain original quotation number when editing an existing quotation
        resolvedQuotationNumber = existingQuotation.quotation_number;
      } else {
        const incomingNumber = String(payload.quotationNumber || '').trim();
        if (!incomingNumber) {
          resolvedQuotationNumber = await generateQuotationNumber();
        } else if (AUTO_QUOTATION_NUMBER_REGEX.test(incomingNumber)) {
          const takenGlobally = await isQuotationNumberTaken(incomingNumber);
          resolvedQuotationNumber = takenGlobally ? await generateQuotationNumber() : incomingNumber;
        } else {
          const duplicate = await quotationComparisonRepository.findDuplicateQuotationNumber({
            vendorId: payload.vendorId,
            quotationNumber: incomingNumber,
            excludeQuotationId: null,
          });
          if (duplicate) {
            throw new ApiError(
              409,
              `Duplicate quotation number "${incomingNumber}" already exists for ${vendor.name} in ${duplicate.comparison?.comparison_number || 'another comparison'}.`,
            );
          }
          resolvedQuotationNumber = incomingNumber;
        }
      }

      if (!existingQuotation && !file) {
        throw new ApiError(400, 'Quotation PDF file is required when adding a vendor quotation.');
      }

      const { items, totals } = calculateQuotationItemsAndTotals(payload.items);
      if (comparison.product_request) {
        const remainingPrQty = roundQty(
          Number(comparison.product_request.quantity || 0) -
            Number(comparison.product_request.ordered_quantity || 0),
        );
        const totalQuotedQty = roundQty(
          items.reduce((sum, item) => (item.is_missing ? sum : sum + Number(item.quantity || 0)), 0),
        );
        if (remainingPrQty > 0 && totalQuotedQty > remainingPrQty + 1e-6) {
          throw new ApiError(
            400,
            `Quoted quantity (${totalQuotedQty}) cannot exceed remaining approved Purchase Request quantity (${remainingPrQty}).`,
          );
        }
      }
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
          quotation_number: resolvedQuotationNumber,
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
            newValue: { vendorId: vendor.id, vendorName: vendor.name, quotationNumber: resolvedQuotationNumber },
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
            remarks: `Quotation PDF "${file.originalname}" uploaded for ${vendor.name} (${resolvedQuotationNumber}).`,
            newValue: {
              comparisonNumber: comparison.comparison_number,
              referenceNumber: comparison.comparison_number,
              quotationNumber: resolvedQuotationNumber,
              vendorId: vendor.id,
              vendorName: vendor.name,
            },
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
            remarks: `Quotation ${resolvedQuotationNumber} for ${vendor.name} updated (Grand Total: ${totals.grandTotal}).`,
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

      const lowestGrandTotal = (comparison.quotations || []).reduce((min, q) => {
        const gt = Number(q.grand_total || 0);
        return gt > 0 && gt < min ? gt : min;
      }, Infinity);
      const selectedGrandTotal = Number(selectedQuotation.grand_total || 0);
      const cleanSelectionReason = String(payload.selectionReason || '').trim();
      if (cleanSelectionReason.length < 5) {
        throw new ApiError(400, 'Recommendation justification must be at least 5 characters.');
      }
      if (
        Number.isFinite(lowestGrandTotal) &&
        selectedGrandTotal > lowestGrandTotal + 0.005 &&
        cleanSelectionReason.length < 15
      ) {
        throw new ApiError(
          400,
          'Selected vendor quotation is higher than the lowest quotation; please provide a clear justification (at least 15 characters) explaining this recommendation.',
        );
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
        recommended_amount: selectedGrandTotal,
        selection_reason: cleanSelectionReason,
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
        remarks: `Recommended ${selectedQuotation.vendor?.name || selectedQuotation.vendor_id} (${selectedQuotation.quotation_number}) for ${selectedQuotation.grand_total}. Reason: ${cleanSelectionReason}`,
        newValue: {
          comparisonNumber: comparison.comparison_number,
          referenceNumber: comparison.comparison_number,
          recommendedVendorId: selectedQuotation.vendor_id,
          vendorId: selectedQuotation.vendor_id,
          vendorName: selectedQuotation.vendor?.name || null,
          recommendedQuotationId: selectedQuotation.id,
          quotationNumber: selectedQuotation.quotation_number,
          recommendedAmount: selectedGrandTotal,
        },
        req,
      });

      return this.getComparisonById(comparisonId, user);
    } catch (error) {
      files.forEach((f) => removeQuotationFile(f.path));
      throw error;
    }
  }

  async _notifyRoleUsers({
    role,
    fallbackUser = null,
    type,
    title,
    message,
    entityId,
    excludeUserId = null,
  }) {
    const recipientIds = new Set();
    if (fallbackUser?.id) {
      recipientIds.add(fallbackUser.id);
    }
    try {
      const roleUsers = await notificationService.getActiveUsersByRole(role);
      if (Array.isArray(roleUsers)) {
        roleUsers.forEach((u) => {
          if (u?.id) recipientIds.add(u.id);
        });
      }
    } catch {
      // Safe fallback when mock environment does not query users
    }
    if (excludeUserId) {
      recipientIds.delete(excludeUserId);
    }

    await Promise.all(
      Array.from(recipientIds).map((recipientId) =>
        notificationService
          .createNotification(
            recipientId,
            type,
            title,
            message,
            'quotation_comparison',
            entityId,
            role,
            entityId,
          )
          .catch(() => {}),
      ),
    );
  }

  async submitForApproval(comparisonId, remarks = '', user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    const role = normalizeRole(user?.role);
    if (role !== ROLES.SUPER_ADMIN && !(role === ROLES.CASE_MANAGER && comparison.created_by_id === user.id)) {
      throw new ApiError(403, 'You do not have permission to submit this quotation comparison.');
    }
    if (!EDITABLE_COMPARISON_STATUSES.includes(comparison.status)) {
      throw new ApiError(
        409,
        `Quotation comparison ${comparison.comparison_number} has already been submitted or finalized (current status: ${comparison.status}). Duplicate submission is not allowed.`,
      );
    }

    if (!['APPROVED', 'PARTIALLY_ORDERED'].includes(comparison.product_request?.status)) {
      throw new ApiError(
        400,
        `Purchase Request ${comparison.product_request?.request_number || ''} must be fully approved before submitting this comparison (current status: ${comparison.product_request?.status || 'UNKNOWN'}).`,
      );
    }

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
    const cleanSelectionReason = String(comparison.selection_reason || '').trim();
    if (
      !comparison.recommended_vendor_id ||
      !selectedQuotation ||
      cleanSelectionReason.length < 5
    ) {
      throw new ApiError(
        400,
        'Please complete the Vendor Recommendation section (select vendor and provide recommendation justification) before submitting for approval.',
      );
    }

    const recommendedAmount = Number(selectedQuotation.grand_total || comparison.recommended_amount || 0);
    if (recommendedAmount <= 0) {
      throw new ApiError(400, 'Recommended quotation amount must be greater than zero.');
    }

    const lowestGrandTotal = quotations.reduce((min, q) => {
      const gt = Number(q.grand_total || 0);
      return gt > 0 && gt < min ? gt : min;
    }, Infinity);
    if (Number.isFinite(lowestGrandTotal) && recommendedAmount > lowestGrandTotal + 0.005 && cleanSelectionReason.length < 15) {
      throw new ApiError(
        400,
        'Selected vendor quotation is higher than the lowest quotation; please enter a clear recommendation justification (at least 15 characters) before submitting.',
      );
    }

    // Sequential 3-level workflow: Team Lead (L1) -> Manager (L2) -> Finance Head (L3)
    const firstStage = COMPARISON_APPROVAL_STAGES[0];
    const teamLeadApprover = await findEligibleApprover(firstStage.role);
    if (!teamLeadApprover) {
      throw new ApiError(
        500,
        `No active ${firstStage.label} approver found in the system. Please configure an active ${firstStage.label} before submitting.`,
      );
    }

    const isResubmission = comparison.status === COMPARISON_STATUS.RETURNED_FOR_CORRECTION;
    const approvalAction = isResubmission ? 'RESUBMITTED' : 'SUBMITTED';
    const cleanSubmitRemarks =
      remarks?.trim() ||
      (isResubmission
        ? `Comparison ${comparison.comparison_number} resubmitted for ${firstStage.label} approval.`
        : `Comparison ${comparison.comparison_number} submitted for ${firstStage.label} approval (assigned to ${actorDisplay(teamLeadApprover)}).`);

    const submittedRecord = await quotationComparisonRepository.updateIfStatus(
      comparisonId,
      EDITABLE_COMPARISON_STATUSES,
      {
        status: firstStage.status,
        required_approval_role: firstStage.role,
        assigned_approver_id: teamLeadApprover.id,
        submitted_by_id: user.id,
        submitted_at: new Date(),
        reviewed_by_id: null,
        reviewed_at: null,
        approved_by_id: null,
        approved_at: null,
        rejected_by_id: null,
        rejected_at: null,
        approval_remarks: null,
        return_reason: null,
        rejection_reason: null,
      },
    );
    if (!submittedRecord) {
      throw new ApiError(
        409,
        `Quotation comparison ${comparison.comparison_number} has already been submitted. Duplicate submission is not allowed.`,
      );
    }

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: isResubmission ? 'comparison_resubmitted' : 'comparison_submitted',
        approvalAction,
        fromStatus: comparison.status,
        toStatus: firstStage.status,
        userId: user.id,
        remarks: cleanSubmitRemarks,
        newValue: {
          comparisonNumber: comparison.comparison_number,
          referenceNumber: comparison.comparison_number,
          stageLevel: firstStage.level,
          requiredApprovalRole: firstStage.role,
          assignedApproverId: teamLeadApprover.id,
          recommendedAmount,
        },
        req,
      }),
      this._notifyRoleUsers({
        role: firstStage.role,
        fallbackUser: teamLeadApprover,
        type: 'QUOTATION_COMPARISON_APPROVAL_REQUIRED',
        title: `${firstStage.label} Approval Required`,
        message: `${comparison.comparison_number} (Recommended: ${selectedQuotation.vendor?.name || 'Vendor'}, ${comparison.currency} ${recommendedAmount.toLocaleString('en-IN')}) is awaiting Team Lead approval.`,
        entityId: comparisonId,
        excludeUserId: user.id,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_SUBMITTED',
                isResubmission ? 'Comparison Resubmitted for Approval' : 'Comparison Submitted for Approval',
                `${comparison.comparison_number} has been submitted for ${firstStage.label} approval.`,
                'quotation_comparison',
                comparisonId,
                'CASE_MANAGER',
                comparisonId,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async startReview(comparisonId, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (!PENDING_COMPARISON_STATUSES.includes(comparison.status) || comparison.status === COMPARISON_STATUS.UNDER_REVIEW) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be marked Under Review.`);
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
    if (!ACTIONABLE_APPROVAL_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be approved.`);
    }

    const currentStage = getCurrentComparisonStage(comparison) || COMPARISON_APPROVAL_STAGES[0];
    const nextStage = getNextComparisonStage(currentStage);
    const isFinalApproval = !nextStage;
    const cleanRemarks = remarks?.trim() || `Approved at ${currentStage.label} stage by ${actorDisplay(user) || user.role}.`;

    let nextApprover = null;
    if (nextStage) {
      nextApprover = await findEligibleApprover(nextStage.role);
      if (!nextApprover) {
        throw new ApiError(
          500,
          `No active ${nextStage.label} approver found in the system. Please configure an active ${nextStage.label} before advancing approval.`,
        );
      }
    }

    const nextStatus = isFinalApproval ? COMPARISON_STATUS.APPROVED : nextStage.status;

    const updatedApprove = await quotationComparisonRepository.updateIfStatus(
      comparisonId,
      [comparison.status],
      {
        status: nextStatus,
        required_approval_role: isFinalApproval ? currentStage.role : nextStage.role,
        assigned_approver_id: isFinalApproval ? null : nextApprover.id,
        reviewed_by_id: user.id,
        reviewed_at: new Date(),
        approval_remarks: cleanRemarks,
        rejection_reason: null,
        return_reason: null,
        ...(isFinalApproval && {
          approved_by_id: user.id,
          approved_at: new Date(),
        }),
      },
    );
    if (!updatedApprove) {
      throw new ApiError(409, 'Comparison status changed concurrently. Please refresh and try again.');
    }

    const stageApprovalAction = `APPROVED_${currentStage.role}`;
    const vendorName = comparison.recommended_vendor?.name || 'Recommended Vendor';
    const amountDisplay = `${comparison.currency || 'INR'} ${Number(comparison.recommended_amount || 0).toLocaleString('en-IN')}`;

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: isFinalApproval ? 'comparison_approved' : `comparison_approved_${currentStage.role.toLowerCase()}`,
        approvalAction: stageApprovalAction,
        fromStatus: comparison.status,
        toStatus: nextStatus,
        userId: user.id,
        remarks: cleanRemarks,
        newValue: {
          completedStage: currentStage.role,
          nextStage: nextStage?.role || 'COMPLETED',
          nextApproverId: nextApprover?.id || null,
        },
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                isFinalApproval ? 'QUOTATION_COMPARISON_APPROVED' : 'QUOTATION_COMPARISON_STAGE_APPROVED',
                isFinalApproval
                  ? 'Quotation Comparison Finally Approved'
                  : `Comparison Approved by ${currentStage.label}`,
                isFinalApproval
                  ? `${comparison.comparison_number} (${vendorName}, ${amountDisplay}) received final approval from Finance Head. You can now generate the Purchase Order.`
                  : `${comparison.comparison_number} was approved by ${currentStage.label} and routed to ${nextStage.label}.`,
                'quotation_comparison',
                comparisonId,
                'CASE_MANAGER',
                comparisonId,
              )
              .catch(() => {}),
          ]
        : []),
      ...(nextStage && nextApprover
        ? [
            this._notifyRoleUsers({
              role: nextStage.role,
              fallbackUser: nextApprover,
              type: 'QUOTATION_COMPARISON_APPROVAL_REQUIRED',
              title: `${nextStage.label} Approval Required`,
              message: `${comparison.comparison_number} (${vendorName}, ${amountDisplay}) passed ${currentStage.label} review and requires ${nextStage.label} approval.`,
              entityId: comparisonId,
              excludeUserId: user.id,
            }),
          ]
        : []),
    ]);

    return this.getComparisonById(comparisonId, user);
  }

  async holdComparison(comparisonId, holdReason, user, req = null) {
    const comparison = await quotationComparisonRepository.findById(comparisonId);
    if (!comparison || comparison.deleted_at) {
      throw new ApiError(404, 'Quotation comparison not found.');
    }

    assertCanApproveComparison(comparison, user);
    if (!PENDING_COMPARISON_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be placed on hold.`);
    }

    const cleanReason = holdReason.trim();
    const currentStage = getCurrentComparisonStage(comparison) || COMPARISON_APPROVAL_STAGES[0];

    const updatedHold = await quotationComparisonRepository.updateIfStatus(
      comparisonId,
      PENDING_COMPARISON_STATUSES,
      {
        status: COMPARISON_STATUS.ON_HOLD,
        required_approval_role: currentStage.role,
        reviewed_by_id: user.id,
        reviewed_at: new Date(),
        approval_remarks: cleanReason,
      },
    );
    if (!updatedHold) {
      throw new ApiError(409, 'Comparison status changed concurrently. Please refresh and try again.');
    }

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_on_hold',
        approvalAction: 'ON_HOLD',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.ON_HOLD,
        userId: user.id,
        remarks: cleanReason,
        newValue: {
          stageRole: currentStage.role,
          holdReason: cleanReason,
        },
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_ON_HOLD',
                'Quotation Comparison Placed On Hold',
                `${comparison.comparison_number} was placed on hold by ${currentStage.label}: ${cleanReason}`,
                'quotation_comparison',
                comparisonId,
                'CASE_MANAGER',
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
    if (!ACTIONABLE_APPROVAL_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be rejected.`);
    }

    const cleanReason = rejectionReason.trim();
    const currentStage = getCurrentComparisonStage(comparison);

    const updatedReject = await quotationComparisonRepository.updateIfStatus(
      comparisonId,
      ACTIONABLE_APPROVAL_STATUSES,
      {
        status: COMPARISON_STATUS.REJECTED,
        rejected_by_id: user.id,
        rejected_at: new Date(),
        rejection_reason: cleanReason,
      },
    );
    if (!updatedReject) {
      throw new ApiError(409, 'Comparison status changed concurrently. Please refresh and try again.');
    }

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_rejected',
        approvalAction: 'REJECTED',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.REJECTED,
        userId: user.id,
        remarks: cleanReason,
        newValue: { rejectedAtStage: currentStage?.role || comparison.required_approval_role },
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_REJECTED',
                'Quotation Comparison Rejected',
                `${comparison.comparison_number} was rejected by ${currentStage?.label || user.role}: ${cleanReason}`,
                'quotation_comparison',
                comparisonId,
                'CASE_MANAGER',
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
    if (!ACTIONABLE_APPROVAL_STATUSES.includes(comparison.status)) {
      throw new ApiError(409, `Comparison in status "${comparison.status}" cannot be returned for correction.`);
    }

    const cleanReason = returnReason.trim();
    const currentStage = getCurrentComparisonStage(comparison);

    const updatedReturn = await quotationComparisonRepository.updateIfStatus(
      comparisonId,
      ACTIONABLE_APPROVAL_STATUSES,
      {
        status: COMPARISON_STATUS.RETURNED_FOR_CORRECTION,
        return_reason: cleanReason,
        reviewed_by_id: user.id,
        reviewed_at: new Date(),
        required_approval_role: null,
        assigned_approver_id: null,
      },
    );
    if (!updatedReturn) {
      throw new ApiError(409, 'Comparison status changed concurrently. Please refresh and try again.');
    }

    await Promise.all([
      writeAuditAndApprovalLogs({
        comparisonId,
        auditAction: 'comparison_returned',
        approvalAction: 'RETURNED_FOR_CORRECTION',
        fromStatus: comparison.status,
        toStatus: COMPARISON_STATUS.RETURNED_FOR_CORRECTION,
        userId: user.id,
        remarks: cleanReason,
        newValue: { returnedByStage: currentStage?.role || comparison.required_approval_role },
        req,
      }),
      ...(comparison.created_by_id
        ? [
            notificationService
              .createNotification(
                comparison.created_by_id,
                'QUOTATION_COMPARISON_RETURNED',
                'Quotation Comparison Returned for Correction',
                `${comparison.comparison_number} was returned for correction by ${currentStage?.label || user.role}: ${cleanReason}`,
                'quotation_comparison',
                comparisonId,
                'CASE_MANAGER',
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

    const deliveryCharges = comparableItems.reduce(
      (sum, item) => roundMoney(sum + Number(item.delivery_charges || 0)),
      0,
    );
    const otherCharges = comparableItems.reduce(
      (sum, item) => roundMoney(sum + Number(item.other_charges || 0)),
      0,
    );
    const extraCharges = roundMoney(deliveryCharges + otherCharges);
    const rebateTotal = comparableItems.reduce(
      (sum, item) => roundMoney(sum + Number(item.discount || 0)),
      0,
    );

    const pr = comparison.product_request;
    const requestedTotalQty = pr
      ? roundQty(Math.max(0, Number(pr.quantity || 0) - Number(pr.ordered_quantity || 0)) || Number(pr.quantity || 0))
      : null;

    const poItems = comparableItems.map((item) => {
      const quotedQty = Number(item.quantity || 1);
      const effectiveQty = requestedTotalQty !== null && comparableItems.length === 1
        ? requestedTotalQty
        : quotedQty;
      const taxable = Number(item.taxable_amount || 0);
      const netUnitRate = quotedQty > 0 ? roundMoney(taxable / quotedQty) : Number(item.unit_price || 0);
      return {
        itemCode: pr?.product_code || undefined,
        itemName: item.item_name,
        description: item.description || pr?.product_description || '',
        specifications: item.specifications || item.spec_difference || pr?.business_justification || '',
        requestedQuantity: requestedTotalQty ?? quotedQty,
        quotedQuantity: quotedQty,
        quotationRebate: Number(item.discount || 0),
        unit: item.unit || pr?.unit || 'PCS',
        quantity: effectiveQty,
        unitPrice: netUnitRate,
        rate: netUnitRate,
        gstRate: Number(item.gst_rate || 0),
        deliveryCharges: Number(item.delivery_charges || 0),
        otherCharges: Number(item.other_charges || 0),
      };
    });

    const deliveryTermsParts = [
      selectedQuotation.delivery_timeline ? `Delivery Timeline: ${selectedQuotation.delivery_timeline}` : null,
      selectedQuotation.warranty ? `Warranty: ${selectedQuotation.warranty}` : null,
    ].filter(Boolean);

    const poPayload = {
      vendorId: selectedQuotation.vendor_id,
      quotationComparisonId: comparison.id,
      selectedQuotationId: selectedQuotation.id,
      ...(pr?.status && ['APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status) && { productRequestId: pr.id }),
      orderDate: overrides.orderDate || new Date().toISOString().slice(0, 10),
      expectedDeliveryDate:
        overrides.expectedDeliveryDate ||
        (pr?.required_date
          ? new Date(pr.required_date).toISOString().slice(0, 10)
          : selectedQuotation.delivery_days
            ? new Date(Date.now() + Number(selectedQuotation.delivery_days) * 86400000).toISOString().slice(0, 10)
            : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)),
      deliveryAddress: overrides.deliveryAddress || undefined,
      billingAddress: overrides.billingAddress || undefined,
      paymentTerms: overrides.paymentTerms || selectedQuotation.payment_terms,
      deliveryTerms: deliveryTermsParts.join(' | ') || undefined,
      warranty: selectedQuotation.warranty || undefined,
      ...(selectedQuotation.warranty_months !== null && selectedQuotation.warranty_months !== undefined && {
        warrantyMonths: Number(selectedQuotation.warranty_months),
      }),
      deliveryTimeline: selectedQuotation.delivery_timeline || undefined,
      ...(selectedQuotation.delivery_days !== null && selectedQuotation.delivery_days !== undefined && {
        deliveryDays: Number(selectedQuotation.delivery_days),
      }),
      quotationNumber: selectedQuotation.quotation_number,
      ...(selectedQuotation.valid_until && {
        quotationValidUntil: new Date(selectedQuotation.valid_until).toISOString().slice(0, 10),
      }),
      comparisonNumber: comparison.comparison_number,
      quotationRebateTotal: rebateTotal,
      deliveryCharges,
      paymentType: overrides.paymentType || 'ONE_TIME',
      installmentDurationMonths: overrides.installmentDurationMonths,
      installments: overrides.installments,
      otherCharges: extraCharges,
      currency: selectedQuotation.currency || comparison.currency || 'INR',
      purchaseRequisitionNumber: pr?.request_number || undefined,
      department: comparison.department || pr?.department,
      requester: comparison.requester_name || pr?.requester_name,
      buyer: overrides.buyer || actorDisplay(user) || undefined,
      quotationDate: selectedQuotation.quotation_date
        ? new Date(selectedQuotation.quotation_date).toISOString().slice(0, 10)
        : undefined,
      description:
        overrides.notes ||
        `Generated from approved Quotation Comparison ${comparison.comparison_number} (Quotation ${selectedQuotation.quotation_number}).${deliveryTermsParts.length ? ` ${deliveryTermsParts.join(', ')}.` : ''}`,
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
