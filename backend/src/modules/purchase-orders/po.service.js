import ApiError from '../../utils/ApiError.js';
import purchaseOrderRepository from './po.repository.js';
import vendorRepository from '../vendors/vendor.repository.js';
import { ROLES } from '../../zodSchema/index.js';
import { VENDOR_MESSAGES, isVendorApprovedAndActive } from '../vendors/vendor.constants.js';
import prisma from '../../config/prisma.js';
import notificationService from '../notifications/notification.service.js';
import { ensureProductRequestSchema } from '../product-requests/productRequest.repository.js';
import { ensureQuotationComparisonSchema } from '../quotation-comparisons/quotationComparison.repository.js';
import {
  actorDisplayName,
  buildActorMeta,
  createAuditEntry,
  sanitizeAuditPayload,
} from '../../utils/audit-helper.js';

export const PO_STATUS = {
  CREATED: 'created',
  CLOSED: 'closed',
  CANCELLED: 'cancelled',
};

const ALLOWED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED'];
const DEFAULT_GST_RATE = Number(process.env.DEFAULT_PO_GST_RATE || 0);
const COMPANY_STATE = String(process.env.COMPANY_STATE || process.env.DEFAULT_COMPANY_STATE || '').trim().toLowerCase();

const ensurePurchaseOrderNumberSequence = async () => {
  await prisma.$executeRawUnsafe(`
    CREATE SEQUENCE IF NOT EXISTS purchase_order_number_seq START WITH 1 INCREMENT BY 1;
  `);

  await prisma.$executeRawUnsafe(`
    DO $$
    DECLARE
      max_po_number bigint;
      seq_last_val bigint;
    BEGIN
      SELECT COALESCE(MAX((regexp_match(po_number, '([0-9]+)$'))[1]::bigint), 0)
      INTO max_po_number
      FROM purchase_orders
      WHERE po_number ~ '[0-9]+$';

      SELECT last_value INTO seq_last_val FROM purchase_order_number_seq;

      IF max_po_number > seq_last_val THEN
        PERFORM setval('purchase_order_number_seq', max_po_number, true);
      ELSIF seq_last_val < 1 THEN
        PERFORM setval('purchase_order_number_seq', 1, false);
      END IF;
    END $$;
  `);
};

const generatePoNumber = async () => {
  const year = new Date().getFullYear();
  let nextValue = null;

  try {
    const rows = await prisma.$queryRaw`SELECT nextval('purchase_order_number_seq')::bigint AS value`;
    nextValue = Number(rows?.[0]?.value || 0);
  } catch (error) {
    if (error?.code === 'P2010' || String(error?.message || '').includes('purchase_order_number_seq')) {
      try {
        await ensurePurchaseOrderNumberSequence();
        const rows = await prisma.$queryRaw`SELECT nextval('purchase_order_number_seq')::bigint AS value`;
        nextValue = Number(rows?.[0]?.value || 0);
      } catch (_seqError) {
        // Fallback using max po_number in DB
        const lastPO = await prisma.purchaseOrder.findFirst({
          where: { po_number: { startsWith: `PO-${year}` } },
          orderBy: { po_number: 'desc' },
          select: { po_number: true },
        });
        const match = lastPO?.po_number?.match(/(\d+)$/);
        nextValue = (match ? parseInt(match[1], 10) : 0) + 1;
      }
    } else {
      throw error;
    }
  }

  const formattedSeq = String(nextValue).padStart(4, '0');
  let candidate = `PO-${year}-${formattedSeq}`;

  let exists = await prisma.purchaseOrder.findUnique({
    where: { po_number: candidate },
    select: { id: true },
  });
  while (exists) {
    nextValue += 1;
    candidate = `PO-${year}-${String(nextValue).padStart(4, '0')}`;
    exists = await prisma.purchaseOrder.findUnique({
      where: { po_number: candidate },
      select: { id: true },
    });
  }

  return candidate;
};

const roundMoney = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const moneyToCents = (value) => Math.round(Number(value || 0) * 100);
const centsToMoney = (value) => roundMoney(Number(value || 0) / 100);

const addMonths = (date, monthsToAdd) => {
  const result = new Date(date);
  const originalDay = result.getDate();
  result.setMonth(result.getMonth() + monthsToAdd);
  if (result.getDate() !== originalDay) {
    result.setDate(0);
  }
  return result;
};

