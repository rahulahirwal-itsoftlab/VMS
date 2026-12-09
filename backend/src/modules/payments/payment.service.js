import ApiError from '../../utils/ApiError.js';
import paymentRepository from './payment.repository.js';
import invoiceRepository from '../invoices/invoice.repository.js';
import approvalRepository from '../approvals/approval.repository.js';
import notificationService from '../notifications/notification.service.js';
import { providerRegistry } from './providers/payment-provider.factory.js';
import {
  assertValidTransactionReference,
  assertNoDuplicateTransactionReference,
  normalizeTransactionReference,
} from './payment-utr.utils.js';
import { ROLES } from '../../zodSchema/index.js';
import { INVOICE_STATUS } from '../invoices/invoice.service.js';
import prisma from '../../config/prisma.js';
import { createAuditEntrySafely } from '../../utils/audit-helper.js';
// Lazy-loaded to avoid circular dependency
let _paymentApprovalService = null;
const getPaymentApprovalService = async () => {
  if (!_paymentApprovalService) {
    const mod = await import('../payment-approvals/payment-approval.service.js');
    _paymentApprovalService = mod.default;
  }
  return _paymentApprovalService;
};

export const PAYMENT_STATUS = {
  PENDING: 'PENDING',
  INITIATED: 'INITIATED',
  PROCESSING: 'PROCESSING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  RETURNED: 'RETURNED',
  REFUNDED: 'REFUNDED',
  PARTIALLY_PAID: 'PARTIALLY_PAID',
  COMPLETED: 'COMPLETED',
};

export const THREE_WAY_MATCH_STATUS = {
  PENDING: 'PENDING',
  MATCHED: 'MATCHED',
  MISMATCH: 'MISMATCH',
  FAILED: 'FAILED',
};

// ─── Dynamic Approval Limit Configurations ────────────────────────────────────
// Read limits dynamically from environment variables or system configuration defaults
export const TEAM_LEAD_PAYMENT_APPROVAL_MAX = Number(
  process.env.TEAM_LEAD_PAYMENT_APPROVAL_MAX || process.env.PAYMENT_TEAM_LEAD_APPROVAL_MAX || 10000,
);

export const FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD = Number(
  process.env.FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD || 100000,
);

/**
 * Determine the required approval role based on amount and currency.
 *
 * Rules:
 * - Currency non-INR -> FINANCE_HEAD
 * - Amount <= 10,000 INR -> TEAM_LEAD
 * - Above 10,000 up to 1,00,000 INR -> MANAGER
 * - Above 1,00,000 INR -> FINANCE_HEAD
 */
export const getRequiredPaymentApprovalRole = (amount, currency = 'INR') => {
  if (String(currency || 'INR').toUpperCase() !== 'INR') {
    return ROLES.FINANCE_HEAD;
  }

  const paymentAmount = Number(amount || 0);
  if (paymentAmount <= TEAM_LEAD_PAYMENT_APPROVAL_MAX) return ROLES.TEAM_LEAD;
  if (paymentAmount <= FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD) return ROLES.MANAGER;
  return ROLES.FINANCE_HEAD;
};

export const requiresFinanceHeadApproval = (amount, currency = 'INR') =>
  getRequiredPaymentApprovalRole(amount, currency) === ROLES.FINANCE_HEAD;

export const getPaymentApprovalBand = (amount, currency = 'INR') => {
  const role = getRequiredPaymentApprovalRole(amount, currency);
  if (role === ROLES.TEAM_LEAD) return `INR 0-${TEAM_LEAD_PAYMENT_APPROVAL_MAX.toLocaleString('en-IN')}`;
  if (role === ROLES.MANAGER)
    return `INR ${(TEAM_LEAD_PAYMENT_APPROVAL_MAX + 1).toLocaleString('en-IN')}-${FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD.toLocaleString('en-IN')}`;
  return String(currency || 'INR').toUpperCase() === 'INR'
    ? `Above INR ${FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD.toLocaleString('en-IN')}`
    : 'Non-INR Finance Head review';
};

/**
 * Build Prisma where clause to filter payments assigned to a given approver role.
 */
export const paymentWhereForApprovalRole = (role) => {
  if (role === ROLES.TEAM_LEAD) {
    return {
      currency: 'INR',
      amount: { lte: TEAM_LEAD_PAYMENT_APPROVAL_MAX },
    };
  }
  if (role === ROLES.MANAGER) {
    return {
      currency: 'INR',
      amount: {
        gt: TEAM_LEAD_PAYMENT_APPROVAL_MAX,
        lte: FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD,
      },
    };
  }
  if (role === ROLES.FINANCE_HEAD) {
    return {
      OR: [
        { currency: { not: 'INR' } },
        { amount: { gt: FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD } },
      ],
    };
  }
  return undefined;
};

/**
 * Decorate payment with structured presentation data required by Task 2.
 */
const decoratePayment = (payment) => {
  if (!payment) return null;
  const amount = Number(payment.amount || 0);
  const currency = payment.currency || 'INR';
  const requiredRole = getRequiredPaymentApprovalRole(amount, currency);
  const priority =
    requiredRole === ROLES.FINANCE_HEAD || amount > FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD ? 'High' : 'Normal';

  const creatorName = payment.created_by
    ? `${payment.created_by.first_name || ''} ${payment.created_by.last_name || ''}`.trim() || payment.created_by.email
    : 'System';
  const approverName = payment.approved_by
    ? `${payment.approved_by.first_name || ''} ${payment.approved_by.last_name || ''}`.trim() || payment.approved_by.email
    : null;
  const processedByName = payment.processed_by
    ? `${payment.processed_by.first_name || ''} ${payment.processed_by.last_name || ''}`.trim() || payment.processed_by.email
    : null;

  // ── Installment Progress (derived from DB, not calculated on frontend) ────────
  const poInstallments = payment.purchase_order?.installments || [];
  const poPaymentType  = payment.purchase_order?.payment_type || 'ONE_TIME';
  const isInstallment  = poPaymentType === 'INSTALLMENT' || payment.payment_type === 'INSTALLMENT';
  const sortedPoInsts  = [...poInstallments].sort((a, b) => a.installment_number - b.installment_number);
  const totalInstallments     = sortedPoInsts.length;
  const paidInstallments      = sortedPoInsts.filter((i) => i.status === 'PAID' || Number(i.remaining_amount) <= 0.01).length;
  const remainingInstallments = Math.max(0, totalInstallments - paidInstallments);
  const nextPayableInst       = sortedPoInsts.find((i) => i.status !== 'PAID' && Number(i.remaining_amount ?? i.amount) > 0.01);
  const totalAmount           = payment.consolidatedTotalAmount !== undefined
    ? Number(payment.consolidatedTotalAmount)
    : Number(payment.invoice?.invoice_total || payment.purchase_order?.amount || amount);
  const totalPaidAmount       = payment.consolidatedPaidAmount !== undefined 
    ? Number(payment.consolidatedPaidAmount) 
    : (isInstallment ? sortedPoInsts.reduce((sum, i) => sum + Number(i.paid_amount || 0), 0) : Number(payment.invoice?.paid_amount ?? payment.amount ?? 0));
  const totalRemainingAmount  = payment.consolidatedRemainingAmount !== undefined 
    ? Number(payment.consolidatedRemainingAmount) 
    : (isInstallment ? sortedPoInsts.reduce((sum, i) => sum + Number(i.remaining_amount ?? i.amount ?? 0), 0) : Math.max(0, totalAmount - totalPaidAmount));

  const grnNumber =
    payment.three_way_match?.grn_snapshot?.grnNumber ||
    payment.three_way_match?.grn_snapshot?.grn_number ||
    payment.three_way_match?.grn?.grn_number ||
    payment.invoice?.tax_summary?.grnNumber ||
    payment.grnNumber ||
    null;

  return {
    ...payment,
    paymentNumber: payment.payment_number,
    invoiceNumber: payment.invoice?.invoice_number || payment.invoice_number || null,
    grnNumber, providerTransactionId: payment.provider_transaction_id || null,
    invoiceId: payment.invoice_id || null,
    purchaseOrderNumber: payment.purchase_order?.po_number || payment.po_number || null,
    vendorName: payment.vendor?.name || payment.vendor_name || null,
    vendorCode: payment.vendor?.vendor_code || payment.vendor_code || null,
    requestedAmount: amount,
    currency,
    requestedBy: creatorName,
    requestedById: payment.created_by_id,
    requestDate: payment.created_at,
    currentStatus: payment.status,
    approvalStatus: payment.approval_status || payment.approvalStatus || 'PENDING',
    invoicePaymentStatus: payment.invoicePaymentStatus || payment.payment_status || payment.invoice?.payment_status || 'UNPAID',
    supportingProof: payment.payment_gateway_response?.supportingProof || null,
    paymentDate: payment.payment_date || null,
    priority,
    requiredApprovalRole: requiredRole,
    approvalBand: getPaymentApprovalBand(amount, currency),
    approvedBy: approverName,
    approvedById: payment.approved_by_id,
    approvedAt: payment.approved_at,
    processedBy: processedByName,
    processedById: payment.processed_by_id,
    // ── PO Payment Type & Installment Progress ────────────────────────────────
    poPaymentType,
    installmentId: payment.installment_id || null,
    installmentNumber: payment.installment?.installment_number || null,
    nextPayableInstallmentNumber: nextPayableInst ? nextPayableInst.installment_number : null,
    poInstallments: sortedPoInsts.map((i) => ({
      id: i.id,
      installmentNumber: i.installment_number,
      amount: Number(i.amount || 0),
      paidAmount: Number(i.paid_amount || 0),
      remainingAmount: Number(i.remaining_amount ?? i.amount ?? 0),
      status: i.status || 'PENDING',
      dueDate: i.due_date || null,
    })),
    totalAmount: payment.consolidatedTotalAmount !== undefined
      ? Number(payment.consolidatedTotalAmount)
      : Number(payment.invoice?.invoice_total || payment.purchase_order?.amount || amount),
    paidAmount: totalPaidAmount,
    remainingAmount: totalRemainingAmount,
    totalInstallments,
    paidInstallments,
    remainingInstallments,
    totalPaidAmount,
    totalRemainingAmount,
    transactions: (payment.transactions || []).map((t) => ({
      id: t.id,
      paymentNumber: t.payment_number,
      amount: Number(t.amount || 0),
      currency: t.currency || 'INR',
      status: t.status,
      paymentMethod: t.payment_method,
      providerTransactionId: t.provider_transaction_id,
      gatewayReference: t.gateway_reference,
      installmentId: t.installment_id,
      installmentNumber: t.installment?.installment_number,
      paymentDate: t.payment_date || t.created_at,
      createdAt: t.created_at,
      remarks: t.remarks,
      recordedBy: t.created_by
        ? `${t.created_by.first_name || ''} ${t.created_by.last_name || ''}`.trim() || t.created_by.email
        : null,
    })),
  };
};

/**
 * Mandatory remarks assertion for Task 3.
 */
const assertRemarks = (remarks, action) => {
  if (!String(remarks || '').trim()) {
    throw new ApiError(400, `Remarks are required to ${action} this payment request.`);
  }
};

/**
 * Strictly assert that the user role matches the required approval role for the payment amount.
 */
const assertPaymentAssignedToRole = (payment, user) => {
  if (user.role === ROLES.SUPER_ADMIN || user.role === ROLES.FINANCE_HEAD) {
    return getRequiredPaymentApprovalRole(payment.amount, payment.currency);
  }
  const requiredRole = getRequiredPaymentApprovalRole(payment.amount, payment.currency);
  if (requiredRole !== user.role) {
    throw new ApiError(
      403,
      `Payment request assigned to another approver level. Required approver: ${requiredRole}, Your role: ${user.role}.`,
    );
  }
  return requiredRole;
};

