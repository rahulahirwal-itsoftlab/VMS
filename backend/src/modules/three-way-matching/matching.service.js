import ApiError from '../../utils/ApiError.js';
import matchingRepository from './matching.repository.js';
import notificationService from '../notifications/notification.service.js';
import { ROLES } from '../../zodSchema/index.js';
import { withDatabaseRetry } from '../../utils/dbRetry.js';
import {
  INVOICE_STATUS,
  THREE_WAY_MATCH_STATUS,
  ADMIN_REVIEW_STATUS,
  getNextApprovalStatus,
  getCurrentApprovalLevel,
  getRequiredInvoiceApprovalRole,
} from '../../utils/approval-helper.js';
import { getRequiredPaymentApprovalRole } from '../payments/payment.service.js';
import prisma from '../../config/prisma.js';
import { compareThreeWayDocuments } from './matching.utils.js';

const actorName = (user) =>
  `${user?.first_name || ''} ${user?.last_name || ''}`.trim() ||
  user?.email ||
  user?.role ||
  'System';

const currentYear = () => new Date().getFullYear();

const ALLOWED_SEQUENCES = new Set(['grn_number_seq', 'delivery_challan_number_seq', 'dc_number_seq']);

const ensureNumberSequence = async (sequenceName) => {
  if (!ALLOWED_SEQUENCES.has(sequenceName)) return;
  if (typeof prisma.$executeRawUnsafe === 'function') {
    await prisma.$executeRawUnsafe(
      `CREATE SEQUENCE IF NOT EXISTS "${sequenceName}" START WITH 1 INCREMENT BY 1`,
    );
  }
};

const nextNumber = async (tx, sequenceName, prefix) => {
  const rows = await tx.$queryRawUnsafe(`SELECT nextval('${sequenceName}')::int AS value`);
  const value = Number(rows?.[0]?.value || 1);
  return `${prefix}-${currentYear()}-${String(value).padStart(6, '0')}`;
};

const deriveMatchFlags = (comparison) => {
  const mismatchedFields = new Set(
    (comparison.unmatched_fields || []).map((field) => field.field),
  );
  const hasField = (name) => !mismatchedFields.has(name);
  return {
    vendor_match: hasField('vendor'),
    po_match: hasField('purchase_order'),
    item_match: hasField('item'),
    quantity_match: hasField('quantity'),
    price_match: hasField('unit_price'),
    tax_match:
      hasField('gst') &&
      hasField('cgst') &&
      hasField('sgst') &&
      hasField('igst') &&
      hasField('header_gst'),
    total_match:
      hasField('line_total') &&
      hasField('amount') &&
      hasField('subtotal') &&
      hasField('taxable_amount') &&
      hasField('grn_amount') &&
      hasField('delivery_challan_amount'),
  };
};

const assertEditableByCreator = (record, user, label) => {
  if (!record) throw new ApiError(404, `${label} not found.`);
  if (record.deleted_at) throw new ApiError(400, `${label} has already been deleted.`);
  if (user.role !== ROLES.SUPER_ADMIN && record.created_by_id !== user.id) {
    throw new ApiError(403, `You can only update ${label}s you created.`);
  }
};

const assertNotMatched = async (tx, where, label) => {
  const match = await tx.threeWayMatch.findFirst({
    where,
    select: { id: true, invoice: { select: { invoice_number: true } } },
  });
  if (match) {
    throw new ApiError(
      400,
      `${label} cannot be changed because it is already linked to matching report ${match.id}${
        match.invoice?.invoice_number ? ` for invoice ${match.invoice.invoice_number}` : ''
      }.`,
    );
  }
};

const assertCaseManagerCanAccessMatch = (match, user) => {
  if (!user || user.role !== ROLES.CASE_MANAGER) return;
  const ownsInvoice = match?.invoice?.created_by_id === user.id;
  const completedMatch = match?.completed_by_id === user.id;
  if (!ownsInvoice && !completedMatch) {
    throw new ApiError(403, 'You do not have permission to view this matching report.');
  }
};

const resolvePurchaseOrderLineItems = (po, payloadLineItems, documentLabel) => {
  const lineItems =
    Array.isArray(payloadLineItems) && payloadLineItems.length
      ? payloadLineItems
      : Array.isArray(po?.line_items) && po.line_items.length
        ? po.line_items
        : [];

  if (!lineItems.length) {
    throw new ApiError(
      400,
      `Purchase Order items missing. Complete Purchase Order item details before creating a ${documentLabel}.`,
    );
  }

  return lineItems;
};

const sumLineItems = (lineItems) =>
  lineItems.reduce(
    (totals, item) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unitPrice ?? item.rate ?? 0);
      const taxable = Number(item.taxableAmount ?? item.taxable_amount ?? quantity * unitPrice);
      const gst = Number(item.gstAmount ?? item.gst_amount ?? item.taxAmount ?? 0);
      const total = Number(item.lineTotal ?? item.line_total ?? taxable + gst);

      return {
        subtotal: totals.subtotal + taxable,
        gstAmount: totals.gstAmount + gst,
        totalAmount: totals.totalAmount + total,
      };
    },
    { subtotal: 0, gstAmount: 0, totalAmount: 0 },
  );

const asArray = (value) => {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const toNullableNumber = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
};

const normalizeReceiptItem = (item, quantityKey) => {
  const orderedQuantity = Number(item.quantity || item.orderedQuantity || 0);
  const movementQuantity = Number(
    item[quantityKey] ?? item.receivedQuantity ?? item.deliveredQuantity ?? orderedQuantity,
  );
  const unitPrice = Number(item.unitPrice ?? item.rate ?? 0);
  const gstAmount = Number(item.gstAmount ?? item.gst_amount ?? 0);
  const lineTotal = Number(
    item.lineTotal ?? item.line_total ?? movementQuantity * unitPrice + gstAmount,
  );

  return {
    item_name: item.itemName || item.item_name || item.name || 'Item',
    description: item.description || null,
    ordered_quantity: orderedQuantity,
    unit_price: unitPrice,
    gst_amount: gstAmount,
    line_total: lineTotal,
  };
};