const calculatePurchaseOrderTax = ({ vendor, items = [], otherCharges = 0 }) => {
  const vendorState = String(vendor?.state || '').trim().toLowerCase();
  const isIntraState = Boolean(COMPANY_STATE && vendorState && COMPANY_STATE === vendorState);

  let subtotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const calculatedItems = items.map((item, index) => {
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unitPrice ?? item.rate ?? 0);
    const taxableAmount = roundMoney(quantity * unitPrice);
    const gstRate = Number(item.gstRate ?? DEFAULT_GST_RATE);
    const cgstRate = isIntraState ? roundMoney(gstRate / 2) : 0;
    const sgstRate = isIntraState ? roundMoney(gstRate / 2) : 0;
    const igstRate = isIntraState ? 0 : gstRate;
    const cgstAmount = roundMoney((taxableAmount * cgstRate) / 100);
    const sgstAmount = roundMoney((taxableAmount * sgstRate) / 100);
    const igstAmount = roundMoney((taxableAmount * igstRate) / 100);
    const gstAmount = roundMoney(cgstAmount + sgstAmount + igstAmount);
    const lineTotal = roundMoney(taxableAmount + gstAmount);

    subtotal += taxableAmount;
    taxableTotal += taxableAmount;
    cgstTotal += cgstAmount;
    sgstTotal += sgstAmount;
    igstTotal += igstAmount;

    return {
      lineNumber: index + 1,
      itemName: item.itemName,
      description: item.description,
      unit: item.unit || null,
      itemCode: item.itemCode || null,
      quantity,
      unitPrice,
      gstRate,
      taxableAmount,
      cgstRate,
      sgstRate,
      igstRate,
      cgstAmount,
      sgstAmount,
      igstAmount,
      gstAmount,
      lineTotal,
      ...(item.specifications !== undefined && { specifications: item.specifications || null }),
      ...(item.requestedQuantity !== undefined && { requestedQuantity: Number(item.requestedQuantity) }),
      ...(item.quotedQuantity !== undefined && { quotedQuantity: Number(item.quotedQuantity) }),
      ...(item.quotationRebate !== undefined && { quotationRebate: roundMoney(item.quotationRebate) }),
      ...(item.deliveryCharges !== undefined && { deliveryCharges: roundMoney(item.deliveryCharges) }),
      ...(item.otherCharges !== undefined && { otherCharges: roundMoney(item.otherCharges) }),
    };
  });

  const totalGst = roundMoney(cgstTotal + sgstTotal + igstTotal);
  const preRoundTotal = roundMoney(taxableTotal + totalGst + Number(otherCharges || 0));
  const grandTotal = Math.round(preRoundTotal);

  return {
    items: calculatedItems,
    summary: {
      companyState: COMPANY_STATE || null,
      vendorState: vendor?.state || null,
      taxType: isIntraState ? 'CGST_SGST' : 'IGST',
      subtotal: roundMoney(subtotal),
      taxableAmount: roundMoney(taxableTotal),
      cgstTotal: roundMoney(cgstTotal),
      sgstTotal: roundMoney(sgstTotal),
      igstTotal: roundMoney(igstTotal),
      totalGst,
      otherCharges: roundMoney(otherCharges),
      roundOff: roundMoney(grandTotal - preRoundTotal),
      grandTotal: roundMoney(grandTotal),
    },
  };
};