// Define valid payment status transitions
export const isValidPaymentStatusTransition = (from, to) => {
  const transitions = {
    [PAYMENT_STATUS.PENDING]: [
      PAYMENT_STATUS.INITIATED,
      PAYMENT_STATUS.CANCELLED,
      PAYMENT_STATUS.FAILED,
      PAYMENT_STATUS.RETURNED,
    ],
    [PAYMENT_STATUS.INITIATED]: [PAYMENT_STATUS.PROCESSING, PAYMENT_STATUS.CANCELLED, PAYMENT_STATUS.FAILED],
    [PAYMENT_STATUS.PROCESSING]: [PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.FAILED, PAYMENT_STATUS.CANCELLED],
    [PAYMENT_STATUS.SUCCESS]: [PAYMENT_STATUS.REFUNDED],
    [PAYMENT_STATUS.FAILED]: [PAYMENT_STATUS.INITIATED, PAYMENT_STATUS.CANCELLED],
    [PAYMENT_STATUS.RETURNED]: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.CANCELLED],
    [PAYMENT_STATUS.CANCELLED]: [],
    [PAYMENT_STATUS.REFUNDED]: [],
  };

  return (transitions[from] || []).includes(to);
};

const buildPaymentNumber = () => `PAY-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

const roundMoney = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const isPositiveMoney = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

const toMoney = (value) => roundMoney(value);

const summarizeInstallmentPlan = (installments = [], invoice = null) => {
  const sorted = [...installments].sort((a, b) => a.installment_number - b.installment_number);
  const current = sorted.find((inst) => {
    const remaining = Number(inst.remaining_amount ?? inst.amount ?? 0);
    return inst.status !== 'PAID' && remaining > 0.01;
  }) || null;

  const mapped = sorted.map((inst) => {
    const amount = toMoney(inst.amount);
    const paidAmount = toMoney(inst.paid_amount);
    const remainingAmount = toMoney(inst.remaining_amount ?? Math.max(0, amount - paidAmount));
    const isPaid = inst.status === 'PAID' || remainingAmount <= 0.01;
    const isCurrent = Boolean(current && current.id === inst.id && !isPaid);
    const status = isPaid ? 'PAID' : (isCurrent ? 'PAYABLE' : 'LOCKED');
    const lockedReason = !isPaid && !isCurrent && current
      ? `Pay Installment #${current.installment_number} first`
      : null;

    return {
      id: inst.id,
      installmentNumber: inst.installment_number,
      number: inst.installment_number,
      amount,
      paidAmount,
      paid: paidAmount,
      remainingAmount,
      remaining: remainingAmount,
      status,
      persistedStatus: inst.status || 'PENDING',
      dueDate: inst.due_date || null,
      payable: isCurrent,
      lockedReason,
    };
  });

  const paidInstallmentCount = mapped.filter((inst) => inst.status === 'PAID').length;
  const totalAmount = toMoney(invoice?.invoice_total ?? invoice?.amount ?? sorted.reduce((sum, inst) => sum + Number(inst.amount || 0), 0));
  const paidAmount = toMoney(invoice?.paid_amount ?? mapped.reduce((sum, inst) => sum + inst.paidAmount, 0));
  const remainingAmount = toMoney(invoice?.remaining_amount ?? Math.max(0, totalAmount - paidAmount));

  return {
    paymentType: sorted.length > 0 ? 'INSTALLMENT' : 'ONE_TIME',
    totalAmount,
    paidAmount,
    remainingAmount,
    installmentCount: mapped.length,
    paidInstallmentCount,
    remainingInstallmentCount: Math.max(0, mapped.length - paidInstallmentCount),
    currentInstallment: current ? mapped.find((inst) => inst.id === current.id) : null,
    installments: mapped,
  };
};

const VENDOR_BANK_FIELDS_REQUIRED_FOR_PAYMENT = [
  ['bank_name', 'Bank Name'],
  ['account_holder', 'Account Holder'],
  ['bank_account_no', 'Account Number'],
  ['ifsc_code', 'IFSC Code'],
  ['bank_branch', 'Bank Branch'],
];

const assertVendorBankReadyForPayment = (vendor) => {
  const missing = VENDOR_BANK_FIELDS_REQUIRED_FOR_PAYMENT
    .filter(([key]) => !String(vendor?.[key] || '').trim())
    .map(([, label]) => label);

  if (missing.length) {
    throw new ApiError(
      400,
      `Vendor bank details are incomplete. Complete these fields in Vendor Master before creating or approving a Payment: ${missing.join(', ')}.`,
    );
  }
};

class PaymentService {
  /**
   * Step 1: Get invoices eligible for payment creation.
   * Return only invoices where 3WM = MATCHED, Payment Approval = APPROVED, not CANCELLED, remaining_amount > 0.
   */
  async getEligibleInvoices(user) {
    const invoices = await prisma.invoice.findMany({
      where: {
        three_way_match_status: 'MATCHED',
        status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PENDING_PAYMENT'] },
        deleted_at: null,
        ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
      },
      include: {
        vendor: true,
        purchase_order: {
          include: {
            installments: { orderBy: { installment_number: 'asc' } },
            grns: { where: { deleted_at: null }, orderBy: { created_at: 'desc' }, take: 1 },
            delivery_challans: { where: { deleted_at: null }, orderBy: { created_at: 'desc' }, take: 1 },
          },
        },
        three_way_matches: {
          where: { status: 'MATCHED' },
          orderBy: { created_at: 'desc' },
          take: 1,
        },
        payment_approvals: {
          where: { status: 'APPROVED' },
          orderBy: { approved_at: 'desc' },
          take: 1,
        },
        payments: {
          where: {
            status: { in: ['PENDING', 'INITIATED', 'PROCESSING', 'SUCCESS', 'COMPLETED'] },
          },
          select: { id: true, amount: true, status: true },
        },
      },
      orderBy: { updated_at: 'desc' },
    });

    const eligible = [];
    for (const inv of invoices) {
      const approvedApproval = inv.payment_approvals?.[0];
      if (!approvedApproval) continue; // MUST have APPROVED PaymentApproval!

      const invoiceTotal = Number(inv.invoice_total || inv.amount || 0);
      const paidAmount = Number(inv.paid_amount || 0);

      // Sum existing payment allocations
      const allocated = inv.payments.reduce((sum, p) => sum + Number(p.amount), 0);
      const totalPaidOrAllocated = Math.max(paidAmount, allocated);
      const remainingAmount = Math.max(0, invoiceTotal - totalPaidOrAllocated);

      if (remainingAmount <= 0.01) continue; // Skip fully paid or fully allocated invoices!

      const match = inv.three_way_matches?.[0];
      const grnSnap = match?.grn_snapshot || match?.grnSnapshot;
      const dcSnap = match?.delivery_challan_snapshot || match?.deliveryChallanSnapshot;
      const directGrn = inv.purchase_order?.grns?.[0];
      const directDc = inv.purchase_order?.delivery_challans?.[0];

      const installmentPlan = summarizeInstallmentPlan(inv.purchase_order?.installments || [], inv);
      const currentInstallment = installmentPlan.currentInstallment;

      eligible.push({
        id: inv.id,
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        invoiceDate: inv.invoice_date,
        dueDate: inv.due_date,
        status: inv.status,
        threeWayMatchStatus: inv.three_way_match_status,
        paymentApprovalStatus: approvedApproval.status,
        approvedAmount: Number(approvedApproval.amount || invoiceTotal),
        approvalId: approvedApproval.id,

        // Vendor Details
        vendorId: inv.vendor_id,
        vendor: inv.vendor?.name,
        vendorName: inv.vendor?.name,
        vendorCode: inv.vendor?.vendor_code,
        vendorGst: inv.vendor?.gst_number || inv.vendor?.tax_id || null,
        gstNumber: inv.vendor?.gst_number || inv.vendor?.tax_id || null,
        vendorAddress: inv.vendor?.billing_address || inv.vendor?.address || null,
        vendorBankName: inv.vendor?.bank_name || null,
        vendorAccountHolder: inv.vendor?.account_holder || null,
        vendorBankAccountNo: inv.vendor?.bank_account_no || null,
        vendorIfscCode: inv.vendor?.ifsc_code || null,
        vendorBankBranch: inv.vendor?.bank_branch || null,

        // PO Details
        purchaseOrderId: inv.purchase_order_id,
        poNumber: inv.purchase_order?.po_number,
        poDate: inv.purchase_order?.order_date,
        poTotal: Number(inv.purchase_order?.amount || 0),
        purchaseOrderAmount: Number(inv.purchase_order?.amount || 0),
        poPaymentType: inv.purchase_order?.payment_type || 'ONE_TIME',
        paymentType: inv.purchase_order?.payment_type || 'ONE_TIME',
        nextPayableInstallmentId: currentInstallment?.id || null,
        nextPayableInstallmentNumber: currentInstallment?.installmentNumber || null,
        currentInstallment,
        installmentPlan,
        installments: installmentPlan.installments,
        totalInstallments: installmentPlan.installmentCount,
        paidInstallments: installmentPlan.paidInstallmentCount,
        remainingInstallments: installmentPlan.remainingInstallmentCount,

        // GRN & DC Details
        grnNumber: grnSnap?.grnNumber || grnSnap?.grn_number || directGrn?.grn_number || inv.tax_summary?.grnNumber || 'GRN-VERIFIED',
        grnDate: grnSnap?.receivedDate || directGrn?.received_date || null,
        deliveryChallanNumber: dcSnap?.deliveryChallanNumber || dcSnap?.delivery_challan_number || directDc?.delivery_challan_number || 'DC-VERIFIED',
        deliveryChallanDate: dcSnap?.deliveryDate || directDc?.delivery_date || null,

        // Financial Totals
        invoiceTotal,
        amount: invoiceTotal,
        paidAmount,
        outstandingAmount: remainingAmount,
        remainingPayableAmount: remainingAmount,
        currency: inv.currency || 'INR',
      });
    }

    return eligible;
  }