const serializeReceiptItems = (lineItems, dbItems, movementKey, referenceItems = []) => {
  const sourceItems = asArray(lineItems);
  const poItems = asArray(referenceItems);
  const rows = asArray(dbItems);

  if (!rows.length) {
    return sourceItems.map((item) => {
      const movementQuantity = toNullableNumber(
        item[movementKey] ?? item.quantity ?? item.qty,
      );
      return {
        ...item,
        quantity: movementQuantity,
        [movementKey]: movementQuantity,
      };
    });
  }

  const usedIndexes = new Set();
  const itemKeys = (item = {}) =>
    [
      item.id,
      item.itemId,
      item.item_id,
      item.productId,
      item.product_id,
      item.poItemId,
      item.po_item_id,
      item.itemCode,
      item.item_code,
      item.sku,
      item.productCode,
      item.product_code,
      item.itemName,
      item.item_name,
      item.name,
      item.description,
    ]
      .map((value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase())
      .filter(Boolean);

  const findReferenceItem = (item) => {
    const keys = new Set(itemKeys(item));
    return poItems.find((poItem) => itemKeys(poItem).some((key) => keys.has(key))) || {};
  };

  return rows.map((dbItem) => {
    const dbKeys = new Set(itemKeys(dbItem));
    const matchedIndex = sourceItems.findIndex(
      (item, index) =>
        !usedIndexes.has(index) && itemKeys(item).some((key) => dbKeys.has(key)),
    );
    const sourceItem = matchedIndex >= 0 ? sourceItems[matchedIndex] : {};
    const referenceItem = findReferenceItem({ ...sourceItem, ...dbItem });
    if (matchedIndex >= 0) usedIndexes.add(matchedIndex);
    const movementQuantity = toNullableNumber(
      dbItem[movementKey === 'receivedQuantity' ? 'received_quantity' : 'delivered_quantity'],
    );
    const orderedQuantity = toNullableNumber(dbItem.ordered_quantity);
    const unitPrice = toNullableNumber(dbItem.unit_price);
    const gstAmount = toNullableNumber(dbItem.gst_amount);
    const lineTotal = toNullableNumber(dbItem.line_total);

    return {
      ...sourceItem,
      id: dbItem.id,
      poItemId:
        sourceItem.poItemId ||
        sourceItem.po_item_id ||
        referenceItem.poItemId ||
        referenceItem.id ||
        referenceItem.itemId ||
        null,
      itemCode:
        sourceItem.itemCode ||
        sourceItem.item_code ||
        sourceItem.sku ||
        dbItem.item_code ||
        referenceItem.itemCode ||
        referenceItem.item_code ||
        referenceItem.code ||
        referenceItem.sku ||
        null,
      item_code:
        sourceItem.item_code ||
        sourceItem.itemCode ||
        sourceItem.sku ||
        dbItem.item_code ||
        referenceItem.item_code ||
        referenceItem.itemCode ||
        referenceItem.code ||
        referenceItem.sku ||
        null,
      itemName:
        sourceItem.itemName ||
        sourceItem.item_name ||
        sourceItem.name ||
        dbItem.item_name ||
        'Item',
      item_name:
        dbItem.item_name ||
        sourceItem.item_name ||
        sourceItem.itemName ||
        sourceItem.name ||
        'Item',
      description: dbItem.description || sourceItem.description || null,
      unit:
        sourceItem.unit ||
        sourceItem.uom ||
        dbItem.unit ||
        referenceItem.unit ||
        referenceItem.uom ||
        null,
      uom:
        sourceItem.uom ||
        sourceItem.unit ||
        dbItem.unit ||
        referenceItem.uom ||
        referenceItem.unit ||
        null,
      quantity: movementQuantity,
      orderedQuantity,
      ordered_quantity: orderedQuantity,
      [movementKey]: movementQuantity,
      [movementKey === 'receivedQuantity' ? 'received_quantity' : 'delivered_quantity']:
        movementQuantity,
      acceptedQuantity:
        movementKey === 'receivedQuantity'
          ? toNullableNumber(dbItem.accepted_quantity)
          : sourceItem.acceptedQuantity,
      accepted_quantity:
        movementKey === 'receivedQuantity'
          ? toNullableNumber(dbItem.accepted_quantity)
          : sourceItem.accepted_quantity,
      rejectedQuantity:
        movementKey === 'receivedQuantity'
          ? toNullableNumber(dbItem.rejected_quantity)
          : sourceItem.rejectedQuantity,
      rejected_quantity:
        movementKey === 'receivedQuantity'
          ? toNullableNumber(dbItem.rejected_quantity)
          : sourceItem.rejected_quantity,
      unitPrice,
      unit_price: unitPrice,
      gstAmount,
      gst_amount: gstAmount,
      lineTotal,
      line_total: lineTotal,
      remarks: dbItem.remarks || sourceItem.remarks || null,
    };
  });
};

const serializeGRN = (grn) => {
  if (!grn) return grn;
  const items = serializeReceiptItems(
    grn.line_items,
    grn.items,
    'receivedQuantity',
    grn.purchase_order?.line_items,
  );
  return {
    ...grn,
    line_items: items,
    items,
  };
};

const serializeDeliveryChallan = (challan) => {
  if (!challan) return challan;
  const items = serializeReceiptItems(
    challan.line_items,
    challan.items,
    'deliveredQuantity',
    challan.purchase_order?.line_items,
  );
  return {
    ...challan,
    line_items: items,
    items,
  };
};

/**
 * Cancel any PENDING PaymentApproval records linked to an invoice when matching is
 * rejected or returned for correction so zero orphaned approvals remain actionable.
 */
const revokePendingPaymentApprovals = async (tx, invoiceId, user, action, reason) => {
  const existing = await tx.paymentApproval.findFirst({
    where: { invoice_id: invoiceId, status: 'PENDING' },
  });
  if (!existing) return 0;

  if (typeof tx.paymentApproval.updateMany === 'function') {
    await tx.paymentApproval.updateMany({
      where: { invoice_id: invoiceId, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        rejected_by_id: user.id,
        rejected_at: new Date(),
        rejection_reason: reason,
        comments: reason,
      },
    });
  } else {
    await tx.paymentApproval.update({
      where: { id: existing.id },
      data: {
        status: 'REJECTED',
        rejected_by_id: user.id,
        rejected_at: new Date(),
        rejection_reason: reason,
        comments: reason,
      },
    });
  }

  try {
    await tx.paymentApprovalHistory.create({
      data: {
        approval_id: existing.id,
        action: action === 'REJECT' ? 'CANCELLED_ON_MATCH_REJECT' : 'CANCELLED_ON_MATCH_RETURN',
        performed_by_id: user.id,
        from_status: 'PENDING',
        to_status: 'REJECTED',
        remarks: reason,
      },
    });
  } catch {
    // Non-fatal
  }

  return 1;
};

class MatchingService {
  async resolveGrnsForMatching(invoice, grnInput, excludeInvoiceId = null) {
    const requestedIds = Array.isArray(grnInput)
      ? grnInput.filter(Boolean)
      : grnInput
        ? [grnInput]
        : [];

    let rawGrns = [];
    if (requestedIds.length > 0) {
      for (const gid of requestedIds) {
        const found = await prisma.goodsReceiptNote.findUnique({
          where: { id: gid },
          include: { items: { orderBy: { created_at: 'asc' } }, purchase_order: true },
        });
        if (!found) throw new ApiError(404, `GRN (${gid}) not found.`);
        if (found.deleted_at) throw new ApiError(400, 'Cannot use a deleted GRN for matching.');
        if (found.purchase_order_id !== invoice.purchase_order_id) {
          throw new ApiError(400, 'GRN does not belong to the same Purchase Order as this Invoice.');
        }
        const gStatus = String(found.status || '').toLowerCase();
        if (['rejected', 'cancelled'].includes(gStatus)) {
          throw new ApiError(400, `Cannot use a ${found.status} GRN for matching.`);
        }
        rawGrns.push(found);
      }
    } else {
      rawGrns = await prisma.goodsReceiptNote.findMany({
        where: {
          purchase_order_id: invoice.purchase_order_id,
          deleted_at: null,
          status: { notIn: ['rejected', 'REJECTED', 'cancelled', 'CANCELLED'] },
        },
        orderBy: { created_at: 'desc' },
        include: { items: { orderBy: { created_at: 'asc' } }, purchase_order: true },
      });
      const verifiedGrns = rawGrns.filter((g) =>
        ['ACCEPTED', 'APPROVED', 'PARTIALLY_ACCEPTED', 'COMPLETED'].includes(
          String(g.status || '').trim().toUpperCase(),
        ),
      );
      if (verifiedGrns.length > 0) {
        rawGrns = verifiedGrns;
      }
    }

    // Prevent the same GRN from being consumed by two different active invoices
    const poMatches = await prisma.threeWayMatch.findMany({
      where: {
        purchase_order_id: invoice.purchase_order_id,
        invoice_id: { not: excludeInvoiceId || invoice.id },
      },
      include: {
        invoice: { select: { id: true, invoice_number: true, status: true, deleted_at: true } },
      },
    });

    const consumedGrnIds = new Set();
    for (const pm of poMatches || []) {
      const invStatus = String(pm.invoice?.status || '').toUpperCase();
      const reviewStatus = String(pm.admin_review_status || '').toUpperCase();
      if (
        pm.invoice?.deleted_at ||
        ['REJECTED', 'CANCELLED'].includes(invStatus) ||
        ['REJECTED', 'RETURNED'].includes(reviewStatus)
      ) {
        continue;
      }
      if (pm.grn_id) consumedGrnIds.add(pm.grn_id);
      for (const gid of pm.mismatch_details?.grnIds || []) {
        consumedGrnIds.add(gid);
      }
    }

    if (requestedIds.length > 0) {
      for (const g of rawGrns) {
        if (consumedGrnIds.has(g.id)) {
          throw new ApiError(
            400,
            `GRN ${g.grn_number || g.id} has already been consumed by matching for another active invoice.`,
          );
        }
      }
    } else {
      const unconsumed = rawGrns.filter((g) => !consumedGrnIds.has(g.id));
      rawGrns = unconsumed.length > 0 ? unconsumed : rawGrns;
      if (rawGrns.length > 0 && rawGrns.every((g) => consumedGrnIds.has(g.id))) {
        throw new ApiError(
          400,
          'All available GRNs for this Purchase Order have already been matched to active invoices.',
        );
      }
    }

    return rawGrns.map(serializeGRN);
  }

  async resolveDeliveryChallanForMatching(invoice, deliveryChallanId = null) {
    let deliveryChallan = null;
    if (deliveryChallanId) {
      deliveryChallan = await prisma.deliveryChallan.findUnique({
        where: { id: deliveryChallanId },
        include: { items: { orderBy: { created_at: 'asc' } }, purchase_order: true },
      });
      if (!deliveryChallan) throw new ApiError(404, 'Delivery Challan not found.');
      if (deliveryChallan.deleted_at) {
        throw new ApiError(400, 'Cannot use a deleted Delivery Challan for matching.');
      }
      if (deliveryChallan.purchase_order_id !== invoice.purchase_order_id) {
        throw new ApiError(
          400,
          'Delivery Challan does not belong to the same Purchase Order as this Invoice.',
        );
      }
      if (String(deliveryChallan.status || '').toLowerCase() === 'cancelled') {
        throw new ApiError(400, 'Cannot use a cancelled Delivery Challan for matching.');
      }
    } else {
      deliveryChallan = await prisma.deliveryChallan.findFirst({
        where: {
          purchase_order_id: invoice.purchase_order_id,
          deleted_at: null,
          status: { not: 'cancelled' },
        },
        orderBy: { created_at: 'desc' },
        include: { items: { orderBy: { created_at: 'asc' } }, purchase_order: true },
      });
    }
    return serializeDeliveryChallan(deliveryChallan);
  }

  async executeMatchingCalculation({
    invoice,
    grns,
    deliveryChallan,
    user,
    req = null,
    recalculatedFromMatchId = null,
  }) {
    const primaryGrn = grns[0] || null;
    const comparison = compareThreeWayDocuments({
      invoice,
      purchaseOrder: invoice.purchase_order,
      grn: primaryGrn,
      grns,
      deliveryChallan,
      options: {
        allowWithoutDeliveryChallan: !deliveryChallan,
      },
    });
    const matchFlags = deriveMatchFlags(comparison);
    const now = new Date();

    const txResult = await matchingRepository.transaction(async (tx) => {
      const previousMatch = await tx.threeWayMatch.findFirst({
        where: { invoice_id: invoice.id },
        orderBy: { created_at: 'desc' },
      });

      const match = await tx.threeWayMatch.create({
        data: {
          invoice_id: invoice.id,
          purchase_order_id: invoice.purchase_order_id,
          grn_id: primaryGrn?.id || null,
          delivery_challan_id: deliveryChallan?.id || null,
          status: comparison.status,
          match_percentage: comparison.match_percentage,
          matched_fields_count: comparison.matched_fields_count,
          total_fields_count: comparison.total_fields_count,
          matched_fields: comparison.matched_fields,
          unmatched_fields: comparison.unmatched_fields,
          warnings: comparison.warnings,
          vendor_match: matchFlags.vendor_match,
          po_match: matchFlags.po_match,
          item_match: matchFlags.item_match,
          quantity_match: matchFlags.quantity_match,
          price_match: matchFlags.price_match,
          tax_match: matchFlags.tax_match,
          total_match: matchFlags.total_match,
          mismatch_details: {
            grnIds: grns.map((g) => g.id),
            recalculatedFromMatchId,
            summary: comparison.summary,
            matching: comparison.matching,
            comparisonResults: comparison.comparison_results,
            unmatchedFields: comparison.unmatched_fields,
            warnings: comparison.warnings,
          },
          approval_recommendation: comparison.approval_recommendation,
          po_snapshot: comparison.snapshots.purchaseOrder,
          grn_snapshot: comparison.snapshots.goodsReceiptNote,
          delivery_challan_snapshot: comparison.snapshots.deliveryChallan,
          invoice_snapshot: {
            ...comparison.snapshots.invoice,
            summary: comparison.summary,
          },
          completed_by_id: user.id,
          completed_at: now,
          // All completed reports (MATCHED, PARTIAL_MATCH, MISMATCH) enter PENDING review
          admin_review_status: ADMIN_REVIEW_STATUS.PENDING,
        },
      });

      const invoiceAmount = Number(invoice.invoice_total || invoice.amount || 0);
      const requiredApprovalRole = getRequiredInvoiceApprovalRole(invoiceAmount);
      const nextInvoiceStatus =
        comparison.status === THREE_WAY_MATCH_STATUS.MATCHED
          ? INVOICE_STATUS.PENDING_ADMIN_REVIEW
          : INVOICE_STATUS.PENDING_THREE_WAY_MATCH;

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          three_way_match_status: comparison.status,
          three_way_match_percentage: comparison.match_percentage,
          matching_completed_by_id: user.id,
          matching_completed_at: now,
          matching_remarks:
            comparison.status === THREE_WAY_MATCH_STATUS.MATCHED
              ? `Matched ${comparison.matched_fields_count}/${comparison.total_fields_count} fields. Pending Finance/Admin verification.`
              : comparison.unmatched_fields.map((field) => field.reason).join(' '),
          status: nextInvoiceStatus,
          required_approval_role: requiredApprovalRole,
          current_approval_level: null,
          admin_review_status: ADMIN_REVIEW_STATUS.PENDING,
        },
        include: {
          vendor: true,
          purchase_order: true,
          created_by: {
            select: { id: true, first_name: true, last_name: true, email: true, role: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          entity_type: 'three_way_match',
          entity_id: invoice.id,
          action: recalculatedFromMatchId
            ? 'matching_recalculated'
            : comparison.status === THREE_WAY_MATCH_STATUS.MATCHED
              ? 'matching_completed'
              : 'mismatch_detected',
          from_status: invoice.status,
          to_status: nextInvoiceStatus,
          performed_by_id: user.id,
          remarks: `Three-Way Matching: ${comparison.status}. Match: ${comparison.match_percentage}%. ${
            comparison.unmatched_fields.map((f) => f.reason).join(' ') || 'No mismatches.'
          }`,
          old_value: previousMatch
            ? { status: previousMatch.status, unmatched_fields: previousMatch.unmatched_fields }
            : null,
          new_value: {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoice_number,
            referenceNumber: invoice.invoice_number,
            poNumber: updatedInvoice?.purchase_order?.po_number || invoice.purchase_order?.po_number || null,
            vendorName: updatedInvoice?.vendor?.name || invoice.vendor?.name || null,
            matchPercentage: comparison.match_percentage,
            status: comparison.status,
            summary: comparison.summary,
            unmatched_fields: comparison.unmatched_fields,
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      await notificationService.notifyMatchingCompleted(
        { ...updatedInvoice, created_by_id: updatedInvoice.created_by_id },
        comparison.status,
        comparison.match_percentage,
        tx,
      );

      return {
        match,
        comparison,
        updatedInvoice,
        message: `Three-Way Matching ${comparison.status}. Match percentage: ${comparison.match_percentage}%`,
      };
    });

    return {
      match: txResult.match,
      comparison: txResult.comparison,
      message: txResult.message,
      paymentApproval: null,
    };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // START MATCHING — Case Manager / Super Admin initiates
  // ────────────────────────────────────────────────────────────────────────────
  async startMatching(invoiceId, grnIdOrIds, user, req = null, deliveryChallanId = null) {
    if (user.role !== ROLES.CASE_MANAGER && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Only Case Managers can initiate Three-Way Matching.');
    }

    return withDatabaseRetry('startMatching', async () => {
      const invoice = await prisma.invoice.findUnique({
        where: { id: invoiceId },
        include: {
          vendor: true,
          purchase_order: { include: { vendor: true } },
        },
      });

      if (!invoice) throw new ApiError(404, 'Invoice not found.');
      if (invoice.deleted_at) throw new ApiError(400, 'Cannot run matching on a deleted invoice.');

      if (
        invoice.status !== INVOICE_STATUS.PENDING_THREE_WAY_MATCH &&
        invoice.status !== INVOICE_STATUS.SUBMITTED &&
        invoice.status !== INVOICE_STATUS.ON_HOLD
      ) {
        throw new ApiError(
          400,
          `Invoice must be in PENDING_THREE_WAY_MATCH status. Current: ${invoice.status}`,
        );
      }

      const po = invoice.purchase_order;
      if (!po) throw new ApiError(400, 'Linked Purchase Order not found.');
      if (po.deleted_at) {
        throw new ApiError(400, 'Cannot run matching against a deleted Purchase Order.');
      }
      if (['cancelled', 'rejected'].includes(String(po.status || '').toLowerCase())) {
        throw new ApiError(
          400,
          `Cannot run matching for a ${po.status} Purchase Order (${po.po_number || po.id}).`,
        );
      }

      const grns = await this.resolveGrnsForMatching(invoice, grnIdOrIds);
      const deliveryChallan = await this.resolveDeliveryChallanForMatching(
        invoice,
        deliveryChallanId,
      );

      return this.executeMatchingCalculation({
        invoice,
        grns,
        deliveryChallan,
        user,
        req,
      });
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // RECALCULATE MATCH — After corrections or return
  // ────────────────────────────────────────────────────────────────────────────
  async recalculateMatching(matchId, grnIdOrIds, user, req = null, deliveryChallanId = null) {
    if (user.role !== ROLES.CASE_MANAGER && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Only Case Managers can recalculate Three-Way Matching.');
    }

    const existingMatch = await matchingRepository.findById(matchId);
    if (!existingMatch) throw new ApiError(404, 'Matching report not found.');
    assertCaseManagerCanAccessMatch(existingMatch, user);

    if (existingMatch.admin_review_status === ADMIN_REVIEW_STATUS.APPROVED) {
      throw new ApiError(400, 'Cannot recalculate an already approved matching report.');
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: existingMatch.invoice_id },
      include: {
        vendor: true,
        purchase_order: { include: { vendor: true } },
      },
    });
    if (!invoice) throw new ApiError(404, 'Invoice not found.');
    if (invoice.deleted_at) throw new ApiError(400, 'Cannot recalculate matching for a deleted invoice.');

    if (
      ![
        INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
        INVOICE_STATUS.PENDING_ADMIN_REVIEW,
        INVOICE_STATUS.SUBMITTED,
        INVOICE_STATUS.ON_HOLD,
      ].includes(invoice.status)
    ) {
      throw new ApiError(
        400,
        `Invoice status "${invoice.status}" is locked and cannot be recalculated.`,
      );
    }

    const po = invoice.purchase_order;
    if (!po || po.deleted_at || ['cancelled', 'rejected'].includes(String(po.status || '').toLowerCase())) {
      throw new ApiError(400, 'Cannot recalculate matching for a cancelled or deleted Purchase Order.');
    }

    const effectiveGrnInput =
      grnIdOrIds ||
      existingMatch.mismatch_details?.grnIds ||
      existingMatch.grn_id ||
      null;
    const effectiveDcId = deliveryChallanId || existingMatch.delivery_challan_id || null;

    const grns = await this.resolveGrnsForMatching(invoice, effectiveGrnInput, invoice.id);
    const deliveryChallan = await this.resolveDeliveryChallanForMatching(invoice, effectiveDcId);

    return this.executeMatchingCalculation({
      invoice,
      grns,
      deliveryChallan,
      user,
      req,
      recalculatedFromMatchId: existingMatch.id,
    });
  }

  async getPendingInvoices(user) {
    const where = {
      deleted_at: null,
      status: { in: [INVOICE_STATUS.PENDING_THREE_WAY_MATCH, INVOICE_STATUS.SUBMITTED] },
      ...(user.role === ROLES.CASE_MANAGER ? { created_by_id: user.id } : {}),
    };

    return prisma.invoice.findMany({
      where,
      orderBy: { created_at: 'desc' },
      take: 200,
      include: {
        vendor: { select: { id: true, name: true, vendor_code: true } },
        purchase_order: { select: { id: true, po_number: true, status: true, amount: true } },
      },
    });
  }

  async getMatchingReport(matchId, user = null) {
    const match = await matchingRepository.findById(matchId);
    if (!match) throw new ApiError(404, 'Matching report not found.');
    if (user) assertCaseManagerCanAccessMatch(match, user);
    return match;
  }

  async getMatchingReportByInvoice(invoiceId, user = null) {
    const matches = await matchingRepository.findByInvoiceId(invoiceId);
    if (user?.role === ROLES.CASE_MANAGER) {
      const inv = await prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: { created_by_id: true },
      });
      const allowed = matches.filter(
        (m) => m.completed_by_id === user.id || inv?.created_by_id === user.id,
      );
      if (matches.length > 0 && allowed.length === 0) {
        throw new ApiError(403, 'You do not have permission to view matching reports for this invoice.');
      }
      return allowed;
    }
    return matches;
  }

  async listMatches(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 20);
    const status =
      query.status === THREE_WAY_MATCH_STATUS.MISMATCH
        ? { in: [THREE_WAY_MATCH_STATUS.MISMATCH, THREE_WAY_MATCH_STATUS.UNMATCHED] }
        : query.status;

    const andClauses = [];
    if (status) andClauses.push({ status });
    if (query.invoiceId) andClauses.push({ invoice_id: query.invoiceId });
    if (user.role === ROLES.CASE_MANAGER) {
      andClauses.push({
        OR: [{ completed_by_id: user.id }, { invoice: { created_by_id: user.id } }],
      });
    }
    if (query.search) {
      const q = String(query.search).trim();
      andClauses.push({
        OR: [
          { invoice: { invoice_number: { contains: q, mode: 'insensitive' } } },
          { purchase_order: { po_number: { contains: q, mode: 'insensitive' } } },
          { invoice: { vendor: { name: { contains: q, mode: 'insensitive' } } } },
        ],
      });
    }

    const where = andClauses.length ? { AND: andClauses } : {};
    const result = await matchingRepository.findAll({
      where,
      skip: (page - 1) * limit,
      take: limit,
    });
    return { ...result, page, limit, totalPages: Math.ceil(result.total / limit) };
  }

  // ────────────────────────────────────────────────────────────────────────────
  // APPROVE MATCHING — Moves verified MATCHED report into L1/L2/L3 approval chain
  // Never skips Team Lead / Manager / Finance Head or pre-creates PaymentApproval.
  // ────────────────────────────────────────────────────────────────────────────
  async adminApproveMatching(matchId, user, remarks, req = null) {
    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Finance Head can approve matching reports.');
    }

    const match = await matchingRepository.findById(matchId);
    if (!match) throw new ApiError(404, 'Matching report not found.');

    if (match.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
      throw new ApiError(400, 'This matching report has already been reviewed.');
    }
    if (match.status !== THREE_WAY_MATCH_STATUS.MATCHED) {
      throw new ApiError(
        400,
        'Finance approval is blocked until three-way matching is fully matched.',
      );
    }

    const po = match.purchase_order;
    if (po?.deleted_at || ['cancelled', 'rejected'].includes(String(po?.status || '').toLowerCase())) {
      throw new ApiError(400, 'Cannot approve matching for a cancelled or deleted Purchase Order.');
    }

    const now = new Date();
    const previousInvoiceStatus =
      match.invoice?.status || INVOICE_STATUS.PENDING_ADMIN_REVIEW;
    const invoiceTotal = Number(match.invoice?.invoice_total || match.invoice?.amount || 0);
    const paidAmount = Number(match.invoice?.paid_amount || 0);
    const remainingAmount =
      match.invoice?.remaining_amount !== null && match.invoice?.remaining_amount !== undefined
        ? Number(match.invoice.remaining_amount)
        : Math.max(0, invoiceTotal - paidAmount);
    const payableAmount = remainingAmount > 0 ? remainingAmount : invoiceTotal;
    const currency = match.invoice?.currency || 'INR';
    const requiredApprovalRole = getRequiredPaymentApprovalRole(payableAmount, currency);
    const nextInvoiceStatus = INVOICE_STATUS.PENDING_PAYMENT;
    const nextApprovalLevel = requiredApprovalRole;

    const { default: paymentApprovalService } = await import(
      '../payment-approvals/payment-approval.service.js'
    );

    return matchingRepository.transaction(async (tx) => {
      if (typeof tx.threeWayMatch?.findUnique === 'function') {
        const freshMatch = await tx.threeWayMatch.findUnique({
          where: { id: matchId },
          select: { admin_review_status: true },
        });
        if (freshMatch && freshMatch.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
          throw new ApiError(400, 'This matching report has already been reviewed.');
        }
      }

      await tx.threeWayMatch.update({
        where: { id: matchId },
        data: {
          admin_review_status: ADMIN_REVIEW_STATUS.APPROVED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks || '',
        },
      });

      const updatedInvoice = await tx.invoice.update({
        where: { id: match.invoice_id },
        data: {
          status: nextInvoiceStatus,
          required_approval_role: requiredApprovalRole,
          current_approval_level: nextApprovalLevel,
          admin_review_status: ADMIN_REVIEW_STATUS.APPROVED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks || '',
        },
        include: { vendor: true, purchase_order: true },
      });

      const approvalResult = await paymentApprovalService.createPaymentApprovalForInvoice(
        updatedInvoice,
        user,
        tx,
        matchId,
      );
      const createdApproval = approvalResult?.approval || null;
      const assignedApprover = approvalResult?.approver || null;

      await tx.auditLog.create({
        data: {
          entity_type: 'three_way_match',
          entity_id: match.invoice_id,
          action: 'finance_head_match_approved',
          from_status: previousInvoiceStatus,
          to_status: nextInvoiceStatus,
          performed_by_id: user.id,
          remarks: `Three-way matching verified; Payment Approval (${requiredApprovalRole}) created for ${currency} ${payableAmount.toLocaleString('en-IN')}. Remarks: ${remarks || 'None'}`,
          old_value: { match_status: match.status, invoice_status: previousInvoiceStatus },
          new_value: {
            invoiceId: match.invoice_id,
            invoiceNumber: updatedInvoice?.invoice_number || null,
            referenceNumber: updatedInvoice?.invoice_number || match.invoice_id,
            poNumber: updatedInvoice?.purchase_order?.po_number || null,
            vendorName: updatedInvoice?.vendor?.name || null,
            payableAmount,
            requiredApprovalRole,
            paymentApprovalId: createdApproval?.id || null,
            match_review_status: ADMIN_REVIEW_STATUS.APPROVED,
            invoice_status: nextInvoiceStatus,
            current_approval_level: nextApprovalLevel,
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      if (createdApproval && !approvalResult?.alreadyExisted) {
        await tx.auditLog.create({
          data: {
            entity_type: 'payment_approval',
            entity_id: createdApproval.id,
            action: 'payment_approval_assigned',
            from_status: previousInvoiceStatus,
            to_status: createdApproval.status || 'PENDING',
            performed_by_id: user.id,
            remarks: `Payment approval for Invoice ${updatedInvoice?.invoice_number || match.invoice_id} (${currency} ${payableAmount.toLocaleString('en-IN')}) assigned to ${requiredApprovalRole}.`,
            new_value: {
              approvalId: createdApproval.id,
              invoiceId: match.invoice_id,
              invoiceNumber: updatedInvoice?.invoice_number || null,
              referenceNumber: updatedInvoice?.invoice_number || createdApproval.id,
              poNumber: updatedInvoice?.purchase_order?.po_number || null,
              vendorName: updatedInvoice?.vendor?.name || null,
              amount: payableAmount,
              requiredRole: requiredApprovalRole,
              approverId: assignedApprover?.id || createdApproval.approver_id,
              status: createdApproval.status || 'PENDING',
            },
            ip_address: req?.ip || null,
            user_agent: req?.headers?.['user-agent'] || null,
          },
        });
      }

      if (createdApproval && assignedApprover && typeof notificationService.notifyPaymentApprovalAssigned === 'function') {
        await notificationService.notifyPaymentApprovalAssigned(
          {
            ...createdApproval,
            invoice: updatedInvoice,
            vendor: updatedInvoice?.vendor,
          },
          assignedApprover,
          tx,
        );
      } else if (nextApprovalLevel) {
        await notificationService.notifyInvoiceNextLevel(updatedInvoice, nextApprovalLevel, {
          requestedBy: actorName(user),
          matchingResult: match.status,
          paymentApprovalId: createdApproval?.id || null,
        }, tx);
      }

      return {
        message: `Matching verified. Payment Approval created and assigned to ${requiredApprovalRole} for ${currency} ${payableAmount.toLocaleString('en-IN')}.`,
        nextStatus: nextInvoiceStatus,
        currentApprovalLevel: nextApprovalLevel,
        requiredApprovalRole,
        paymentApproval: createdApproval,
        invoice: updatedInvoice,
      };
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // REJECT MATCHING — Allowed for ANY pending report (including MISMATCH / PARTIAL_MATCH)
  // ────────────────────────────────────────────────────────────────────────────
  async adminRejectMatching(matchId, user, remarks, req = null) {
    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Finance Head can reject matching reports.');
    }

    if (!remarks?.trim()) {
      throw new ApiError(400, 'Remarks are required when rejecting a match.');
    }

    const match = await matchingRepository.findById(matchId);
    if (!match) throw new ApiError(404, 'Matching report not found.');

    if (match.admin_review_status && match.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
      throw new ApiError(400, 'This matching report has already been reviewed.');
    }

    const now = new Date();
    const previousInvoiceStatus =
      match.invoice?.status || INVOICE_STATUS.PENDING_THREE_WAY_MATCH;

    return matchingRepository.transaction(async (tx) => {
      if (typeof tx.threeWayMatch?.findUnique === 'function') {
        const freshMatch = await tx.threeWayMatch.findUnique({
          where: { id: matchId },
          select: { admin_review_status: true },
        });
        if (freshMatch && freshMatch.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
          throw new ApiError(400, 'This matching report has already been reviewed.');
        }
      }

      await tx.threeWayMatch.update({
        where: { id: matchId },
        data: {
          admin_review_status: ADMIN_REVIEW_STATUS.REJECTED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks,
        },
      });

      await tx.invoice.update({
        where: { id: match.invoice_id },
        data: {
          status: INVOICE_STATUS.REJECTED,
          current_approval_level: null,
          admin_review_status: ADMIN_REVIEW_STATUS.REJECTED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks,
          rejected_by_id: user.id,
          rejected_at: now,
          rejection_reason: `Matching report rejected. ${remarks}`,
        },
      });

      const cancelledCount = await revokePendingPaymentApprovals(
        tx,
        match.invoice_id,
        user,
        'REJECT',
        `Cancelled due to matching rejection: ${remarks}`,
      );

      await tx.auditLog.create({
        data: {
          entity_type: 'three_way_match',
          entity_id: match.invoice_id,
          action: 'finance_head_match_rejected',
          from_status: previousInvoiceStatus,
          to_status: INVOICE_STATUS.REJECTED,
          performed_by_id: user.id,
          remarks: `Rejected matching report. Reason: ${remarks}${
            cancelledCount ? ` (revoked ${cancelledCount} pending approval)` : ''
          }`,
          old_value: { match_status: match.status, invoice_status: previousInvoiceStatus },
          new_value: {
            match_review_status: ADMIN_REVIEW_STATUS.REJECTED,
            invoice_status: INVOICE_STATUS.REJECTED,
            reason: remarks,
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      const invoice = await tx.invoice.findUnique({
        where: { id: match.invoice_id },
        include: { vendor: true },
      });
      notificationService
        .notifyInvoiceStatusChange(invoice, INVOICE_STATUS.REJECTED, user.role)
        .catch(() => {});

      return {
        message: 'Matching report rejected. Invoice returned with mismatch report.',
        mismatch_report: match.unmatched_fields,
      };
    });
  }

  // ────────────────────────────────────────────────────────────────────────────
  // RETURN MATCHING FOR CORRECTION — Allowed for ANY pending report
  // ────────────────────────────────────────────────────────────────────────────
  async returnMatchingForCorrection(matchId, user, remarks, req = null) {
    if (![ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Finance Head can return matching reports for correction.');
    }
    if (!remarks?.trim()) {
      throw new ApiError(400, 'Remarks are required when returning a match for correction.');
    }

    const match = await matchingRepository.findById(matchId);
    if (!match) throw new ApiError(404, 'Matching report not found.');
    if (match.admin_review_status && match.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
      throw new ApiError(400, 'This matching report has already been reviewed.');
    }

    const now = new Date();
    const previousInvoiceStatus =
      match.invoice?.status || INVOICE_STATUS.PENDING_THREE_WAY_MATCH;

    return matchingRepository.transaction(async (tx) => {
      if (typeof tx.threeWayMatch?.findUnique === 'function') {
        const freshMatch = await tx.threeWayMatch.findUnique({
          where: { id: matchId },
          select: { admin_review_status: true },
        });
        if (freshMatch && freshMatch.admin_review_status !== ADMIN_REVIEW_STATUS.PENDING) {
          throw new ApiError(400, 'This matching report has already been reviewed.');
        }
      }

      await tx.threeWayMatch.update({
        where: { id: matchId },
        data: {
          admin_review_status: ADMIN_REVIEW_STATUS.RETURNED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks,
        },
      });

      await tx.invoice.update({
        where: { id: match.invoice_id },
        data: {
          status: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
          current_approval_level: null,
          admin_review_status: ADMIN_REVIEW_STATUS.RETURNED,
          admin_reviewed_by_id: user.id,
          admin_reviewed_at: now,
          admin_remarks: remarks,
          matching_remarks: remarks,
          updated_by_id: user.id,
        },
      });

      await revokePendingPaymentApprovals(
        tx,
        match.invoice_id,
        user,
        'RETURN',
        `Cancelled because matching was returned for correction: ${remarks}`,
      );

      await tx.auditLog.create({
        data: {
          entity_type: 'three_way_match',
          entity_id: match.invoice_id,
          action: 'finance_head_match_returned',
          from_status: previousInvoiceStatus,
          to_status: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
          performed_by_id: user.id,
          remarks: `Returned three-way matching for correction. Reason: ${remarks}`,
          old_value: { match_status: match.status, invoice_status: previousInvoiceStatus },
          new_value: {
            match_review_status: ADMIN_REVIEW_STATUS.RETURNED,
            invoice_status: INVOICE_STATUS.PENDING_THREE_WAY_MATCH,
            reason: remarks,
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      });

      const invoice = await tx.invoice.findUnique({
        where: { id: match.invoice_id },
        include: { vendor: true },
      });
      notificationService
        .notifyInvoiceStatusChange(invoice, INVOICE_STATUS.PENDING_THREE_WAY_MATCH, user.role)
        .catch(() => {});

      return { message: 'Matching report returned for correction.' };
    });
  }

  async getGRNsByPurchaseOrder(purchaseOrderId) {
    const grns = await prisma.goodsReceiptNote.findMany({
      where: { purchase_order_id: purchaseOrderId, deleted_at: null },
      orderBy: { created_at: 'desc' },
      include: {
        items: { orderBy: { created_at: 'asc' } },
        purchase_order: { select: { id: true, po_number: true, line_items: true } },
        delivery_challan: { select: { id: true, delivery_challan_number: true } },
      },
    });
    return grns.map(serializeGRN);
  }

  async createGRN(payload, user) {
    if (![ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Case Managers can create GRNs.');
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id: payload.purchaseOrderId },
      include: { vendor: true },
    });
    if (!po) throw new ApiError(404, 'Purchase order not found.');
    const lineItems = resolvePurchaseOrderLineItems(po, payload.lineItems, 'GRN');
    const itemTotals = sumLineItems(lineItems);
    await ensureNumberSequence('grn_number_seq');

    return prisma.$transaction(async (tx) => {
      const grnNumber = await nextNumber(tx, 'grn_number_seq', 'GRN');
      const grn = await tx.goodsReceiptNote.create({
        data: {
          grn_number: grnNumber,
          vendor_id: po.vendor_id,
          purchase_order_id: payload.purchaseOrderId,
          delivery_challan_id: payload.deliveryChallanId || null,
          created_by_id: user.id,
          vendor_name: po.vendor?.name || '',
          vendor_code: po.vendor?.vendor_code || '',
          gst_number: po.vendor?.gst_number || '',
          delivery_date: payload.deliveryDate ? new Date(payload.deliveryDate) : null,
          receipt_date: payload.receiptDate
            ? new Date(payload.receiptDate)
            : payload.deliveryDate
              ? new Date(payload.deliveryDate)
              : null,
          delivery_challan_no: payload.deliveryChallanNo || null,
          receiver_name: payload.receiverName || null,
          received_by: payload.receivedBy || payload.receiverName || null,
          attachment_url: payload.attachmentUrl || null,
          attachment_name: payload.attachmentName || null,
          delivery_address: payload.deliveryAddress || po.delivery_address || '',
          billing_address: payload.billingAddress || po.billing_address || '',
          delivery_terms: payload.deliveryTerms || po.delivery_terms || '',
          payment_terms: payload.paymentTerms || po.payment_terms || '',
          currency: payload.currency || 'INR',
          subtotal: payload.subtotal ?? itemTotals.subtotal,
          gst_amount: payload.gstAmount ?? itemTotals.gstAmount,
          discount: payload.discount || 0,
          total_amount: payload.totalAmount ?? itemTotals.totalAmount,
          line_items: lineItems,
          items: {
            create: lineItems.map((item) => {
              const normalized = normalizeReceiptItem(item, 'receivedQuantity');
              const receivedQuantity = Number(item.receivedQuantity ?? item.quantity ?? 0);
              const acceptedQuantity = Number(item.acceptedQuantity ?? receivedQuantity);
              const rejectedQuantity = Number(
                item.rejectedQuantity ?? Math.max(0, receivedQuantity - acceptedQuantity),
              );
              return {
                ...normalized,
                purchase_order_id: payload.purchaseOrderId,
                received_quantity: receivedQuantity,
                accepted_quantity: acceptedQuantity,
                rejected_quantity: rejectedQuantity,
                remarks: item.remarks || null,
              };
            }),
          },
          remarks: payload.remarks || null,
          status: 'draft',
        },
        include: {
          items: { orderBy: { created_at: 'asc' } },
          vendor: true,
          purchase_order: true,
          delivery_challan: true,
        },
      });
      return serializeGRN(grn);
    });
  }

  async updateGRN(grnId, payload, user) {
    const grn = await prisma.goodsReceiptNote.findUnique({ where: { id: grnId } });
    assertEditableByCreator(grn, user, 'GRN');

    const updateData = {};
    if (payload.deliveryDate !== undefined) updateData.delivery_date = new Date(payload.deliveryDate);
    if (payload.deliveryChallanNo !== undefined) updateData.delivery_challan_no = payload.deliveryChallanNo;
    if (payload.deliveryChallanId !== undefined) updateData.delivery_challan_id = payload.deliveryChallanId || null;
    if (payload.receiverName !== undefined) updateData.receiver_name = payload.receiverName;
    if (payload.receivedBy !== undefined) updateData.received_by = payload.receivedBy;
    if (payload.receiptDate !== undefined) updateData.receipt_date = new Date(payload.receiptDate);
    if (payload.attachmentUrl !== undefined) updateData.attachment_url = payload.attachmentUrl;
    if (payload.attachmentName !== undefined) updateData.attachment_name = payload.attachmentName;
    if (payload.deliveryAddress !== undefined) updateData.delivery_address = payload.deliveryAddress;
    if (payload.billingAddress !== undefined) updateData.billing_address = payload.billingAddress;
    if (payload.deliveryTerms !== undefined) updateData.delivery_terms = payload.deliveryTerms;
    if (payload.paymentTerms !== undefined) updateData.payment_terms = payload.paymentTerms;
    if (payload.subtotal !== undefined) updateData.subtotal = payload.subtotal;
    if (payload.gstAmount !== undefined) updateData.gst_amount = payload.gstAmount;
    if (payload.discount !== undefined) updateData.discount = payload.discount;
    if (payload.totalAmount !== undefined) updateData.total_amount = payload.totalAmount;
    if (payload.lineItems !== undefined) updateData.line_items = payload.lineItems;
    if (payload.remarks !== undefined) updateData.remarks = payload.remarks;
    if (payload.status !== undefined) updateData.status = payload.status;

    return prisma.$transaction(async (tx) => {
      await assertNotMatched(tx, { grn_id: grnId }, 'GRN');
      if (payload.lineItems !== undefined) {
        await tx.goodsReceiptItem.deleteMany({ where: { goods_receipt_note_id: grnId } });
        updateData.items = {
          create: payload.lineItems.map((item) => {
            const normalized = normalizeReceiptItem(item, 'receivedQuantity');
            const receivedQuantity = Number(item.receivedQuantity ?? item.quantity ?? 0);
            const acceptedQuantity = Number(item.acceptedQuantity ?? receivedQuantity);
            const rejectedQuantity = Number(
              item.rejectedQuantity ?? Math.max(0, receivedQuantity - acceptedQuantity),
            );
            return {
              ...normalized,
              purchase_order_id: grn.purchase_order_id,
              received_quantity: receivedQuantity,
              accepted_quantity: acceptedQuantity,
              rejected_quantity: rejectedQuantity,
              remarks: item.remarks || null,
            };
          }),
        };
      }
      const updated = await tx.goodsReceiptNote.update({
        where: { id: grnId },
        data: updateData,
        include: {
          items: { orderBy: { created_at: 'asc' } },
          vendor: true,
          purchase_order: true,
          delivery_challan: true,
        },
      });
      return serializeGRN(updated);
    });
  }

  async deleteGRN(grnId, user, reason = null) {
    const grn = await prisma.goodsReceiptNote.findUnique({ where: { id: grnId } });
    assertEditableByCreator(grn, user, 'GRN');
    return prisma.$transaction(async (tx) => {
      await assertNotMatched(tx, { grn_id: grnId }, 'GRN');
      return tx.goodsReceiptNote.update({
        where: { id: grnId },
        data: {
          status: 'rejected',
          deleted_at: new Date(),
          deleted_by_id: user.id,
          delete_reason: reason || 'Deleted before matching.',
        },
      });
    });
  }

  async getGRNById(grnId) {
    const grn = await prisma.goodsReceiptNote.findUnique({
      where: { id: grnId },
      include: {
        vendor: { select: { id: true, name: true, vendor_code: true } },
        purchase_order: { select: { id: true, po_number: true, line_items: true } },
        items: { orderBy: { created_at: 'asc' } },
        created_by: { select: { id: true, first_name: true, last_name: true } },
      },
    });
    if (!grn || grn.deleted_at) throw new ApiError(404, 'GRN not found.');
    return serializeGRN(grn);
  }

  async getDeliveryChallansByPurchaseOrder(purchaseOrderId) {
    const challans = await prisma.deliveryChallan.findMany({
      where: { purchase_order_id: purchaseOrderId, deleted_at: null },
      orderBy: { created_at: 'desc' },
      include: {
        items: { orderBy: { created_at: 'asc' } },
        purchase_order: { select: { id: true, po_number: true, line_items: true } },
      },
    });
    return challans.map(serializeDeliveryChallan);
  }

  async createDeliveryChallan(payload, user) {
    if (![ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw new ApiError(403, 'Only Case Managers can create Delivery Challans.');
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id: payload.purchaseOrderId },
      include: { vendor: true },
    });
    if (!po) throw new ApiError(404, 'Purchase order not found.');
    if (po.deleted_at) throw new ApiError(400, 'Cannot create a Delivery Challan for a deleted Purchase Order.');
    if (po.status === 'cancelled') {
      throw new ApiError(400, 'Cannot create a Delivery Challan for a cancelled Purchase Order.');
    }
    const lineItems = resolvePurchaseOrderLineItems(po, payload.lineItems, 'Delivery Challan');
    const itemTotals = sumLineItems(lineItems);
    await ensureNumberSequence('delivery_challan_number_seq');

    return prisma.$transaction(async (tx) => {
      const challanNumber = await nextNumber(tx, 'delivery_challan_number_seq', 'DC');
      const challan = await tx.deliveryChallan.create({
        data: {
          delivery_challan_number: challanNumber,
          vendor_id: po.vendor_id,
          purchase_order_id: payload.purchaseOrderId,
          created_by_id: user.id,
          vendor_name: po.vendor?.name || '',
          vendor_code: po.vendor?.vendor_code || '',
          gst_number: po.vendor?.gst_number || '',
          delivery_date: payload.deliveryDate ? new Date(payload.deliveryDate) : null,
          delivery_address: payload.deliveryAddress || po.delivery_address || null,
          transporter: payload.transporter || null,
          vehicle_number: payload.vehicleNumber || null,
          driver_name: payload.driverName || null,
          driver_contact: payload.driverContact || null,
          delivery_status: payload.deliveryStatus || 'CREATED',
          document_url: payload.documentUrl || null,
          document_name: payload.documentName || null,
          vehicle_details: payload.vehicleDetails || null,
          currency: payload.currency || po.currency || 'INR',
          subtotal: payload.subtotal ?? itemTotals.subtotal,
          gst_amount: payload.gstAmount ?? itemTotals.gstAmount,
          total_amount: payload.totalAmount ?? itemTotals.totalAmount,
          line_items: lineItems,
          items: {
            create: lineItems.map((item) => ({
              ...normalizeReceiptItem(item, 'deliveredQuantity'),
              purchase_order_id: payload.purchaseOrderId,
              delivered_quantity: Number(item.deliveredQuantity ?? item.quantity ?? 0),
              remarks: item.remarks || null,
            })),
          },
          remarks: payload.remarks || null,
          status: 'created',
        },
        include: {
          items: { orderBy: { created_at: 'asc' } },
          vendor: true,
          purchase_order: true,
        },
      });
      return serializeDeliveryChallan(challan);
    });
  }

  async updateDeliveryChallan(challanId, payload, user) {
    const challan = await prisma.deliveryChallan.findUnique({ where: { id: challanId } });
    assertEditableByCreator(challan, user, 'Delivery Challan');

    const updateData = {};
    if (payload.deliveryDate !== undefined) updateData.delivery_date = new Date(payload.deliveryDate);
    if (payload.deliveryAddress !== undefined) updateData.delivery_address = payload.deliveryAddress;
    if (payload.transporter !== undefined) updateData.transporter = payload.transporter;
    if (payload.vehicleNumber !== undefined) updateData.vehicle_number = payload.vehicleNumber;
    if (payload.driverName !== undefined) updateData.driver_name = payload.driverName;
    if (payload.driverContact !== undefined) updateData.driver_contact = payload.driverContact;
    if (payload.deliveryStatus !== undefined) updateData.delivery_status = payload.deliveryStatus;
    if (payload.documentUrl !== undefined) updateData.document_url = payload.documentUrl;
    if (payload.documentName !== undefined) updateData.document_name = payload.documentName;
    if (payload.vehicleDetails !== undefined) updateData.vehicle_details = payload.vehicleDetails;
    if (payload.subtotal !== undefined) updateData.subtotal = payload.subtotal;
    if (payload.gstAmount !== undefined) updateData.gst_amount = payload.gstAmount;
    if (payload.totalAmount !== undefined) updateData.total_amount = payload.totalAmount;
    if (payload.lineItems !== undefined) updateData.line_items = payload.lineItems;
    if (payload.remarks !== undefined) updateData.remarks = payload.remarks;
    if (payload.status !== undefined) updateData.status = payload.status;

    return prisma.$transaction(async (tx) => {
      await assertNotMatched(tx, { delivery_challan_id: challanId }, 'Delivery Challan');
      if (payload.lineItems !== undefined) {
        await tx.deliveryChallanItem.deleteMany({ where: { delivery_challan_id: challanId } });
        updateData.items = {
          create: payload.lineItems.map((item) => ({
            ...normalizeReceiptItem(item, 'deliveredQuantity'),
            purchase_order_id: challan.purchase_order_id,
            delivered_quantity: Number(item.deliveredQuantity ?? item.quantity ?? 0),
            remarks: item.remarks || null,
          })),
        };
      }
      const updated = await tx.deliveryChallan.update({
        where: { id: challanId },
        data: updateData,
        include: {
          items: { orderBy: { created_at: 'asc' } },
          vendor: true,
          purchase_order: true,
        },
      });
      return serializeDeliveryChallan(updated);
    });
  }

  async deleteDeliveryChallan(challanId, user, reason = null) {
    const challan = await prisma.deliveryChallan.findUnique({ where: { id: challanId } });
    assertEditableByCreator(challan, user, 'Delivery Challan');
    return prisma.$transaction(async (tx) => {
      await assertNotMatched(tx, { delivery_challan_id: challanId }, 'Delivery Challan');
      return tx.deliveryChallan.update({
        where: { id: challanId },
        data: {
          status: 'cancelled',
          deleted_at: new Date(),
          deleted_by_id: user.id,
          delete_reason: reason || 'Deleted before matching.',
        },
      });
    });
  }

  async getDeliveryChallanById(challanId) {
    const challan = await prisma.deliveryChallan.findUnique({
      where: { id: challanId },
      include: {
        vendor: { select: { id: true, name: true, vendor_code: true } },
        purchase_order: { select: { id: true, po_number: true, line_items: true } },
        items: { orderBy: { created_at: 'asc' } },
        created_by: { select: { id: true, first_name: true, last_name: true } },
      },
    });
    if (!challan || challan.deleted_at) throw new ApiError(404, 'Delivery Challan not found.');
    return serializeDeliveryChallan(challan);
  }
}

export default new MatchingService();