const actorName = (user) => `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.email || user?.role || 'System';

const summarizeChanges = (oldValue, newValue, fields) => fields
  .filter((field) => JSON.stringify(oldValue?.[field] ?? null) !== JSON.stringify(newValue?.[field] ?? null))
  .join(', ') || 'No material field changes detected';

const VENDOR_MASTER_REQUIRED_FOR_PO = [
  ['Vendor GST Number', (vendor) => vendor.gst_number || vendor.tax_id || vendor.vendorGst || vendor.gstNumber],
  ['Vendor Contact Person', (vendor) => vendor.contact_person || vendor.vendorContactPerson || vendor.name || vendor.vendorName],
  ['Vendor Email', (vendor) => vendor.email || vendor.vendorEmail],
  ['Vendor Phone', (vendor) => vendor.phone || vendor.vendorPhone],
  ['Vendor State', (vendor) => vendor.state || vendor.vendorState],
];

const assertVendorMasterReadyForPO = (vendor) => {
  const missing = VENDOR_MASTER_REQUIRED_FOR_PO
    .filter(([, getter]) => !getter(vendor))
    .map(([label]) => label);
  if (missing.length) {
    throw new ApiError(400, `Vendor Master data is incomplete. Complete these fields in Vendor Master before creating a Purchase Order: ${missing.join(', ')}.`);
  }
};

const generateInstallmentsFromDuration = (poGrandTotal, durationMonths, startDate) => {
  const months = Number(durationMonths || 0);
  if (!Number.isInteger(months) || months <= 0) {
    throw new ApiError(400, 'Installment duration is required when Installment Payment is selected.');
  }

  const totalCents = moneyToCents(poGrandTotal);
  const baseCents = Math.floor(totalCents / months);
  const schedule = [];
  let allocatedCents = 0;
  const anchorDate = startDate ? new Date(startDate) : new Date();

  for (let i = 0; i < months; i += 1) {
    const isLast = i === months - 1;
    const amountCents = isLast ? totalCents - allocatedCents : baseCents;
    allocatedCents += amountCents;
    schedule.push({
      installmentNumber: i + 1,
      amount: centsToMoney(amountCents),
      dueDate: addMonths(anchorDate, i + 1),
      remarks: `Month ${i + 1} installment`,
    });
  }

  return schedule;
};

const validateAndPrepareInstallments = (paymentType, rawInstallments, poGrandTotal, durationMonths, startDate) => {
  if (paymentType !== 'INSTALLMENT') {
    return [];
  }

  const sourceInstallments = Array.isArray(rawInstallments) && rawInstallments.length > 0
    ? rawInstallments
    : generateInstallmentsFromDuration(poGrandTotal, durationMonths, startDate);

  let installmentTotal = 0;
  const numbersSeen = new Set();
  const prepared = [];

  for (let i = 0; i < sourceInstallments.length; i++) {
    const inst = sourceInstallments[i];
    const instNum = Number(inst.installmentNumber || i + 1);
    const amount = roundMoney(inst.amount);
    const dueDate = inst.dueDate ? new Date(inst.dueDate) : null;

    if (isNaN(amount) || amount <= 0) {
      throw new ApiError(400, `Installment #${instNum} amount must be greater than zero.`);
    }

    if (!dueDate || isNaN(dueDate.getTime())) {
      throw new ApiError(400, `Installment #${instNum} has an invalid or missing due date.`);
    }

    if (numbersSeen.has(instNum)) {
      throw new ApiError(400, `Duplicate installment number #${instNum} found.`);
    }
    numbersSeen.add(instNum);

    installmentTotal = roundMoney(installmentTotal + amount);

    prepared.push({
      installment_number: instNum,
      amount,
      due_date: dueDate,
      status: 'PENDING',
      paid_amount: 0,
      remaining_amount: amount,
      remarks: inst.remarks || null,
    });
  }

  const diff = Math.abs(installmentTotal - poGrandTotal);
  if (diff > 0.01) {
    throw new ApiError(
      400,
      `Total installment amount (₹${installmentTotal.toLocaleString('en-IN')}) does not match the Purchase Order total amount (₹${poGrandTotal.toLocaleString('en-IN')}).`,
    );
  }

  return prepared;
};

class PurchaseOrderService {
  async getAllowedVendorForPurchaseOrder(vendorId, user) {
    const vendor = await vendorRepository.findById(vendorId);
    if (!vendor) {
      throw new ApiError(404, VENDOR_MESSAGES.NOT_FOUND);
    }

    if (!isVendorApprovedAndActive(vendor)) {
      throw new ApiError(400, VENDOR_MESSAGES.ONLY_APPROVED_FOR_PO);
    }

    assertVendorMasterReadyForPO(vendor);

    return vendor;
  }

  async calculatePurchaseOrderTaxPreview(payload, user) {
    const vendor = await this.getAllowedVendorForPurchaseOrder(payload.vendorId, user);
    return calculatePurchaseOrderTax({
      vendor,
      items: payload.items,
      otherCharges: payload.otherCharges,
    });
  }