  async getPaymentStoreData(invoiceId, user) {
    const inv = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        vendor: true,
        purchase_order: {
          include: {
            installments: { orderBy: { installment_number: 'asc' } },
            grns: { where: { deleted_at: null }, orderBy: { created_at: 'desc' }, take: 1 },
            delivery_challans: { where: { deleted_at: null }, orderBy: { created_at: 'desc' }, take: 1 },
          },
        },
        three_way_matches: {
          where: { status: 'MATCHED' },
          orderBy: { created_at: 'desc' },
          take: 1,
        },
        payment_approvals: {
          where: { status: 'APPROVED' },
          orderBy: { approved_at: 'desc' },
          take: 1,
        },
      },
    });

    if (!inv || inv.deleted_at) {
      throw new ApiError(404, 'Invoice not found.');
    }

    if (user.role === ROLES.CASE_MANAGER && inv.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only create payments for invoices created by you.');
    }

    if (![INVOICE_STATUS.APPROVED, 'PARTIALLY_PAID', 'PENDING_PAYMENT'].includes((inv.status || '').toUpperCase())) {
      throw new ApiError(400, 'Payment can only be recorded for an approved invoice.');
    }

    if ((inv.three_way_match_status || '').toUpperCase() !== THREE_WAY_MATCH_STATUS.MATCHED) {
      throw new ApiError(400, `Payment blocked: Three-Way Matching status is ${inv.three_way_match_status || 'UNMATCHED'}.`);
    }

    const approvedApproval = inv.payment_approvals?.[0];
    if (!approvedApproval) {
      throw new ApiError(400, 'Payment cannot be created: Required Payment Approval workflow is not completed or approved.');
    }

    const invoiceTotal = toMoney(inv.invoice_total || inv.amount || 0);
    const paidAmount = toMoney(inv.paid_amount || 0);
    const remainingAmount = toMoney(inv.remaining_amount ?? Math.max(0, invoiceTotal - paidAmount));
    const installmentPlan = summarizeInstallmentPlan(inv.purchase_order?.installments || [], inv);
    const currentInstallment = installmentPlan.currentInstallment;
    const match = inv.three_way_matches?.[0];
    const grnSnap = match?.grn_snapshot || match?.grnSnapshot;
    const dcSnap = match?.delivery_challan_snapshot || match?.deliveryChallanSnapshot;
    const directGrn = inv.purchase_order?.grns?.[0];
    const directDc = inv.purchase_order?.delivery_challans?.[0];

    return {
      id: inv.id,
      invoiceId: inv.id,
      invoiceNumber: inv.invoice_number,
      invoiceDate: inv.invoice_date,
      dueDate: inv.due_date,
      status: inv.status,
      paymentStatus: inv.payment_status,
      threeWayMatchStatus: inv.three_way_match_status,
      paymentApprovalStatus: approvedApproval.status,
      approvalId: approvedApproval.id,
      approvedAmount: Number(approvedApproval.amount || invoiceTotal),
      vendorId: inv.vendor_id,
      vendor: inv.vendor?.name,
      vendorName: inv.vendor?.name,
      vendorCode: inv.vendor?.vendor_code,
      vendorGst: inv.vendor?.gst_number || inv.vendor?.tax_id || null,
      gstNumber: inv.vendor?.gst_number || inv.vendor?.tax_id || null,
      vendorAddress: inv.vendor?.billing_address || inv.vendor?.address || null,
      vendorBankName: inv.vendor?.bank_name || null,
      vendorAccountHolder: inv.vendor?.account_holder || null,
      vendorBankAccountNo: inv.vendor?.bank_account_no || null,
      vendorIfscCode: inv.vendor?.ifsc_code || null,
      vendorBankBranch: inv.vendor?.bank_branch || null,
      purchaseOrderId: inv.purchase_order_id,
      poNumber: inv.purchase_order?.po_number,
      poDate: inv.purchase_order?.order_date,
      poTotal: Number(inv.purchase_order?.amount || 0),
      purchaseOrderAmount: Number(inv.purchase_order?.amount || 0),
      poPaymentType: inv.purchase_order?.payment_type || 'ONE_TIME',
      paymentType: inv.purchase_order?.payment_type || 'ONE_TIME',
      nextPayableInstallmentId: currentInstallment?.id || null,
      nextPayableInstallmentNumber: currentInstallment?.installmentNumber || null,
      currentInstallment,
      installmentPlan,
      installments: installmentPlan.installments,
      totalInstallments: installmentPlan.installmentCount,
      paidInstallments: installmentPlan.paidInstallmentCount,
      remainingInstallments: installmentPlan.remainingInstallmentCount,
      grnNumber: grnSnap?.grnNumber || grnSnap?.grn_number || directGrn?.grn_number || inv.tax_summary?.grnNumber || 'GRN-VERIFIED',
      grnDate: grnSnap?.receivedDate || directGrn?.received_date || null,
      deliveryChallanNumber: dcSnap?.deliveryChallanNumber || dcSnap?.delivery_challan_number || directDc?.delivery_challan_number || 'DC-VERIFIED',
      deliveryChallanDate: dcSnap?.deliveryDate || directDc?.delivery_date || null,
      invoiceTotal,
      amount: invoiceTotal,
      paidAmount,
      outstandingAmount: remainingAmount,
      remainingPayableAmount: remainingAmount,
      currency: inv.currency || 'INR',
      paymentAmount: currentInstallment?.remainingAmount ?? remainingAmount,
    };
  }

  /**
   * Create a new payment request against an approved invoice.
   */
  async createPayment(payload, user) {
    const paymentNumber = buildPaymentNumber();
    const paymentAmount = toMoney(payload.amount);

    if (!isPositiveMoney(paymentAmount)) {
      throw new ApiError(400, 'Payment amount must be greater than 0.');
    }

    const createdPayment = await paymentRepository.transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM invoices WHERE id = $1 FOR UPDATE', payload.invoiceId);

      const invoice = await tx.invoice.findUnique({
        where: { id: payload.invoiceId },
        include: {
          vendor: true,
          purchase_order: {
            include: {
              installments: { orderBy: { installment_number: 'asc' } },
            },
          },
          three_way_matches: {
            where: { status: 'MATCHED' },
            orderBy: { created_at: 'desc' },
            take: 1,
          },
          payment_approvals: {
            where: { status: 'APPROVED' },
            orderBy: { approved_at: 'desc' },
            take: 1,
          },
          payments: {
            where: { status: { in: ['PENDING', 'INITIATED', 'PROCESSING', 'SUCCESS', 'COMPLETED'] } },
            select: { id: true, amount: true, status: true, installment_id: true },
          },
        },
      });

      if (!invoice || invoice.deleted_at) {
        throw new ApiError(404, 'Invoice not found.');
      }

      if (user.role === ROLES.CASE_MANAGER && invoice.created_by_id !== user.id) {
        throw new ApiError(403, 'You can only create payments for invoices created by you.');
      }

      if (![INVOICE_STATUS.APPROVED, 'PARTIALLY_PAID', 'PENDING_PAYMENT'].includes((invoice.status || '').toUpperCase())) {
        throw new ApiError(400, 'Payment can only be recorded for an approved invoice.');
      }

      if ((invoice.three_way_match_status || '').toUpperCase() !== THREE_WAY_MATCH_STATUS.MATCHED) {
        throw new ApiError(400, `Payment blocked: Three-Way Matching status is ${invoice.three_way_match_status || 'UNMATCHED'}.`);
      }

      assertVendorBankReadyForPayment(invoice.vendor);

      const approvedApproval = invoice.payment_approvals?.[0];
      if (!approvedApproval) {
        throw new ApiError(400, 'Payment cannot be created: Required Payment Approval workflow is not completed or approved.');
      }

      const invoiceTotal = toMoney(invoice.invoice_total || invoice.amount || 0);
      const invoiceRemaining = toMoney(invoice.remaining_amount ?? Math.max(0, invoiceTotal - Number(invoice.paid_amount || 0)));
      const activeAllocated = toMoney((invoice.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0));
      const availableRemaining = toMoney(Math.max(0, invoiceTotal - Math.max(Number(invoice.paid_amount || 0), activeAllocated)));
      if (invoice.payment_status === 'PAID' || invoiceRemaining <= 0.01) {
        throw new ApiError(400, 'This invoice has already been fully paid.');
      }
      if (availableRemaining <= 0.01) {
        throw new ApiError(400, 'A payment request already covers the remaining payable balance of this invoice.');
      }

      if (paymentAmount > availableRemaining + 0.01) {
        throw new ApiError(400, 'Payment amount cannot exceed the invoice remaining amount.');
      }

      const poPaymentType = invoice.purchase_order?.payment_type || 'ONE_TIME';
      let targetInstallment = null;

      if (poPaymentType === 'INSTALLMENT') {
        await tx.$queryRawUnsafe('SELECT id FROM installments WHERE purchase_order_id = $1 ORDER BY installment_number ASC FOR UPDATE', invoice.purchase_order_id);

        const lockedInstallments = await tx.installment.findMany({
          where: { purchase_order_id: invoice.purchase_order_id },
          orderBy: { installment_number: 'asc' },
        });

        if (!lockedInstallments.length) {
          throw new ApiError(400, 'Installment payment plan is missing for this purchase order.');
        }

        const currentInstallment = summarizeInstallmentPlan(lockedInstallments, invoice).currentInstallment;
        if (!currentInstallment) {
          throw new ApiError(400, 'All installments for this purchase order have already been fully paid.');
        }

        targetInstallment = lockedInstallments.find((inst) =>
          payload.installmentId ? inst.id === payload.installmentId : inst.id === currentInstallment.id
        );

        if (payload.installmentId && !targetInstallment) {
          throw new ApiError(400, 'Installment does not belong to this invoice/PO.');
        }

        if (!targetInstallment || targetInstallment.id !== currentInstallment.id) {
          throw new ApiError(400, 'Only the current payable installment can be paid.');
        }

        const installmentRemaining = toMoney(targetInstallment.remaining_amount);
        if (targetInstallment.status === 'PAID' || installmentRemaining <= 0.01) {
          throw new ApiError(400, 'This installment has already been fully paid.');
        }

        if (paymentAmount > installmentRemaining + 0.01) {
          throw new ApiError(400, 'Payment amount cannot exceed the installment remaining amount.');
        }
      } else if (payload.installmentId) {
        throw new ApiError(400, 'Installment payments are only allowed for installment purchase orders.');
      }

      const currency = payload.currency || invoice.currency || 'INR';
      const executeImmediately =
        [ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role) && payload.releaseImmediately !== false;
      const initialPaymentStatus = executeImmediately ? PAYMENT_STATUS.SUCCESS : PAYMENT_STATUS.PENDING;
      const matchedThreeWayId = invoice.three_way_matches?.[0]?.id || approvedApproval?.three_way_match_id || null;

      if (targetInstallment) {
        const existingPendingForInst = (invoice.payments || []).find(
          (p) => p.installment_id === targetInstallment.id && ['PENDING', 'INITIATED', 'PROCESSING'].includes(p.status),
        );
        if (existingPendingForInst) {
          throw new ApiError(400, `A pending payment request already exists for Installment #${targetInstallment.installment_number}.`);
        }
      }

      const rawTxnRef = normalizeTransactionReference(
        payload.referenceNo || payload.providerTransactionId || payload.referenceNumber,
      );
      let validatedTxnRef = rawTxnRef || null;
      if (executeImmediately || rawTxnRef) {
        validatedTxnRef = assertValidTransactionReference(rawTxnRef, payload.paymentMethod || 'NEFT');
        await assertNoDuplicateTransactionReference(tx, validatedTxnRef);
      }

      const payment = await tx.payment.create({
        data: {
          payment_number: paymentNumber,
          invoice_id: payload.invoiceId,
          vendor_id: invoice.vendor_id,
          purchase_order_id: invoice.purchase_order_id,
          three_way_match_id: matchedThreeWayId,
          installment_id: targetInstallment ? targetInstallment.id : null,
          amount: paymentAmount,
          currency,
          status: initialPaymentStatus,
          approval_status: executeImmediately ? 'APPROVED' : 'PENDING',
          approved_by_id: executeImmediately ? user.id : null,
          approved_at: executeImmediately ? new Date() : null,
          processed_by_id: executeImmediately ? user.id : null,
          payment_method: payload.paymentMethod || 'NEFT',
          payment_type: targetInstallment ? 'INSTALLMENT' : (payload.paymentType || 'FULL'),
          payment_provider: payload.paymentProvider || 'MANUAL',
          provider_transaction_id: validatedTxnRef,
          gateway_status: executeImmediately ? 'MANUAL_RECORDED' : 'NOT_VERIFIED',
          response_message: executeImmediately
            ? 'Manual settlement recorded (external bank/UPI transaction not automatically verified).'
            : null,
          remarks: payload.remarks || payload.notes || '',
          due_date: payload.dueDate ? new Date(payload.dueDate) : (targetInstallment ? targetInstallment.due_date : null),
          payment_date: executeImmediately ? new Date() : null,
          created_by_id: user.id,
          updated_by_id: user.id,
        },
        select: {
          id: true,
          payment_number: true,
          invoice_id: true,
          vendor_id: true,
          purchase_order_id: true,
          installment_id: true,
          amount: true,
          currency: true,
          status: true,
          approval_status: true,
          payment_method: true,
          payment_type: true,
          payment_provider: true,
          provider_transaction_id: true,
          remarks: true,
          due_date: true,
          payment_date: true,
          created_by_id: true,
          updated_by_id: true,
          created_at: true,
          updated_at: true,
        },
      });

      let finalPaymentStatus = invoice.payment_status || 'UNPAID';
      if (executeImmediately) {
        let instStatus = 'PAID';
        if (targetInstallment) {
          const freshTarget = await tx.installment.findUnique({ where: { id: targetInstallment.id } });
          const instNewPaid = toMoney(Number(freshTarget.paid_amount || 0) + paymentAmount);
          const instNewRemaining = toMoney(Math.max(0, Number(freshTarget.amount || 0) - instNewPaid));
          instStatus = instNewRemaining <= 0.01 ? 'PAID' : 'PARTIALLY_PAID';

          await tx.installment.update({
            where: { id: targetInstallment.id },
            data: {
              paid_amount: instNewPaid,
              remaining_amount: instNewRemaining,
              status: instStatus,
              paid_date: instStatus === 'PAID' ? new Date() : null,
            },
          });
        }

        const newPaidAmount = toMoney(Number(invoice.paid_amount || 0) + paymentAmount);
        const newRemainingAmount = toMoney(Math.max(0, invoiceTotal - newPaidAmount));
        const allInstsPaid = poPaymentType !== 'INSTALLMENT' || (await tx.installment.findMany({
          where: { purchase_order_id: invoice.purchase_order_id },
        })).every((inst) =>
          inst.id === targetInstallment?.id ? instStatus === 'PAID' : (inst.status === 'PAID' || Number(inst.remaining_amount) <= 0.01)
        );
        finalPaymentStatus = newRemainingAmount <= 0.01 && allInstsPaid ? 'PAID' : 'PARTIALLY_PAID';

        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            paid_amount: newPaidAmount,
            remaining_amount: newRemainingAmount,
            payment_status: finalPaymentStatus,
            ...(finalPaymentStatus === 'PAID' && { status: INVOICE_STATUS.PAID }),
            last_payment_date: new Date(),
            last_payment_id: payment.id,
          },
        });
      }

      if (!approvedApproval.payment_id) {
        await tx.paymentApproval.update({
          where: { id: approvedApproval.id },
          data: { payment_id: payment.id, status: 'APPROVED' },
        });
      }

      await tx.paymentApprovalHistory.create({
        data: {
          payment_approval_id: approvedApproval.id,
          payment_id: payment.id,
          invoice_id: invoice.id,
          action: executeImmediately
            ? (targetInstallment ? `INSTALLMENT_${targetInstallment.installment_number}_PAID` : 'COMPLETED')
            : 'PAYMENT_REQUEST_CREATED',
          previous_status: 'APPROVED',
          new_status: executeImmediately ? 'APPROVED' : 'PENDING_RELEASE',
          performed_by_id: user.id,
          remarks: executeImmediately
            ? `Payment ${payment.payment_number} recorded for ${currency} ${paymentAmount}. Invoice payment status: ${finalPaymentStatus}.`
            : `Payment request ${payment.payment_number} created for ${currency} ${paymentAmount} against ${targetInstallment ? `Installment #${targetInstallment.installment_number}` : 'Invoice'}. Awaiting Finance release.`,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: payment.id,
            action: 'created',
            from_status: null,
            to_status: initialPaymentStatus,
            performed_by_id: user.id,
            remarks: executeImmediately
              ? `Payment recorded. Status: ${PAYMENT_STATUS.SUCCESS}`
              : `Payment request created and awaiting Finance approval/release. Status: ${PAYMENT_STATUS.PENDING}`,
            new_value: {
              paymentId: payment.id,
              paymentNumber: payment.payment_number,
              referenceNumber: payment.payment_number,
              transactionReference: payment.provider_transaction_id || null,
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoice_number,
              poNumber: invoice.purchase_order?.po_number || null,
              grnNumber: invoice.tax_summary?.grnNumber || null,
              vendorName: invoice.vendor?.name || null,
              amount: paymentAmount,
              currency,
              status: initialPaymentStatus,
            },
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: payment.id,
            action: 'created',
            from_status: null,
            to_status: initialPaymentStatus,
            performed_by_id: user.id,
            remarks: executeImmediately
              ? `Payment recorded. Status: ${PAYMENT_STATUS.SUCCESS}`
              : `Payment request created. Status: ${PAYMENT_STATUS.PENDING}`,
          },
        }),
      ]);

      if (executeImmediately) {
        if (invoice.created_by_id) {
          notificationService
            .createNotification(
              invoice.created_by_id,
              'payment_completed',
              'Payment Processed',
              `Payment ${payment.payment_number} (${currency} ${paymentAmount}) for Invoice ${invoice.invoice_number} has been processed.`,
              'payment',
              payment.id,
            )
            .catch(() => {});
        }
      } else {
        notificationService
          .createNotificationsForRole(
            ROLES.FINANCE_HEAD,
            'payment_created',
            'Payment Request Pending Release',
            `Payment request ${payment.payment_number} for Invoice ${invoice.invoice_number} (${currency} ${paymentAmount}) is awaiting Finance release.`,
            'payment',
            payment.id,
            user.id,
          )
          .catch(() => {});
      }

      return payment;
    }, { isolationLevel: 'Serializable' });

    return decoratePayment(await paymentRepository.findById(createdPayment.id));
  }

  /**
   * Update details of a PENDING payment request.
   */
  async updatePayment(id, payload, user) {
    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.status !== PAYMENT_STATUS.PENDING && payment.status !== PAYMENT_STATUS.RETURNED) {
      throw new ApiError(400, 'Only pending or returned payment requests can be modified.');
    }

    if (user.role === ROLES.CASE_MANAGER && payment.created_by_id !== user.id) {
      throw new ApiError(403, 'You do not have permission to modify this payment request.');
    }

    const updateData = {
      payment_method: payload.paymentMethod || payment.payment_method,
      payment_type: payload.paymentType || payment.payment_type,
      payment_provider: payload.paymentProvider || payment.payment_provider,
      remarks: payload.remarks || payment.remarks,
      provider_transaction_id: payload.providerTransactionId || payment.provider_transaction_id,
      gateway_reference: payload.gatewayReference || payment.gateway_reference,
      due_date: payload.dueDate ? new Date(payload.dueDate) : payment.due_date,
      payment_date: payload.paymentDate ? new Date(payload.paymentDate) : payment.payment_date,
      updated_by_id: user.id,
      // If payment was RETURNED, resubmitting moves status back to PENDING
      ...(payment.status === PAYMENT_STATUS.RETURNED && { status: PAYMENT_STATUS.PENDING }),
    };

    if (payload.amount && Number(payload.amount) !== Number(payment.amount)) {
      const invoice = await invoiceRepository.findById(payment.invoice_id);
      const existingPayments = await paymentRepository.findAll({
        where: {
          invoice_id: payment.invoice_id,
          id: { not: id },
          status: { in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.INITIATED, PAYMENT_STATUS.PROCESSING, PAYMENT_STATUS.SUCCESS] },
        },
        take: 100,
      });

      const totalAllocated = existingPayments.payments.reduce((sum, p) => sum + Number(p.amount), 0);
      const remainingAllocated = Number(invoice.invoice_total) - totalAllocated;
      const newAmount = Number(payload.amount);

      if (newAmount > remainingAllocated + 0.01) {
        throw new ApiError(
          400,
          `Updated amount exceeds remaining invoice balance. Max allowed: INR ${remainingAllocated.toFixed(2)}`,
        );
      }
      updateData.amount = newAmount;
    }

    const updatedPayment = await paymentRepository.update(id, updateData);

    await prisma.auditLog.create({
      data: {
        entity_type: 'payment',
        entity_id: id,
        action: 'updated',
        from_status: payment.status,
        to_status: updatedPayment.status,
        performed_by_id: user.id,
        remarks: payload.remarks || 'Payment request details updated',
      },
    });

    return decoratePayment(updatedPayment);
  }

  /**
   * Delete a pending/cancelled payment.
   */
  async deletePayment(id, user) {
    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    const allowedDeleteStatuses = [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.CANCELLED, PAYMENT_STATUS.RETURNED];
    if (!allowedDeleteStatuses.includes(payment.status)) {
      throw new ApiError(400, 'Only pending, returned, or cancelled payments can be deleted.');
    }

    if (user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.FINANCE_HEAD) {
      throw new ApiError(403, 'Unauthorized access.');
    }

    return paymentRepository.delete(id);
  }

  /**
   * List payments with role-based filtering (Task 2 & Task 6).
   */
  async listPayments(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 10);
    const search = (query.search || '').trim();

    // Construct role-specific where filter
    let roleClause = {};
    if (query.status === 'PENDING_APPROVAL') {
      console.log("--------------------------------------",query.status, user.role)
      if ([ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(user.role)) {
        roleClause = paymentWhereForApprovalRole(user.role) || {};
      }
    }

    const conditions = [];

    if (user.role === ROLES.CASE_MANAGER) {
      conditions.push({
        OR: [
          { created_by_id: user.id },
          { invoice: { created_by_id: user.id } },
        ],
      });
    }

    if (query.status) {
      if (query.status === 'PARTIALLY_PAID') {
        conditions.push({
          invoice: { payment_status: 'PARTIALLY_PAID' },
        });
      } else if (query.status === 'PAID') {
        conditions.push({
          OR: [
            { status: 'SUCCESS', invoice: { payment_status: 'PAID' } },
            { status: 'SUCCESS', purchase_order: { payment_type: 'ONE_TIME' } },
          ],
        });
      } else {
        conditions.push({ status: query.status });
      }
    }
    if (query.invoiceId) {
      conditions.push({ invoice_id: query.invoiceId });
    }
    if (query.vendorId) {
      conditions.push({ vendor_id: query.vendorId });
    }
    if (query.purchaseOrderId) {
      conditions.push({ purchase_order_id: query.purchaseOrderId });
    }
    if (query.paymentMethod) {
      conditions.push({ payment_method: query.paymentMethod });
    }
    if (query.paymentType) {
      conditions.push({
        OR: [
          { payment_type: query.paymentType },
          { purchase_order: { payment_type: query.paymentType } },
        ],
      });
    }
    if (query.paymentProvider) {
      conditions.push({ payment_provider: query.paymentProvider });
    }

    if (Object.keys(roleClause).length > 0) {
      conditions.push(roleClause);
    }

    if (search) {
      conditions.push({
        OR: [
          { payment_number: { contains: search, mode: 'insensitive' } },
          { vendor: { name: { contains: search, mode: 'insensitive' } } },
          { vendor: { vendor_code: { contains: search, mode: 'insensitive' } } },
          { invoice: { invoice_number: { contains: search, mode: 'insensitive' } } },
          { purchase_order: { po_number: { contains: search, mode: 'insensitive' } } },
        ],
      });
    }

    const where = conditions.length > 0 ? { AND: conditions } : {};

    const result = await paymentRepository.findConsolidatedPayments({
      where,
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      payments: result.payments.map(decoratePayment),
      total: result.total,
      page,
      limit,
      totalPages: Math.ceil(result.total / limit),
    };
  }

  /**
   * Get pending payments for current user role's approval queue (Task 2).
   */
  async getPendingPayments(query, user) {
    return this.listPayments({ ...query, status: PAYMENT_STATUS.PENDING }, user);
  }

  /**
   * Get completed payments queue.
   */
  async getCompletedPayments(query, user) {
    return this.listPayments({ ...query, status: PAYMENT_STATUS.SUCCESS }, user);
  }

  async getPaymentById(id, user) {
    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (user.role === ROLES.CASE_MANAGER && payment.created_by_id !== user.id) {
      throw new ApiError(403, 'You do not have permission to view this payment details.');
    }

    return decoratePayment(payment);
  }

  /**
   * TASK 3 — Approve Payment Request.
   * Mandates remarks and enforces amount-based RBAC assignment.
   */
  async approvePayment(id, user, remarks, referenceNo) {
    assertRemarks(remarks, 'approve');

    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.approval_status === 'APPROVED') {
      throw new ApiError(
        400,
        `Payment ${payment.payment_number} is already approved (approval status: APPROVED, payment status: ${payment.status}). Proceed with Process / Release Payment instead of approving again.`,
      );
    }

    if (payment.status !== PAYMENT_STATUS.PENDING) {
      throw new ApiError(
        400,
        `Only PENDING payment requests can be approved (current status: ${payment.status}, approval status: ${payment.approval_status || 'N/A'}).`,
      );
    }

    if (![ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Approval permission denied.');
    }

    assertPaymentAssignedToRole(payment, user);
    assertVendorBankReadyForPayment(payment.vendor);

    // Verify actual payment amount and linked invoice state before approval
    const paymentAmount = Number(payment.amount || 0);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      throw new ApiError(400, `Invalid payment amount (${payment.amount}). Amount must be greater than 0.`);
    }

    const invoice = payment.invoice;
    if (!invoice || invoice.deleted_at) {
      throw new ApiError(404, 'Linked invoice for this payment request was not found.');
    }
    if (['CANCELLED', 'REJECTED'].includes(String(invoice.status || '').toUpperCase())) {
      throw new ApiError(400, `Cannot approve payment: linked invoice ${invoice.invoice_number} is ${invoice.status}.`);
    }
    if ((invoice.three_way_match_status || '').toUpperCase() !== THREE_WAY_MATCH_STATUS.MATCHED) {
      throw new ApiError(400, `Cannot approve payment: Three-Way Matching status is ${invoice.three_way_match_status || 'UNMATCHED'}.`);
    }
    if (invoice.payment_status === 'PAID') {
      throw new ApiError(400, `Invoice ${invoice.invoice_number} is already marked PAID.`);
    }
    const invoiceTotal = toMoney(invoice.invoice_total || invoice.amount || 0);
    const remainingBalance = toMoney(invoice.remaining_amount ?? Math.max(0, invoiceTotal - Number(invoice.paid_amount || 0)));
    if (paymentAmount > remainingBalance + 0.01) {
      throw new ApiError(
        400,
        `Payment amount (${payment.currency || 'INR'} ${paymentAmount.toLocaleString('en-IN')}) exceeds remaining invoice balance (${payment.currency || 'INR'} ${remainingBalance.toLocaleString('en-IN')}).`,
      );
    }

    // Validate Transaction Reference / UTR dynamically according to payment method & uniqueness
    const rawTxnRef =
      normalizeTransactionReference(referenceNo) ||
      normalizeTransactionReference(payment.provider_transaction_id);
    const effectiveTxnRef = assertValidTransactionReference(rawTxnRef, payment.payment_method || 'NEFT');
    await assertNoDuplicateTransactionReference(prisma, effectiveTxnRef, id);

    const now = new Date();
    const updatedPayment = await paymentRepository.transaction(async (tx) => {
      await assertNoDuplicateTransactionReference(tx, effectiveTxnRef, id);

      const updated = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.INITIATED,
          approval_status: 'APPROVED',
          approved_by_id: user.id,
          approved_at: now,
          remarks: remarks.trim(),
          provider_transaction_id: effectiveTxnRef,
          gateway_status: 'NOT_VERIFIED',
          response_message: 'Payment request approved with UTR reference recorded. External bank/UPI transaction has not been automatically verified; execute settlement to finalize.',
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'approved',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.INITIATED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
            new_value: {
              paymentId: id,
              paymentNumber: payment.payment_number,
              referenceNumber: effectiveTxnRef,
              invoiceId: payment.invoice_id,
              invoiceNumber: invoice.invoice_number || null,
              poNumber: payment.purchase_order?.po_number || null,
              vendorName: payment.vendor?.name || null,
              paymentMethod: payment.payment_method,
              amount: paymentAmount,
              currency: payment.currency || 'INR',
              status: PAYMENT_STATUS.INITIATED,
              gatewayStatus: 'NOT_VERIFIED',
            },
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'approved',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.INITIATED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
      ]);

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyPaymentStatusChange(updated, PAYMENT_STATUS.INITIATED, actorName, remarks).catch(() => {});

      return decoratePayment(updated);
    });

    const fresh = await paymentRepository.findById(id);
    return fresh ? decoratePayment(fresh) : updatedPayment;
  }

  /**
   * Execute / finalize settlement for an already-approved payment (separate from approval).
   */
  async executePayment(id, user, payload = {}, uploadedFile = null) {
    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Finance Head or Super Admin can execute payment settlement.');
    }

    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.status !== PAYMENT_STATUS.INITIATED || payment.approval_status !== 'APPROVED') {
      throw new ApiError(
        400,
        `Payment must be approved and INITIATED before processing settlement. Current payment status: ${payment.status}, approval status: ${payment.approval_status || 'PENDING'}.`,
      );
    }

    assertVendorBankReadyForPayment(payment.vendor);

    const invoice = payment.invoice;
    if (!invoice || invoice.deleted_at) {
      throw new ApiError(404, 'Linked invoice not found.');
    }
    if (['CANCELLED', 'REJECTED'].includes(String(invoice.status || '').toUpperCase())) {
      throw new ApiError(400, `Cannot process payment: linked invoice ${invoice.invoice_number} is ${invoice.status}.`);
    }

    const invoiceTotal = toMoney(invoice.invoice_total || invoice.amount || 0);
    const invoicePaid = toMoney(invoice.paid_amount || 0);
    const remainingBalance = toMoney(invoice.remaining_amount ?? Math.max(0, invoiceTotal - invoicePaid));
    if (invoice.payment_status === 'PAID' || remainingBalance <= 0.01) {
      throw new ApiError(400, `Invoice ${invoice.invoice_number} is already marked PAID with zero remaining balance.`);
    }

    const recordedAmount =
      payload.amount !== undefined && payload.amount !== null && payload.amount !== ''
        ? toMoney(payload.amount)
        : toMoney(payment.amount || 0);
    if (!Number.isFinite(recordedAmount) || recordedAmount <= 0) {
      throw new ApiError(400, `Invalid payment amount (${recordedAmount}). Amount must be greater than 0.`);
    }
    if (recordedAmount > remainingBalance + 0.01) {
      throw new ApiError(
        400,
        `Recorded payment amount (${payment.currency || 'INR'} ${recordedAmount.toLocaleString('en-IN')}) exceeds remaining payable balance (${payment.currency || 'INR'} ${remainingBalance.toLocaleString('en-IN')}).`,
      );
    }

    if (payment.installment_id && payment.installment) {
      const instRemaining = toMoney(
        payment.installment.remaining_amount ??
        Math.max(0, Number(payment.installment.amount || 0) - Number(payment.installment.paid_amount || 0)),
      );
      if (recordedAmount > instRemaining + 0.01) {
        throw new ApiError(
          400,
          `Recorded payment amount (${payment.currency || 'INR'} ${recordedAmount.toLocaleString('en-IN')}) exceeds Installment #${payment.installment.installment_number} remaining balance (${payment.currency || 'INR'} ${instRemaining.toLocaleString('en-IN')}).`,
        );
      }
    }

    const outcome = String(payload.outcome || 'SUCCESS').toUpperCase();
    const resolvedPaymentDate = payload.paymentDate ? new Date(payload.paymentDate) : new Date();
    if (Number.isNaN(resolvedPaymentDate.getTime())) {
      throw new ApiError(400, 'Invalid payment date provided.');
    }
    if (resolvedPaymentDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      throw new ApiError(400, 'Payment date cannot be in the future.');
    }

    const rawTxnRef =
      normalizeTransactionReference(payload.referenceNo || payload.referenceNumber) ||
      normalizeTransactionReference(payment.provider_transaction_id);

    const supportingProof = uploadedFile
      ? {
          fileName: uploadedFile.originalname || uploadedFile.filename,
          url: `/uploads/payment-proofs/${uploadedFile.filename}`,
          mimeType: uploadedFile.mimetype,
          size: uploadedFile.size,
          referenceNote: payload.proofReference?.trim() || null,
          uploadedById: user.id,
          uploadedAt: new Date().toISOString(),
        }
      : (payload.proofUrl?.trim() || payload.proofReference?.trim()
          ? {
              fileName: payload.proofReference?.trim() || 'Supporting Reference',
              url: payload.proofUrl?.trim() || null,
              referenceNote: payload.proofReference?.trim() || null,
              uploadedById: user.id,
              uploadedAt: new Date().toISOString(),
            }
          : (payment.payment_gateway_response?.supportingProof || null));

    const mergedRemarks = [payment.remarks, payload.remarks?.trim() ? `Settlement: ${payload.remarks.trim()}` : null]
      .filter(Boolean)
      .join(' | ') || null;

    if (outcome === 'FAILED') {
      assertRemarks(payload.remarks, 'record failure for');
      if (rawTxnRef) {
        assertValidTransactionReference(rawTxnRef, payment.payment_method || 'NEFT');
      }

      await paymentRepository.transaction(
        async (tx) => {
          const claim = await tx.payment.updateMany({
            where: { id, status: PAYMENT_STATUS.INITIATED, approval_status: 'APPROVED' },
            data: { status: PAYMENT_STATUS.PROCESSING, updated_by_id: user.id },
          });
          if (claim.count === 0) {
            throw new ApiError(409, 'Payment is already being processed or is no longer awaiting settlement.');
          }

          await tx.payment.update({
            where: { id },
            data: {
              status: PAYMENT_STATUS.FAILED,
              processed_by_id: user.id,
              updated_by_id: user.id,
              gateway_status: 'FAILED',
              response_message: `Transaction marked FAILED: ${payload.remarks.trim()}`,
              remarks: mergedRemarks,
              payment_date: null,
              payment_gateway_response: {
                ...(payment.payment_gateway_response || {}),
                outcome: 'FAILED',
                failureReason: payload.remarks.trim(),
                supportingProof,
                recordedById: user.id,
                recordedAt: new Date().toISOString(),
              },
            },
          });

          const nextInvPaymentStatus = invoicePaid > 0 ? 'PARTIALLY_PAID' : 'PAYMENT_FAILED';
          await tx.invoice.update({
            where: { id: invoice.id },
            data: { payment_status: nextInvPaymentStatus },
          });

          await Promise.all([
            tx.auditLog.create({
              data: {
                entity_type: 'payment',
                entity_id: id,
                action: 'payment_failed',
                from_status: PAYMENT_STATUS.INITIATED,
                to_status: PAYMENT_STATUS.FAILED,
                performed_by_id: user.id,
                remarks: payload.remarks.trim(),
                new_value: {
                  paymentId: id,
                  paymentNumber: payment.payment_number,
                  invoiceId: invoice.id,
                  invoiceNumber: invoice.invoice_number,
                  amount: recordedAmount,
                  status: PAYMENT_STATUS.FAILED,
                  approvalStatus: 'APPROVED',
                  referenceNumber: rawTxnRef || null,
                  supportingProof,
                },
              },
            }),
            tx.approvalLog.create({
              data: {
                entity_type: 'payment',
                entity_id: id,
                action: 'payment_failed',
                from_status: PAYMENT_STATUS.INITIATED,
                to_status: PAYMENT_STATUS.FAILED,
                performed_by_id: user.id,
                remarks: payload.remarks.trim(),
              },
            }),
          ]);
        },
        { isolationLevel: 'Serializable' },
      );

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      const failedFresh = await paymentRepository.findById(id);
      notificationService.notifyPaymentStatusChange(failedFresh, PAYMENT_STATUS.FAILED, actorName, payload.remarks).catch(() => {});
      return decoratePayment(failedFresh);
    }

    if (payload.confirmed === false || payload.confirmed === 'false') {
      throw new ApiError(400, 'Explicit payment confirmation is required before marking a payment as PAID.');
    }

    const effectiveTxnRef = assertValidTransactionReference(rawTxnRef, payment.payment_method || 'NEFT');
    await assertNoDuplicateTransactionReference(prisma, effectiveTxnRef, id);

    if ((payment.payment_provider || 'MANUAL').toUpperCase() !== 'MANUAL') {
      await prisma.payment.update({
        where: { id },
        data: {
          amount: recordedAmount,
          provider_transaction_id: effectiveTxnRef,
          processed_by_id: user.id,
          updated_by_id: user.id,
          payment_date: resolvedPaymentDate,
          ...(supportingProof && {
            payment_gateway_response: {
              ...(payment.payment_gateway_response || {}),
              supportingProof,
            },
          }),
          ...(mergedRemarks && { remarks: mergedRemarks }),
        },
      });
      await this.processGatewayPayment(id, null, { paymentDate: resolvedPaymentDate });
      const fresh = await paymentRepository.findById(id);
      return decoratePayment(fresh);
    }

    // Manual / External UPI & Bank Settlement in one Serializable atomic transaction
    const settledPayment = await paymentRepository.transaction(
      async (tx) => {
        const claim = await tx.payment.updateMany({
          where: { id, status: PAYMENT_STATUS.INITIATED, approval_status: 'APPROVED' },
          data: { status: PAYMENT_STATUS.PROCESSING, updated_by_id: user.id },
        });
        if (claim.count === 0) {
          throw new ApiError(409, 'Duplicate payment execution blocked: payment is already processed or in progress.');
        }

        await assertNoDuplicateTransactionReference(tx, effectiveTxnRef, id);

        const gatewayPayload = {
          ...(payment.payment_gateway_response || {}),
          provider: 'MANUAL',
          gatewayStatus: 'MANUAL_RECORDED',
          transactionReference: effectiveTxnRef,
          recordedAmount,
          recordedPaymentDate: resolvedPaymentDate.toISOString(),
          supportingProof,
          confirmedById: user.id,
          confirmedAt: new Date().toISOString(),
        };

        const updatedPayment = await tx.payment.update({
          where: { id },
          data: {
            status: PAYMENT_STATUS.SUCCESS,
            amount: recordedAmount,
            provider_transaction_id: effectiveTxnRef,
            processed_by_id: user.id,
            updated_by_id: user.id,
            gateway_status: 'MANUAL_RECORDED',
            response_message: `Settlement recorded manually against UTR/Ref ${effectiveTxnRef}. External bank/UPI verification is not automated.`,
            payment_date: resolvedPaymentDate,
            payment_gateway_response: gatewayPayload,
            ...(mergedRemarks && { remarks: mergedRemarks }),
          },
        });

        let instStatus = 'PAID';
        if (payment.installment_id) {
          const freshInst = await tx.installment.findUnique({ where: { id: payment.installment_id } });
          if (freshInst) {
            const instNewPaid = toMoney(Number(freshInst.paid_amount || 0) + recordedAmount);
            const instNewRemaining = toMoney(Math.max(0, Number(freshInst.amount || 0) - instNewPaid));
            instStatus = instNewRemaining <= 0.01 ? 'PAID' : 'PARTIALLY_PAID';
            await tx.installment.update({
              where: { id: payment.installment_id },
              data: {
                paid_amount: instNewPaid,
                remaining_amount: instNewRemaining,
                status: instStatus,
                paid_date: instStatus === 'PAID' ? resolvedPaymentDate : freshInst.paid_date,
              },
            });
          }
        }

        const successfulPayments = await tx.payment.findMany({
          where: { invoice_id: invoice.id, status: PAYMENT_STATUS.SUCCESS },
          select: { id: true, amount: true },
        });
        const totalPaid = toMoney(successfulPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0));
        const newRemaining = toMoney(Math.max(0, invoiceTotal - totalPaid));
        const poPaymentType = invoice.purchase_order?.payment_type || 'ONE_TIME';
        const allInstsPaid =
          poPaymentType !== 'INSTALLMENT' ||
          (await tx.installment.findMany({ where: { purchase_order_id: invoice.purchase_order_id } })).every((inst) =>
            inst.id === payment.installment_id
              ? instStatus === 'PAID'
              : (inst.status === 'PAID' || Number(inst.remaining_amount) <= 0.01),
          );

        const nextInvoicePaymentStatus =
          newRemaining <= 0.01 && totalPaid > 0 && allInstsPaid
            ? 'PAID'
            : (totalPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID');

        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            paid_amount: totalPaid,
            remaining_amount: newRemaining,
            payment_status: nextInvoicePaymentStatus,
            ...(nextInvoicePaymentStatus === 'PAID' && { status: INVOICE_STATUS.PAID }),
            last_payment_date: resolvedPaymentDate,
            last_payment_id: id,
          },
        });

        await Promise.all([
          tx.auditLog.create({
            data: {
              entity_type: 'payment',
              entity_id: id,
              action: 'success',
              from_status: PAYMENT_STATUS.INITIATED,
              to_status: PAYMENT_STATUS.SUCCESS,
              performed_by_id: user.id,
              remarks: payload.remarks?.trim() || `Payment settlement recorded (UTR: ${effectiveTxnRef}). Invoice status: ${nextInvoicePaymentStatus}.`,
              new_value: {
                paymentId: id,
                paymentNumber: payment.payment_number,
                referenceNumber: effectiveTxnRef,
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoice_number,
                poNumber: invoice.purchase_order?.po_number || null,
                vendorName: payment.vendor?.name || null,
                amount: recordedAmount,
                paymentDate: resolvedPaymentDate.toISOString(),
                gatewayStatus: 'MANUAL_RECORDED',
                invoicePaymentStatus: nextInvoicePaymentStatus,
                invoicePaidAmount: totalPaid,
                invoiceRemainingAmount: newRemaining,
                supportingProof,
                status: PAYMENT_STATUS.SUCCESS,
              },
            },
          }),
          tx.approvalLog.create({
            data: {
              entity_type: 'payment',
              entity_id: id,
              action: 'executed',
              from_status: PAYMENT_STATUS.INITIATED,
              to_status: PAYMENT_STATUS.SUCCESS,
              performed_by_id: user.id,
              remarks: payload.remarks?.trim() || `Settled INR ${recordedAmount} (UTR: ${effectiveTxnRef})`,
            },
          }),
        ]);

        const notifyTargets = new Set([payment.created_by_id, invoice.created_by_id].filter(Boolean));
        for (const uid of notifyTargets) {
          notificationService
            .createNotification(
              uid,
              'payment_completed',
              'Payment Settled',
              `Payment ${payment.payment_number} for ${invoice.invoice_number} (${payment.currency} ${recordedAmount}) has been recorded as settled. UTR: ${effectiveTxnRef}.`,
              'payment',
              id,
            )
            .catch(() => {});
        }

        return updatedPayment;
      },
      { isolationLevel: 'Serializable' },
    );

    const fresh = await paymentRepository.findById(settledPayment.id);
    return decoratePayment(fresh || settledPayment);
  }

  /**
   * TASK 3 — Reject Payment Request.
   * Mandates remarks and enforces amount-based RBAC assignment.
   */
  async rejectPayment(id, user, remarks) {
    assertRemarks(remarks, 'reject');

    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.status !== PAYMENT_STATUS.PENDING) {
      throw new ApiError(400, 'Only pending payments can be rejected.');
    }

    if (![ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Approval permission denied.');
    }

    assertPaymentAssignedToRole(payment, user);

    return paymentRepository.transaction(async (tx) => {
      const updatedPayment = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.FAILED,
          remarks: remarks.trim(),
          approved_by_id: user.id,
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'rejected',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.FAILED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'rejected',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.FAILED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
      ]);

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyPaymentStatusChange(updatedPayment, PAYMENT_STATUS.FAILED, actorName, remarks).catch(() => {});

      return decoratePayment(updatedPayment);
    });
  }

  /**
   * TASK 3 — Return Payment Request for Correction.
   * Mandates remarks and enforces amount-based RBAC assignment.
   */
  async returnPaymentForCorrection(id, user, remarks) {
    assertRemarks(remarks, 'return for correction');

    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment request not found.');
    }

    if (payment.status !== PAYMENT_STATUS.PENDING) {
      throw new ApiError(400, 'Only pending payment requests can be returned for correction.');
    }

    if (![ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Approval permission denied.');
    }

    assertPaymentAssignedToRole(payment, user);

    return paymentRepository.transaction(async (tx) => {
      const updatedPayment = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.RETURNED,
          remarks: remarks.trim(),
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'returned_for_correction',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.RETURNED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'returned_for_correction',
            from_status: PAYMENT_STATUS.PENDING,
            to_status: PAYMENT_STATUS.RETURNED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
      ]);

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyPaymentStatusChange(updatedPayment, PAYMENT_STATUS.RETURNED, actorName, remarks).catch(() => {});

      return decoratePayment(updatedPayment);
    });
  }

  /**
   * Cancel a payment request.
   */
  async cancelPayment(id, user, remarks) {
    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    const allowedCancel = [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.INITIATED, PAYMENT_STATUS.RETURNED];
    if (!allowedCancel.includes(payment.status)) {
      throw new ApiError(400, 'Cannot cancel payment after processing has started.');
    }

    if (user.role === ROLES.CASE_MANAGER && payment.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only cancel payment requests created by you.');
    }

    return paymentRepository.transaction(async (tx) => {
      const updatedPayment = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.CANCELLED,
          remarks: remarks || 'Cancelled by user.',
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'cancelled',
            from_status: payment.status,
            to_status: PAYMENT_STATUS.CANCELLED,
            performed_by_id: user.id,
            remarks: remarks || 'Cancelled by user.',
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'cancelled',
            from_status: payment.status,
            to_status: PAYMENT_STATUS.CANCELLED,
            performed_by_id: user.id,
            remarks: remarks || 'Cancelled by user.',
          },
        }),
      ]);

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.notifyPaymentStatusChange(updatedPayment, PAYMENT_STATUS.CANCELLED, actorName, remarks).catch(() => {});

      return decoratePayment(updatedPayment);
    });
  }

  /**
   * Refund a successful payment.
   */
  async refundPayment(id, user, remarks) {
    assertRemarks(remarks, 'refund');
    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.status !== PAYMENT_STATUS.SUCCESS) {
      throw new ApiError(400, 'Only successful payments can be refunded.');
    }

    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Unauthorized refund access.');
    }

    return paymentRepository.transaction(async (tx) => {
      const updatedPayment = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.REFUNDED,
          remarks: remarks.trim(),
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'refunded',
            from_status: PAYMENT_STATUS.SUCCESS,
            to_status: PAYMENT_STATUS.REFUNDED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'refunded',
            from_status: PAYMENT_STATUS.SUCCESS,
            to_status: PAYMENT_STATUS.REFUNDED,
            performed_by_id: user.id,
            remarks: remarks.trim(),
          },
        }),
      ]);

      const invoice = await tx.invoice.findUnique({ where: { id: payment.invoice_id } });
      const refundAmount = Number(payment.amount);
      const newPaid = Math.max(0, Number(invoice.paid_amount) - refundAmount);
      const newRemaining = Math.max(0, Number(invoice.invoice_total) - newPaid);
      let newPaymentStatus = 'PARTIALLY_PAID';
      if (newPaid <= 0.01) {
        newPaymentStatus = 'UNPAID';
      }

      await tx.invoice.update({
        where: { id: payment.invoice_id },
        data: {
          paid_amount: newPaid,
          remaining_amount: newRemaining,
          payment_status: newPaymentStatus,
        },
      });

      const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.role;
      notificationService.createNotification(
        payment.created_by_id,
        'payment_refunded',
        '🔄 Payment Refunded',
        `Payment ${payment.payment_number} of ${payment.currency} ${payment.amount} has been refunded by ${actorName}. Remarks: ${remarks}`,
        'payment',
        payment.id,
      ).catch(() => {});

      return decoratePayment(updatedPayment);
    });
  }

  /**
   * Retry a failed payment.
   */
  async retryPayment(id, user) {
    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN, ROLES.MANAGER, ROLES.TEAM_LEAD].includes(user.role)) {
      throw new ApiError(403, 'Unauthorized to retry payment.');
    }

    const payment = await paymentRepository.findById(id);
    if (!payment) {
      throw new ApiError(404, 'Payment not found.');
    }

    if (payment.status !== PAYMENT_STATUS.FAILED) {
      throw new ApiError(400, 'Only failed payments can be retried.');
    }

    const updatedPayment = await paymentRepository.transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id },
        data: {
          status: PAYMENT_STATUS.INITIATED,
          gateway_status: 'NOT_VERIFIED',
          response_message: 'Payment retry queued. Process / Release Payment with verified UTR and confirmation.',
          gateway_reference: null,
          updated_by_id: user.id,
        },
      });

      await Promise.all([
        tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'retried',
            from_status: PAYMENT_STATUS.FAILED,
            to_status: PAYMENT_STATUS.INITIATED,
            performed_by_id: user.id,
            remarks: 'Failed payment reopened for settlement processing.',
          },
        }),
        tx.approvalLog.create({
          data: {
            entity_type: 'payment',
            entity_id: id,
            action: 'retried',
            from_status: PAYMENT_STATUS.FAILED,
            to_status: PAYMENT_STATUS.INITIATED,
            performed_by_id: user.id,
            remarks: 'Failed payment reopened for settlement processing.',
          },
        }),
      ]);

      return updated;
    });

    if ((payment.payment_provider || 'MANUAL').toUpperCase() !== 'MANUAL') {
      this.processGatewayPayment(id).catch(console.error);
    }
    const fresh = await paymentRepository.findById(updatedPayment.id);
    return decoratePayment(fresh || updatedPayment);
  }

  /**
   * Background payment provider execution logic.
   */
  async processGatewayPayment(paymentId, paymentObj = null, options = {}) {
    const payment = paymentObj || (await paymentRepository.findById(paymentId));
    if (!payment) return;
    if (payment.status !== PAYMENT_STATUS.INITIATED) return;

    try {
      await paymentRepository.update(paymentId, { status: PAYMENT_STATUS.PROCESSING });

      const provider = providerRegistry.get(payment.payment_provider);
      const gatewayResponse = await provider.process(
        Number(payment.amount),
        payment.currency,
        payment.payment_number,
      );

      await paymentRepository.transaction(async (tx) => {
        const statusMap = {
          SUCCESS: PAYMENT_STATUS.SUCCESS,
          FAILED: PAYMENT_STATUS.FAILED,
        };

        const finalStatus = statusMap[gatewayResponse.status] || PAYMENT_STATUS.FAILED;

        const resolvedTxnRef = payment.provider_transaction_id || gatewayResponse.transactionId || null;
        const resolvedGatewayStatus = gatewayResponse.gatewayStatus || gatewayResponse.status;
        const resolvedDate = options.paymentDate || payment.payment_date || new Date();
        const updatedPayment = await tx.payment.update({
          where: { id: paymentId },
          data: {
            status: finalStatus,
            provider_transaction_id: resolvedTxnRef,
            gateway_reference: gatewayResponse.gatewayReference,
            payment_gateway_response: gatewayResponse.response,
            gateway_status: resolvedGatewayStatus,
            response_message: gatewayResponse.message,
            payment_date: finalStatus === PAYMENT_STATUS.SUCCESS ? resolvedDate : null,
          },
        });

        const invoice = payment.invoice_id
          ? await tx.invoice.findUnique({
              where: { id: payment.invoice_id },
              include: { purchase_order: true, vendor: true },
            })
          : null;

        let instStatus = 'PAID';
        if (finalStatus === PAYMENT_STATUS.SUCCESS && payment.installment_id) {
          const freshInst = await tx.installment.findUnique({ where: { id: payment.installment_id } });
          if (freshInst) {
            const instNewPaid = toMoney(Number(freshInst.paid_amount || 0) + Number(payment.amount || 0));
            const instNewRemaining = toMoney(Math.max(0, Number(freshInst.amount || 0) - instNewPaid));
            instStatus = instNewRemaining <= 0.01 ? 'PAID' : 'PARTIALLY_PAID';
            await tx.installment.update({
              where: { id: payment.installment_id },
              data: {
                paid_amount: instNewPaid,
                remaining_amount: instNewRemaining,
                status: instStatus,
                paid_date: instStatus === 'PAID' ? new Date() : null,
              },
            });
          }
        }

        let paymentStatus = 'UNPAID';
        if (invoice) {
          const successfulPayments = await tx.payment.findMany({
            where: { invoice_id: payment.invoice_id, status: PAYMENT_STATUS.SUCCESS },
          });

          const totalPaid = toMoney(successfulPayments.reduce((sum, p) => sum + Number(p.amount), 0));
          const invoiceTotal = Number(invoice.invoice_total || invoice.amount || 0);
          const remainingAmount = toMoney(Math.max(0, invoiceTotal - totalPaid));
          const poPaymentType = invoice.purchase_order?.payment_type || 'ONE_TIME';
          const allInstsPaid = poPaymentType !== 'INSTALLMENT' || (await tx.installment.findMany({
            where: { purchase_order_id: invoice.purchase_order_id },
          })).every((inst) =>
            inst.id === payment.installment_id ? instStatus === 'PAID' : (inst.status === 'PAID' || Number(inst.remaining_amount) <= 0.01)
          );

          if (remainingAmount <= 0.01 && totalPaid > 0 && allInstsPaid) {
            paymentStatus = 'PAID';
          } else if (totalPaid > 0) {
            paymentStatus = 'PARTIALLY_PAID';
          } else if (finalStatus === PAYMENT_STATUS.FAILED && Number(invoice.paid_amount) === 0) {
            paymentStatus = 'PAYMENT_FAILED';
          } else {
            paymentStatus = invoice.payment_status;
          }

          await tx.invoice.update({
            where: { id: payment.invoice_id },
            data: {
              paid_amount: totalPaid,
              remaining_amount: remainingAmount,
              payment_status: paymentStatus,
              ...(paymentStatus === 'PAID' && { status: INVOICE_STATUS.PAID }),
              last_payment_date: finalStatus === PAYMENT_STATUS.SUCCESS ? new Date() : invoice.last_payment_date,
              last_payment_id: finalStatus === PAYMENT_STATUS.SUCCESS ? paymentId : invoice.last_payment_id,
            },
          });
        } else if (finalStatus === PAYMENT_STATUS.FAILED) {
          paymentStatus = 'PAYMENT_FAILED';
        }

        await tx.auditLog.create({
          data: {
            entity_type: 'payment',
            entity_id: paymentId,
            action: finalStatus === PAYMENT_STATUS.FAILED ? 'payment_failed' : finalStatus.toLowerCase(),
            from_status: PAYMENT_STATUS.PROCESSING,
            to_status: finalStatus,
            performed_by_id: payment.processed_by_id || payment.approved_by_id || payment.created_by_id || null,
            remarks: `Payment processing completed (${gatewayResponse.message}). Invoice status: ${paymentStatus}.`,
            new_value: {
              paymentId,
              paymentNumber: payment.payment_number || null,
              referenceNumber: resolvedTxnRef || payment.payment_number || paymentId,
              invoiceId: payment.invoice_id || null,
              invoiceNumber: invoice?.invoice_number || null,
              poNumber: invoice?.purchase_order?.po_number || null,
              vendorName: invoice?.vendor?.name || null,
              amount: payment.amount !== undefined ? Number(payment.amount) : null,
              gatewayStatus: gatewayResponse.status,
              invoicePaymentStatus: paymentStatus,
              status: finalStatus,
            },
          },
        });

        const notifyTargets = new Set([payment.created_by_id, invoice?.created_by_id].filter(Boolean));
        for (const uid of notifyTargets) {
          notificationService
            .createNotification(
              uid,
              finalStatus === PAYMENT_STATUS.SUCCESS ? 'payment_completed' : 'payment_failed',
              finalStatus === PAYMENT_STATUS.SUCCESS ? 'Payment Success' : 'Payment Failed',
              `Payment ${payment.payment_number} for ${invoice?.invoice_number || 'invoice'} (${payment.currency} ${payment.amount}) has ${finalStatus.toLowerCase()}. Ref: ${resolvedTxnRef || 'N/A'}.`,
              'payment',
              paymentId,
            )
            .catch(() => {});
        }
      });
    } catch (error) {
      console.error(`[PaymentService] Gateway process crash for payment ID ${paymentId}:`, error.message);
      await paymentRepository
        .update(paymentId, {
          status: PAYMENT_STATUS.FAILED,
          response_message: `Gateway execution failed: ${error.message}`,
        })
        .catch(console.error);
      await createAuditEntrySafely(prisma, {
        entityType: 'payment',
        entityId: paymentId,
        action: 'payment_failed',
        fromStatus: PAYMENT_STATUS.PROCESSING,
        toStatus: PAYMENT_STATUS.FAILED,
        remarks: `Gateway execution failed for payment ${paymentId}: ${error.message}`,
        newValue: {
          paymentId,
          error: error.message,
          status: PAYMENT_STATUS.FAILED,
        },
      });
    }
  }

  /**
   * TASK 3 — Get Approval & Audit History for a Payment.
   * Merges audit_logs and approval_logs and returns complete timeline.
   */
  async getPaymentHistory(paymentId) {
    const [auditLogs, approvalLogs] = await Promise.all([
      prisma.auditLog.findMany({
        where: { entity_type: 'payment', entity_id: paymentId },
        orderBy: { created_at: 'asc' },
        include: {
          performed_by: {
            select: { id: true, email: true, first_name: true, last_name: true, role: true },
          },
        },
      }),
      approvalRepository.findByEntity('payment', paymentId),
    ]);

    const combined = [...auditLogs, ...approvalLogs].sort(
      (a, b) => new Date(a.created_at) - new Date(b.created_at),
    );

    // Deduplicate entries by timestamp + action
    const seen = new Set();
    const history = [];

    for (const item of combined) {
      const key = `${item.action}-${new Date(item.created_at).getTime()}-${item.performed_by_id}`;
      if (!seen.has(key)) {
        seen.add(key);
        const performer = item.performed_by || item.performedBy;
        const performerName = performer
          ? `${performer.first_name || ''} ${performer.last_name || ''}`.trim() || performer.email
          : 'System';

        history.push({
          id: item.id,
          action: item.action,
          fromStatus: item.from_status || item.fromStatus || null,
          toStatus: item.to_status || item.toStatus || null,
          performedBy: performerName,
          performedById: item.performed_by_id || item.performedById || null,
          role: performer?.role || null,
          remarks: item.remarks || null,
          ipAddress: item.ip_address || null,
          userAgent: item.user_agent || null,
          createdAt: item.created_at,
        });
      }
    }

    return history;
  }

  /**
   * TASK 5 — Live Dashboard Statistics from PostgreSQL.
   * Returns live counts and sums for pending, approved, rejected, today's, and monthly requests.
   */
  async getPaymentPipeline(user) {
    const roleLabel = (r) => {
      if (r === ROLES.TEAM_LEAD) return 'Team Lead';
      if (r === ROLES.MANAGER) return 'Manager';
      if (r === ROLES.FINANCE_HEAD) return 'Finance Head';
      return r || 'Approver';
    };

    const invoices = await prisma.invoice.findMany({
      where: {
        deleted_at: null,
        status: { notIn: [INVOICE_STATUS.DRAFT, INVOICE_STATUS.CANCELLED] },
        ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
      },
      include: {
        vendor: {
          select: { id: true, name: true, vendor_code: true, gst_number: true },
        },
        purchase_order: {
          include: {
            installments: { orderBy: { installment_number: 'asc' } },
            grns: { where: { deleted_at: null }, orderBy: { created_at: 'desc' }, take: 1 },
          },
        },
        three_way_matches: {
          orderBy: { created_at: 'desc' },
          take: 1,
        },
        payment_approvals: {
          orderBy: { requested_at: 'desc' },
          take: 1,
          include: {
            approver: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
          },
        },
        payments: {
          where: { status: { in: ['PENDING', 'INITIATED', 'PROCESSING', 'SUCCESS', 'COMPLETED'] } },
          orderBy: { created_at: 'desc' },
          select: { id: true, payment_number: true, status: true, amount: true, installment_id: true },
        },
      },
      orderBy: { updated_at: 'desc' },
      take: 60,
    });

    const mapped = invoices.map((inv) => {
      const match = inv.three_way_matches?.[0] || null;
      const latestApproval = inv.payment_approvals?.[0] || null;
      const processingPayment = (inv.payments || []).find((p) => ['INITIATED', 'PROCESSING'].includes(p.status)) || null;
      const pendingPayment = (inv.payments || []).find((p) => p.status === PAYMENT_STATUS.PENDING) || null;
      const invoiceTotal = toMoney(inv.invoice_total || inv.amount || 0);
      const paidAmount = toMoney(inv.paid_amount || 0);
      const remainingAmount = toMoney(inv.remaining_amount ?? Math.max(0, invoiceTotal - paidAmount));
      const isFullyPaid =
        inv.payment_status === 'PAID' ||
        inv.status === 'PAID' ||
        (remainingAmount <= 0.01 && paidAmount > 0 && !pendingPayment && !processingPayment);

      const grnSnap = match?.grn_snapshot || match?.grnSnapshot;
      const directGrn = inv.purchase_order?.grns?.[0];
      const grnNumber =
        grnSnap?.grnNumber ||
        grnSnap?.grn_number ||
        directGrn?.grn_number ||
        inv.tax_summary?.grnNumber ||
        null;

      const invStatusUpper = String(inv.status || '').toUpperCase();
      const matchStatusUpper = String(inv.three_way_match_status || match?.status || 'PENDING').toUpperCase();
      const adminReviewUpper = String(match?.admin_review_status || inv.admin_review_status || 'PENDING').toUpperCase();
      const approverName = latestApproval?.approver
        ? `${latestApproval.approver.first_name || ''} ${latestApproval.approver.last_name || ''}`.trim() || latestApproval.approver.email
        : null;
      const dynamicRole =
        latestApproval?.required_role ||
        inv.required_approval_role ||
        getRequiredPaymentApprovalRole(remainingAmount > 0 ? remainingAmount : invoiceTotal, inv.currency);

      let pipelineStage = 'MATCHING_PENDING';
      let pipelineStageLabel = 'Matching Pending';

      if (isFullyPaid) {
        pipelineStage = 'PAID';
        pipelineStageLabel = 'Paid';
      } else if (processingPayment) {
        pipelineStage = 'PAYMENT_PROCESSING';
        pipelineStageLabel =
          processingPayment.status === PAYMENT_STATUS.INITIATED
            ? `Payment Approved — Ready for Execution (${processingPayment.payment_number})`
            : `Payment Processing (${processingPayment.payment_number})`;
      } else if (pendingPayment) {
        pipelineStage = 'PAYMENT_PENDING_RELEASE';
        pipelineStageLabel = `Payment Processing — Request ${pendingPayment.payment_number} Pending Release`;
      } else if (
        invStatusUpper === INVOICE_STATUS.REJECTED ||
        latestApproval?.status === 'REJECTED' ||
        adminReviewUpper === 'REJECTED'
      ) {
        pipelineStage = 'REJECTED';
        pipelineStageLabel = latestApproval?.status === 'REJECTED' ? 'Rejected at Payment Approval' : 'Rejected';
      } else if (invStatusUpper === INVOICE_STATUS.ON_HOLD || latestApproval?.status === 'ON_HOLD') {
        pipelineStage = 'ON_HOLD';
        pipelineStageLabel = `On Hold (${roleLabel(dynamicRole)})`;
      } else if (latestApproval?.status === 'PENDING') {
        pipelineStage = 'PAYMENT_APPROVAL_PENDING';
        pipelineStageLabel = `Payment Approval Pending — ${roleLabel(latestApproval.required_role)}${approverName ? ` (${approverName})` : ''}`;
      } else if (inv.payment_status === 'PARTIALLY_PAID' || invStatusUpper === 'PARTIALLY_PAID') {
        pipelineStage = 'PARTIALLY_PAID';
        pipelineStageLabel = 'Partially Paid — Ready for Next Release';
      } else if (latestApproval?.status === 'APPROVED' && invStatusUpper === INVOICE_STATUS.APPROVED) {
        pipelineStage = 'PAYMENT_APPROVED';
        pipelineStageLabel = 'Payment Approved — Ready for Release';
      } else if (
        [
          INVOICE_STATUS.PENDING_TEAM_LEAD,
          INVOICE_STATUS.PENDING_MANAGER,
          INVOICE_STATUS.PENDING_FINANCE_HEAD,
          'PENDING_PAYMENT',
        ].includes(invStatusUpper) &&
        adminReviewUpper === 'APPROVED'
      ) {
        pipelineStage = 'PAYMENT_APPROVAL_PENDING';
        pipelineStageLabel = `Payment Approval Pending — ${roleLabel(dynamicRole)}`;
      } else if (matchStatusUpper === 'MATCHED' && adminReviewUpper === 'PENDING') {
        pipelineStage = 'FINANCE_VERIFICATION_PENDING';
        pipelineStageLabel = 'Matching Completed — Finance Verification Pending';
      } else if (matchStatusUpper === 'MATCHED' && adminReviewUpper === 'APPROVED') {
        pipelineStage = 'MATCHING_COMPLETED';
        pipelineStageLabel = 'Matching Completed';
      } else if (['MISMATCH', 'PARTIAL_MATCH', 'UNMATCHED'].includes(matchStatusUpper)) {
        pipelineStage = 'MATCHING_MISMATCH';
        pipelineStageLabel = `Matching Review Needed (${matchStatusUpper})`;
      }

      const installmentPlan = summarizeInstallmentPlan(inv.purchase_order?.installments || [], inv);
      return {
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        invoiceDate: inv.invoice_date,
        dueDate: inv.due_date,
        invoiceStatus: inv.status,
        paymentStatus: inv.payment_status,
        poId: inv.purchase_order_id,
        poNumber: inv.purchase_order?.po_number || null,
        poPaymentType: inv.purchase_order?.payment_type || 'ONE_TIME',
        nextPayableAmount: installmentPlan.currentInstallment
          ? installmentPlan.currentInstallment.remainingAmount
          : remainingAmount,
        currentInstallment: installmentPlan.currentInstallment,
        paidInstallments: installmentPlan.paidInstallmentCount,
        totalInstallments: installmentPlan.installmentCount,
        grnNumber,
        vendorId: inv.vendor_id,
        vendorName: inv.vendor?.name || null,
        vendorCode: inv.vendor?.vendor_code || null,
        threeWayMatchId: match?.id || null,
        threeWayMatchStatus: inv.three_way_match_status || match?.status || 'PENDING',
        threeWayMatchPercentage: Number(inv.three_way_match_percentage || match?.match_percentage || 0),
        adminReviewStatus: match?.admin_review_status || inv.admin_review_status || null,
        paymentApprovalId: latestApproval?.id || null,
        paymentApprovalStatus: latestApproval?.status || null,
        paymentApprovalRole:
          latestApproval?.required_role || (adminReviewUpper === 'APPROVED' ? dynamicRole : null),
        paymentApproverName: approverName,
        pendingPaymentId: pendingPayment?.id || null,
        pendingPaymentNumber: pendingPayment?.payment_number || null,
        processingPaymentId: processingPayment?.id || null,
        processingPaymentNumber: processingPayment?.payment_number || null,
        processingPaymentStatus: processingPayment?.status || null,
        invoiceTotal,
        paidAmount,
        remainingAmount,
        currency: inv.currency || 'INR',
        pipelineStage,
        pipelineStageLabel,
        updatedAt: inv.updated_at,
      };
    });

    return mapped.sort((a, b) => {
      const aPaid = a.pipelineStage === 'PAID' ? 1 : 0;
      const bPaid = b.pipelineStage === 'PAID' ? 1 : 0;
      if (aPaid !== bPaid) return aPaid - bPaid;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });
  }

  async getPaymentStats(user) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let roleWhere = {};
    let paScopeWhere = {};
    let invoiceScopeWhere = {};
    if (user.role === ROLES.CASE_MANAGER) {
      roleWhere = { OR: [{ created_by_id: user.id }, { invoice: { created_by_id: user.id } }] };
      paScopeWhere = { OR: [{ requested_by_id: user.id }, { invoice: { created_by_id: user.id } }] };
      invoiceScopeWhere = { created_by_id: user.id };
    } else if ([ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(user.role)) {
      roleWhere = paymentWhereForApprovalRole(user.role) || {};
      paScopeWhere = user.role === ROLES.FINANCE_HEAD ? {} : { OR: [{ approver_id: user.id }, { required_role: user.role }] };
    }

    const pendingWhere = { ...roleWhere, status: PAYMENT_STATUS.PENDING };
    const approvedWhere = {
      ...roleWhere,
      status: { in: [PAYMENT_STATUS.INITIATED, PAYMENT_STATUS.PROCESSING, PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.COMPLETED] },
    };
    const rejectedWhere = {
      ...roleWhere,
      status: { in: [PAYMENT_STATUS.FAILED, PAYMENT_STATUS.RETURNED, PAYMENT_STATUS.CANCELLED] },
    };

    const [
      pendingPaymentsList,
      approved,
      rejected,
      todayRequests,
      monthlyRequests,
      approvedSum,
      totalSum,
      pendingPAList,
      awaitingMatchInvoices,
      eligibleReadyInvoices,
    ] = await Promise.all([
      prisma.payment.findMany({ where: pendingWhere, select: { id: true, invoice_id: true, amount: true } }),
      prisma.payment.count({ where: approvedWhere }),
      prisma.payment.count({ where: rejectedWhere }),
      prisma.payment.count({ where: { ...roleWhere, created_at: { gte: startOfToday } } }),
      prisma.payment.count({ where: { ...roleWhere, created_at: { gte: startOfMonth } } }),
      prisma.payment.aggregate({ where: approvedWhere, _sum: { amount: true } }),
      prisma.payment.aggregate({ where: roleWhere, _sum: { amount: true } }),
      prisma.paymentApproval.findMany({
        where: { ...paScopeWhere, status: { in: ['PENDING', 'ON_HOLD'] }, payment_id: null },
        select: { id: true, invoice_id: true, amount: true },
      }),
      prisma.invoice.findMany({
        where: {
          ...invoiceScopeWhere,
          deleted_at: null,
          three_way_match_status: 'MATCHED',
          status: {
            in: [
              INVOICE_STATUS.PENDING_ADMIN_REVIEW,
              'PENDING_PAYMENT',
              INVOICE_STATUS.PENDING_TEAM_LEAD,
              INVOICE_STATUS.PENDING_MANAGER,
              INVOICE_STATUS.PENDING_FINANCE_HEAD,
            ],
          },
        },
        select: { id: true, invoice_total: true, amount: true, remaining_amount: true },
      }),
      prisma.invoice.findMany({
        where: {
          ...invoiceScopeWhere,
          deleted_at: null,
          three_way_match_status: 'MATCHED',
          status: { in: [INVOICE_STATUS.APPROVED, 'PARTIALLY_PAID', 'PENDING_PAYMENT'] },
          payment_status: { not: 'PAID' },
          remaining_amount: { gt: 0 },
          payment_approvals: { some: { status: 'APPROVED' } },
        },
        select: {
          id: true,
          invoice_total: true,
          amount: true,
          remaining_amount: true,
          payments: { where: { status: PAYMENT_STATUS.PENDING }, select: { id: true } },
        },
      }),
    ]);

    // Deduplicate pending items by invoice_id so the same invoice/payment is never counted twice
    const seenPendingInvoices = new Set();
    let pendingAmount = 0;
    let pending = 0;
    for (const p of pendingPaymentsList) {
      pending += 1;
      pendingAmount += Number(p.amount || 0);
      if (p.invoice_id) seenPendingInvoices.add(p.invoice_id);
    }
    for (const pa of pendingPAList) {
      if (pa.invoice_id && seenPendingInvoices.has(pa.invoice_id)) continue;
      pending += 1;
      pendingAmount += Number(pa.amount || 0);
      if (pa.invoice_id) seenPendingInvoices.add(pa.invoice_id);
    }
    for (const inv of awaitingMatchInvoices) {
      if (seenPendingInvoices.has(inv.id)) continue;
      pending += 1;
      pendingAmount += Number(inv.remaining_amount ?? inv.invoice_total ?? inv.amount ?? 0);
      seenPendingInvoices.add(inv.id);
    }

    const readyWithoutPendingPayment = eligibleReadyInvoices.filter((inv) => !(inv.payments?.length));

    return {
      pending,
      approved,
      rejected,
      todayRequests,
      monthlyRequests,
      pendingPaymentCount: pendingPaymentsList.length,
      pendingApprovalCount: pendingPAList.length,
      awaitingInvoiceApprovalCount: awaitingMatchInvoices.length,
      eligibleReadyCount: readyWithoutPendingPayment.length,
      eligibleReadyAmount: readyWithoutPendingPayment.reduce(
        (sum, inv) => sum + Number(inv.remaining_amount ?? inv.invoice_total ?? inv.amount ?? 0),
        0,
      ),
      pendingAmount: toMoney(pendingAmount),
      approvedAmount: Number(approvedSum._sum.amount || 0),
      totalAmount: Number(totalSum._sum.amount || 0),
      approvalLimits: {
        teamLeadMax: TEAM_LEAD_PAYMENT_APPROVAL_MAX,
        managerMax: FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD,
        financeHeadAbove: FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD,
        financeHeadMin: FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD,
      },
    };
  }

  async getPaymentCreationStats(user) {
    const [pendingApprovals, rejectedApprovals, matchedAndApproved, alreadyPaid, eligible] = await Promise.all([
      prisma.paymentApproval.count({
        where: {
          status: 'PENDING',
          ...(user.role === ROLES.CASE_MANAGER && { requested_by_id: user.id }),
        },
      }),
      prisma.paymentApproval.count({
        where: {
          status: 'REJECTED',
          ...(user.role === ROLES.CASE_MANAGER && { requested_by_id: user.id }),
        },
      }),
      prisma.invoice.count({
        where: {
          status: 'APPROVED',
          three_way_match_status: 'MATCHED',
          deleted_at: null,
          ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
        },
      }),
      prisma.invoice.count({
        where: {
          payment_status: 'PAID',
          deleted_at: null,
          ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
        },
      }),
      prisma.invoice.count({
        where: {
          status: 'APPROVED',
          three_way_match_status: 'MATCHED',
          payment_status: { not: 'PAID' },
          remaining_amount: { gt: 0 },
          deleted_at: null,
          payment_approvals: {
            some: {
              status: 'APPROVED',
            },
          },
          ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
        },
      }),
    ]);

    return {
      pendingApproval: pendingApprovals,
      rejected: rejectedApprovals,
      matchedApproved: matchedAndApproved,
      alreadyPaid: alreadyPaid,
      eligibleForPayment: eligible,
    };
  }
}

export default new PaymentService();

// approved_at: new Date()
// notifyPaymentApprovalRequested