  async createPurchaseOrder(payload, user) {
    const vendor = await this.getAllowedVendorForPurchaseOrder(payload.vendorId, user);
    const currency = (payload.currency || 'INR').toUpperCase();

    if (!ALLOWED_CURRENCIES.includes(currency)) {
      throw new ApiError(400, `Currency must be one of: ${ALLOWED_CURRENCIES.join(', ')}`);
    }

    try {
      const taxCalculation = calculatePurchaseOrderTax({
        vendor,
        items: payload.items,
        otherCharges: payload.otherCharges,
      });

      const paymentType = payload.paymentType || 'ONE_TIME';
      const preparedInstallments = validateAndPrepareInstallments(
        paymentType,
        payload.installments,
        taxCalculation.summary.grandTotal,
        payload.installmentDurationMonths,
        payload.orderDate,
      );

      if (payload.productRequestId) {
        await ensureProductRequestSchema();
      }
      if (payload.quotationComparisonId) {
        await ensureQuotationComparisonSchema();
        await ensureProductRequestSchema();
      }

      const poNumber = await generatePoNumber();

      const created = await purchaseOrderRepository.transaction(async (tx) => {
        let linkedComparison = null;
        if (payload.quotationComparisonId) {
          linkedComparison = await tx.quotationComparison.findUnique({
            where: { id: payload.quotationComparisonId },
          });

          if (!linkedComparison || linkedComparison.deleted_at) {
            throw new ApiError(404, 'Linked Quotation Comparison not found.');
          }
          if (linkedComparison.status === 'PO_GENERATED' || linkedComparison.generated_po_id) {
            throw new ApiError(409, 'A Purchase Order has already been generated for this quotation comparison.');
          }
          if (linkedComparison.status !== 'APPROVED') {
            throw new ApiError(409, `Purchase Order can only be created from an APPROVED quotation comparison (current status: ${linkedComparison.status}).`);
          }
          if (linkedComparison.recommended_vendor_id && linkedComparison.recommended_vendor_id !== payload.vendorId) {
            throw new ApiError(400, 'Purchase Order vendor must match the approved recommended vendor.');
          }
          const targetQuotationId = payload.selectedQuotationId || linkedComparison.recommended_quotation_id;
          if (linkedComparison.recommended_quotation_id && targetQuotationId !== linkedComparison.recommended_quotation_id) {
            throw new ApiError(400, 'Selected quotation must match the Finance-approved recommended quotation.');
          }
          if (targetQuotationId && typeof tx.vendorQuotation?.findUnique === 'function') {
            const approvedQuotation = await tx.vendorQuotation.findUnique({
              where: { id: targetQuotationId },
              include: { items: true },
            });
            if (!approvedQuotation || approvedQuotation.comparison_id !== linkedComparison.id) {
              throw new ApiError(400, 'Selected vendor quotation does not belong to the approved comparison.');
            }
            if (approvedQuotation.valid_until) {
              const validEnd = new Date(approvedQuotation.valid_until);
              validEnd.setHours(23, 59, 59, 999);
              if (!Number.isNaN(validEnd.getTime()) && validEnd.getTime() < Date.now()) {
                throw new ApiError(400, `Selected quotation ${approvedQuotation.quotation_number} has expired and cannot be converted into a Purchase Order.`);
              }
            }
            if (approvedQuotation.payment_terms && payload.paymentTerms && String(payload.paymentTerms).trim() !== String(approvedQuotation.payment_terms).trim()) {
              throw new ApiError(400, `Payment terms must match approved quotation terms (${approvedQuotation.payment_terms}).`);
            }
            const approvedItems = (approvedQuotation.items || []).filter((it) => !it.is_missing);
            for (const submittedItem of taxCalculation.items) {
              const matched = approvedItems.find(
                (aq) => String(aq.item_name || '').trim().toLowerCase() === String(submittedItem.itemName || '').trim().toLowerCase(),
              );
              if (!matched) {
                throw new ApiError(400, `Item "${submittedItem.itemName}" is not part of the approved vendor quotation.`);
              }
              const aqQty = Number(matched.quantity || 1);
              const approvedNetRate = aqQty > 0 ? roundMoney(Number(matched.taxable_amount || 0) / aqQty) : Number(matched.unit_price || 0);
              if (Math.abs(Number(submittedItem.unitPrice) - approvedNetRate) > 0.05 || Number(submittedItem.gstRate || 0) !== Number(matched.gst_rate || 0)) {
                throw new ApiError(400, `Pricing or GST rate for "${submittedItem.itemName}" cannot differ from the Finance-approved vendor quotation.`);
              }
            }
          }
        }

        let linkedRequest = null;
        let orderedQtyDelta = 0;
        const effectiveProductRequestId = payload.productRequestId || linkedComparison?.product_request_id || null;

        if (effectiveProductRequestId) {
          linkedRequest = await tx.productRequest.findUnique({
            where: { id: effectiveProductRequestId },
          });

          if (!linkedRequest || linkedRequest.deleted_at) {
            throw new ApiError(404, 'Linked Product Request not found.');
          }

          if (!['APPROVED', 'PARTIALLY_ORDERED'].includes(linkedRequest.status)) {
            throw new ApiError(
              409,
              `Purchase Order can only be created from an approved Product Request (current status: ${linkedRequest.status}).`,
            );
          }

          const totalRequestedInPO = taxCalculation.items.reduce(
            (sum, item) => sum + Number(item.quantity || 0),
            0,
          );
          const approvedTotalQty = Number(linkedRequest.quantity || 0);
          const alreadyOrderedQty = Number(linkedRequest.ordered_quantity || 0);
          const remainingQty = Number((approvedTotalQty - alreadyOrderedQty).toFixed(3));

          if (remainingQty <= 0) {
            throw new ApiError(
              409,
              'A Purchase Order has already been created for the full approved quantity of this Product Request.',
            );
          }

          if (totalRequestedInPO > remainingQty + 1e-6) {
            throw new ApiError(
              400,
              `PO quantity (${totalRequestedInPO}) exceeds the remaining approved Product Request quantity (${remainingQty}).`,
            );
          }

          orderedQtyDelta = totalRequestedInPO;
        }

        const po = await tx.purchaseOrder.create({
          data: {
            po_number: poNumber,
            vendor_id: payload.vendorId,
            created_by_id: user.id,
            amount: taxCalculation.summary.grandTotal,
            currency,
            description: payload.description || null,
            billing_address: payload.billingAddress || null,
            delivery_address: payload.deliveryAddress || null,
            delivery_terms: payload.deliveryTerms || null,
            order_date: payload.orderDate ? new Date(payload.orderDate) : new Date(),
            expected_delivery_date: payload.expectedDeliveryDate ? new Date(payload.expectedDeliveryDate) : null,
            payment_terms: payload.paymentTerms || null,
            payment_type: paymentType,
            line_items: taxCalculation.items,
            tax_summary: {
              ...taxCalculation.summary,
              ...(payload.quotationRebateTotal !== undefined && { quotationRebateTotal: roundMoney(payload.quotationRebateTotal) }),
              ...(payload.deliveryCharges !== undefined && { deliveryCharges: roundMoney(payload.deliveryCharges) }),
              ...(payload.warranty && { warranty: payload.warranty }),
              ...(payload.warrantyMonths !== undefined && { warrantyMonths: Number(payload.warrantyMonths) }),
              ...(payload.deliveryTimeline && { deliveryTimeline: payload.deliveryTimeline }),
              ...(payload.deliveryDays !== undefined && { deliveryDays: Number(payload.deliveryDays) }),
              ...(payload.quotationNumber && { quotationNumber: payload.quotationNumber }),
              ...(payload.quotationValidUntil && { quotationValidUntil: payload.quotationValidUntil }),
              ...(payload.comparisonNumber && { comparisonNumber: payload.comparisonNumber }),
            },
            status: PO_STATUS.CREATED,
            po_type: payload.poType || 'STANDARD',
            purchase_requisition_number:
              payload.purchaseRequisitionNumber || linkedRequest?.request_number || null,
            product_request_id: linkedRequest?.id || null,
            quotation_comparison_id: linkedComparison?.id || null,
            selected_quotation_id: payload.selectedQuotationId || linkedComparison?.recommended_quotation_id || null,
            department: payload.department || linkedRequest?.department || linkedComparison?.department || null,
            cost_center: payload.costCenter || null,
            requester: payload.requester || linkedRequest?.requester_name || null,
            buyer: payload.buyer || (user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email : null),
            quotation_date: payload.quotationDate ? new Date(payload.quotationDate) : null,
            installments: preparedInstallments.length > 0 ? {
              create: preparedInstallments,
            } : undefined,
          },
          include: {
            vendor: true,
            created_by: { select: { id: true, email: true, first_name: true, last_name: true, role: true } },
            installments: { orderBy: { installment_number: 'asc' } },
            product_request: {
              select: { id: true, request_number: true, status: true, quantity: true, ordered_quantity: true },
            },
            quotation_comparison: {
              select: { id: true, comparison_number: true, status: true },
            },
            selected_quotation: {
              select: { id: true, quotation_number: true, quotation_date: true, valid_until: true, grand_total: true },
            },
          },
        });

        if (linkedComparison) {
          await tx.quotationComparison.update({
            where: { id: linkedComparison.id },
            data: {
              status: 'PO_GENERATED',
              generated_po_id: po.id,
              po_generated_at: new Date(),
            },
          });
        }

        if (linkedRequest) {
          const nextOrderedQty = Number(
            (Number(linkedRequest.ordered_quantity || 0) + orderedQtyDelta).toFixed(3),
          );
          const nextPrStatus =
            nextOrderedQty >= Number(linkedRequest.quantity || 0) - 1e-6
              ? 'PO_CREATED'
              : 'PARTIALLY_ORDERED';

          await tx.productRequest.update({
            where: { id: linkedRequest.id },
            data: {
              ordered_quantity: nextOrderedQty,
              status: nextPrStatus,
            },
          });

          await tx.approvalLog.create({
            data: {
              entity_type: 'product_request',
              entity_id: linkedRequest.id,
              action: 'PO_CREATED',
              from_status: linkedRequest.status,
              to_status: nextPrStatus,
              performed_by_id: user.id,
              remarks: `Purchase Order ${po.po_number} created for quantity ${orderedQtyDelta}.`,
            },
          });

          await tx.auditLog.create({
            data: {
              entity_type: 'product_request',
              entity_id: linkedRequest.id,
              action: 'po_created',
              from_status: linkedRequest.status,
              to_status: nextPrStatus,
              performed_by_id: user.id,
              remarks: `Linked Purchase Order ${po.po_number} created from ${linkedRequest.request_number}.`,
              new_value: {
                purchaseOrderId: po.id,
                poNumber: po.po_number,
                referenceNumber: linkedRequest.request_number,
                requestNumber: linkedRequest.request_number,
                vendorId: po.vendor_id,
                vendorName: po.vendor?.name || vendor.name,
                ...buildActorMeta(user),
              },
            },
          });
        }

        await createAuditEntry(tx, {
          entityType: 'purchase_order',
          entityId: po.id,
          action: 'po_created',
          toStatus: po.status,
          user,
          remarks: `Purchase Order ${po.po_number} created for vendor ${po.vendor?.name || vendor.name} by ${actorDisplayName(user)}.`,
          newValue: {
            purchaseOrderId: po.id,
            poNumber: po.po_number,
            referenceNumber: po.po_number,
            vendorId: po.vendor_id,
            vendorCode: po.vendor?.vendor_code || vendor.vendor_code || null,
            vendorName: po.vendor?.name || vendor.name,
            department: po.department || null,
            currency: po.currency,
            amount: Number(po.amount),
            paymentType: po.payment_type || null,
            productRequestId: linkedRequest?.id || null,
            requestNumber: linkedRequest?.request_number || null,
            quotationComparisonId: linkedComparison?.id || null,
            comparisonNumber: linkedComparison?.comparison_number || null,
            status: po.status,
            items: Array.isArray(po.line_items) ? po.line_items : [],
          },
        });

        return po;
      });

      return created;
    } catch (error) {
      if (error.code === 'P2002') {
        throw new ApiError(409, 'A purchase order with this PO number already exists.');
      }
      throw error;
    }
  }

  async listPurchaseOrders(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 10);
    const where = {
      deleted_at: null,
      ...(query.status && { status: query.status }),
      ...(query.vendorId && { vendor_id: query.vendorId }),
      ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
    };

    const result = await purchaseOrderRepository.findAll({
      where,
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      purchaseOrders: result.purchaseOrders,
      total: result.total,
      totalValue: result.totalValue,
      availableCount: result.availableCount,
      page,
      limit,
      totalPages: Math.ceil(result.total / limit),
    };
  }

  async getPurchaseOrderById(id, user) {
    const purchaseOrder = await purchaseOrderRepository.findById(id);
    if (!purchaseOrder) {
      throw new ApiError(404, 'Purchase order not found.');
    }
    if (purchaseOrder.deleted_at) {
      throw new ApiError(404, 'Purchase order not found.');
    }

    return purchaseOrder;
  }

  async assertCanMutatePurchaseOrder(purchaseOrder, user) {
    if (![ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Case Managers can edit or delete purchase orders.');
    }
    if (user.role === ROLES.CASE_MANAGER && purchaseOrder.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only modify purchase orders you created.');
    }
    if (purchaseOrder.deleted_at) {
      throw new ApiError(400, 'Purchase Order has already been deleted.');
    }
  }

  async getPurchaseOrderReferenceBlocker(purchaseOrderId) {
    const [grn, invoice, match, payment] = await Promise.all([
      prisma.goodsReceiptNote.findFirst({ where: { purchase_order_id: purchaseOrderId }, select: { grn_number: true } }),
      prisma.invoice.findFirst({ where: { purchase_order_id: purchaseOrderId, deleted_at: null }, select: { invoice_number: true } }),
      prisma.threeWayMatch.findFirst({ where: { purchase_order_id: purchaseOrderId }, select: { id: true } }),
      prisma.payment.findFirst({ where: { purchase_order_id: purchaseOrderId }, select: { payment_number: true } }),
    ]);
    if (grn) return 'This Purchase Order cannot be deleted because it is already linked to a Goods Receipt Note.';
    if (invoice) return 'This Purchase Order cannot be deleted because it is already linked to an Invoice.';
    if (match) return 'This Purchase Order cannot be deleted because it is already linked to Three-Way Matching.';
    if (payment) return 'This Purchase Order cannot be deleted because it is already linked to a Payment.';
    return null;
  }

  async updatePurchaseOrder(id, payload, user, req = null) {
    const existing = await purchaseOrderRepository.findById(id);
    if (!existing) throw new ApiError(404, 'Purchase order not found.');
    await this.assertCanMutatePurchaseOrder(existing, user);

    const [linkedMatch, linkedPayment] = await Promise.all([
      prisma.threeWayMatch.findFirst({ where: { purchase_order_id: id }, select: { id: true } }),
      prisma.payment.findFirst({ where: { purchase_order_id: id }, select: { id: true } }),
    ]);
    if (linkedMatch) {
      throw new ApiError(409, 'This Purchase Order cannot be modified because it is already linked to Three-Way Matching.');
    }
    if (linkedPayment) {
      throw new ApiError(409, 'This Purchase Order cannot be modified because it is already linked to a Payment.');
    }

    const vendor = await this.getAllowedVendorForPurchaseOrder(payload.vendorId, user);
    const currency = (payload.currency || existing.currency || 'INR').toUpperCase();
    if (!ALLOWED_CURRENCIES.includes(currency)) {
      throw new ApiError(400, `Currency must be one of: ${ALLOWED_CURRENCIES.join(', ')}`);
    }

    const taxCalculation = calculatePurchaseOrderTax({
      vendor,
      items: payload.items,
      otherCharges: payload.otherCharges,
    });

    const paymentType = payload.paymentType !== undefined ? payload.paymentType : (existing.payment_type || 'ONE_TIME');
    const hasPaidInstallments = existing.installments?.some((inst) => Number(inst.paid_amount || 0) > 0);

    if (hasPaidInstallments) {
      if (payload.paymentType !== undefined && payload.paymentType !== existing.payment_type) {
        throw new ApiError(400, 'Cannot change Payment Type because payments have already been recorded against this Purchase Order.');
      }
      if (payload.installments && payload.installments.length > 0) {
        throw new ApiError(400, 'Cannot modify installment schedule because payments have already been recorded against one or more installments.');
      }
    }

    const preparedInstallments = validateAndPrepareInstallments(
      paymentType,
      payload.installments,
      taxCalculation.summary.grandTotal,
      payload.installmentDurationMonths,
      payload.orderDate || existing.order_date,
    );

    return purchaseOrderRepository.transaction(async (tx) => {
      if (!hasPaidInstallments && (payload.paymentType !== undefined || payload.installments !== undefined)) {
        await tx.installment.deleteMany({ where: { purchase_order_id: id } });
        if (preparedInstallments.length > 0) {
          await tx.installment.createMany({
            data: preparedInstallments.map((inst) => ({
              ...inst,
              purchase_order_id: id,
            })),
          });
        }
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          vendor_id: payload.vendorId,
          updated_by_id: user.id,
          amount: taxCalculation.summary.grandTotal,
          currency,
          description: payload.description || null,
          billing_address: payload.billingAddress || null,
          delivery_address: payload.deliveryAddress || null,
          order_date: payload.orderDate ? new Date(payload.orderDate) : existing.order_date,
          expected_delivery_date: payload.expectedDeliveryDate ? new Date(payload.expectedDeliveryDate) : null,
          payment_terms: payload.paymentTerms || null,
          payment_type: paymentType,
          line_items: taxCalculation.items,
          tax_summary: taxCalculation.summary,
          po_type: payload.poType || existing.po_type,
          purchase_requisition_number: payload.purchaseRequisitionNumber !== undefined ? payload.purchaseRequisitionNumber : existing.purchase_requisition_number,
          department: payload.department !== undefined ? payload.department : existing.department,
          cost_center: payload.costCenter !== undefined ? payload.costCenter : existing.cost_center,
          requester: payload.requester !== undefined ? payload.requester : existing.requester,
          buyer: payload.buyer !== undefined ? payload.buyer : existing.buyer,
          quotation_date: payload.quotationDate !== undefined ? (payload.quotationDate ? new Date(payload.quotationDate) : null) : existing.quotation_date,
        },
        include: {
          vendor: true,
          created_by: { select: { id: true, email: true, first_name: true, last_name: true, role: true } },
          installments: { orderBy: { installment_number: 'asc' } },
        },
      });

      const fields = ['vendor_id', 'amount', 'currency', 'description', 'billing_address', 'delivery_address', 'order_date', 'expected_delivery_date', 'payment_terms', 'payment_type', 'line_items', 'tax_summary', 'po_type', 'purchase_requisition_number', 'department', 'cost_center', 'requester', 'buyer', 'quotation_date'];
      const summary = summarizeChanges(existing, updated, fields);
      await tx.auditLog.create({
        data: {
          entity_type: 'purchase_order',
          entity_id: id,
          action: 'updated',
          from_status: existing.status,
          to_status: updated.status,
          performed_by_id: user.id,
          remarks: payload.reason || `Purchase Order updated. Changes: ${summary}`,
          old_value: sanitizeAuditPayload(existing),
          new_value: sanitizeAuditPayload({
            ...updated,
            purchaseOrderId: updated.id,
            poNumber: updated.po_number,
            referenceNumber: updated.po_number,
            vendorName: updated.vendor?.name || existing.vendor?.name || null,
            ...buildActorMeta(user),
          }),
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      notificationService.notifyDocumentEdited({
        entityType: 'purchase_order',
        entityId: id,
        documentNumber: updated.po_number,
        editedBy: actorName(user),
        summary,
      }).catch(() => {});

      return updated;
    });
  }

  async deletePurchaseOrder(id, user, deleteReason, req = null) {
    const existing = await purchaseOrderRepository.findById(id);
    if (!existing) throw new ApiError(404, 'Purchase order not found.');
    await this.assertCanMutatePurchaseOrder(existing, user);

    const blocker = await this.getPurchaseOrderReferenceBlocker(id);
    if (blocker) throw new ApiError(409, blocker);

    return purchaseOrderRepository.transaction(async (tx) => {
      const deleted = await tx.purchaseOrder.update({
        where: { id },
        data: {
          deleted_at: new Date(),
          deleted_by_id: user.id,
          delete_reason: deleteReason,
          updated_by_id: user.id,
        },
        include: { vendor: true, created_by: { select: { id: true, email: true, first_name: true, last_name: true, role: true } } },
      });

      await tx.auditLog.create({
        data: {
          entity_type: 'purchase_order',
          entity_id: id,
          action: 'deleted',
          from_status: existing.status,
          to_status: existing.status,
          performed_by_id: user.id,
          remarks: deleteReason,
          old_value: sanitizeAuditPayload(existing),
          new_value: sanitizeAuditPayload({
            ...deleted,
            purchaseOrderId: deleted.id,
            poNumber: deleted.po_number,
            referenceNumber: deleted.po_number,
            vendorName: deleted.vendor?.name || existing.vendor?.name || null,
            ...buildActorMeta(user),
          }),
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      notificationService.notifyPurchaseOrderDeleted(deleted, actorName(user), deleteReason).catch(() => {});
      return { message: 'Purchase Order deleted successfully.', purchaseOrder: deleted };
    });
  }

  async downloadPurchaseOrderPdf(id, user, req = null) {
    const po = await this.getPurchaseOrderById(id, user);
    if (!po) {
      throw new ApiError(404, 'Purchase Order not found.');
    }

    await prisma.auditLog.create({
      data: {
        entity_type: 'purchase_order',
        entity_id: po.id,
        action: 'downloaded',
        from_status: po.status,
        to_status: po.status,
        performed_by_id: user.id,
        remarks: `PDF downloaded by ${user.first_name || user.email} (${user.role}) for PO #${po.po_number || po.poNumber}`,
        new_value: {
          downloadedBy: user.id,
          userEmail: user.email,
          role: user.role,
          documentType: 'PURCHASE_ORDER',
          documentNumber: po.po_number || po.poNumber,
          timestamp: new Date(),
        },
        ip_address: req?.ip || null,
        user_agent: req?.headers?.['user-agent'] || null,
      },
    });

    return po;
  }
}

export default new PurchaseOrderService();

// notifyPurchaseOrderApprovalRequested
// notifyPurchaseOrderStatusChange
// approvalLog.create
// auditLog.create

