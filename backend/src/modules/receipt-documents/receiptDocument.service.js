import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ROLES } from '../../zodSchema/index.js';
import { getRequiredPaymentApprovalRole } from '../payments/payment.service.js';
import paymentApprovalService, {
  findEligibleApprover,
} from '../payment-approvals/payment-approval.service.js';
import notificationService from '../notifications/notification.service.js';
import receiptDocumentRepository, {
  ensureReceiptDocumentSchema,
  RECEIPT_DETAIL_INCLUDE,
} from './receiptDocument.repository.js';
import {
  ACCEPTED_RECEIPT_STATUSES,
  DISALLOWED_PO_STATUSES,
  EDITABLE_RECEIPT_STATUSES,
  GOODS_CONDITION,
  INVENTORY_POSTING_STATUS,
  OPEN_IN_PROGRESS_RECEIPT_STATUSES,
  RECEIPT_STATUS,
  VERIFIABLE_RECEIPT_STATUSES,
  normalizeReceiptStatus,
} from './receiptDocument.constants.js';
import { removeReceiptFile } from './receiptDocument.upload.js';
import { createAuditEntry, actorDisplayName } from '../../utils/audit-helper.js';
import {
  computeReceiptItemQuantities,
  computeReceiptTotals,
} from '../../utils/receipt-audit-quantities.js';

const toNum = (v, fallback = 0) => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const roundQty = (n) => Math.round(toNum(n) * 1000) / 1000;
const roundMoney = (n) => Math.round(toNum(n) * 100) / 100;

const normalizeItemKey = (item = {}) => {
  const code = String(item.item_code || item.itemCode || item.code || item.sku || '')
    .trim()
    .toLowerCase();
  if (code) return `code:${code}`;
  const name = String(item.item_name || item.itemName || item.name || item.product_name || item.description || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `name:${name}`;
};

const extractPoLineItems = (po) => {
  let raw = po?.line_items;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    return [
      {
        key: 'name:purchase order item',
        item_code: null,
        item_name: po?.description || `PO ${po?.po_number || ''} Item`.trim(),
        description: po?.description || null,
        unit: 'PCS',
        ordered_quantity: 1,
        unit_price: toNum(po?.amount, 0),
        gst_rate: 0,
      },
    ];
  }

  return raw.map((line, index) => {
    const itemName = String(
      line.item_name || line.itemName || line.name || line.product_name || line.description || `Item ${index + 1}`,
    ).trim();
    const itemCode = line.item_code || line.itemCode || line.code || line.sku || null;
    const qty = toNum(line.quantity ?? line.ordered_quantity ?? line.qty, 0);
    const unitPrice = toNum(line.unit_price ?? line.unitPrice ?? line.price ?? line.rate, 0);
    return {
      key: normalizeItemKey({ item_code: itemCode, item_name: itemName }),
      item_code: itemCode ? String(itemCode).trim() : null,
      item_name: itemName,
      description: line.description || null,
      unit: String(line.unit || line.uom || 'PCS').trim() || 'PCS',
      ordered_quantity: qty,
      unit_price: unitPrice,
      gst_rate: toNum(line.gst_rate ?? line.gstRate ?? line.tax_rate, 0),
    };
  });
};

const computePoBreakdown = (po, existingReceipts = []) => {
  const poItems = extractPoLineItems(po);
  const acceptedMap = new Map();
  const inProgressMap = new Map();

  for (const r of existingReceipts) {
    const st = normalizeReceiptStatus(r.status);
    const isAccepted =
      st === RECEIPT_STATUS.ACCEPTED || st === RECEIPT_STATUS.PARTIALLY_ACCEPTED;
    const isInProgress = OPEN_IN_PROGRESS_RECEIPT_STATUSES.map((s) =>
      String(s).toUpperCase(),
    ).includes(st);

    for (const item of r.items || []) {
      const k = normalizeItemKey(item);
      if (isAccepted) {
        acceptedMap.set(k, roundQty((acceptedMap.get(k) || 0) + toNum(item.accepted_quantity)));
      } else if (isInProgress) {
        inProgressMap.set(k, roundQty((inProgressMap.get(k) || 0) + toNum(item.received_quantity)));
      }
    }
  }

  return poItems.map((poItem) => {
    const previouslyAccepted = acceptedMap.get(poItem.key) || 0;
    const inProgressReceived = inProgressMap.get(poItem.key) || 0;
    const remainingQty = Math.max(0, roundQty(poItem.ordered_quantity - previouslyAccepted));
    const availableToReceive = Math.max(
      0,
      roundQty(poItem.ordered_quantity - previouslyAccepted - inProgressReceived),
    );
    return {
      ...poItem,
      previously_accepted_quantity: previouslyAccepted,
      in_progress_received_quantity: inProgressReceived,
      remaining_quantity: remainingQty,
      available_to_receive_quantity: availableToReceive,
    };
  });
};

const calculateStockStatus = (totalQty, availableQty, reorderLevel = 0, damagedQty = 0) => {
  const total = toNum(totalQty);
  const available = toNum(availableQty);
  const reorder = toNum(reorderLevel);
  const damaged = toNum(damagedQty);
  if (total <= 0) return 'OUT_OF_STOCK';
  if (damaged > 0 && available <= 0) return 'DAMAGED';
  if (available <= reorder) return 'LOW_STOCK';
  return 'IN_STOCK';
};

const generateSeq = (prefix) => {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  const tail = String(Date.now()).slice(-3);
  return `${prefix}-${d}-${rand}${tail}`;
};

const userDisplayName = (u) => {
  if (!u) return null;
  const full = `${u.first_name || ''} ${u.last_name || ''}`.trim();
  return full || u.email || u.employee_id || null;
};

class ReceiptDocumentService {
  resolveRequiredApprovalRole(receipt) {
    if (!receipt) return ROLES.TEAM_LEAD;
    const explicit = String(receipt.required_approval_role || '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
    if ([ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(explicit)) {
      return explicit;
    }
    const routingAmount = Math.max(
      toNum(receipt.total_amount),
      toNum(receipt.purchase_order?.amount),
    );
    const currency = receipt.currency || receipt.purchase_order?.currency || 'INR';
    return getRequiredPaymentApprovalRole(routingAmount, currency);
  }

  serializeReceipt(receipt) {
    if (!receipt) return null;
    const items = Array.isArray(receipt.items) ? receipt.items : [];
    const normalizedStatus = normalizeReceiptStatus(receipt.status);
    const requiredApprovalRole = this.resolveRequiredApprovalRole(receipt);
    const totalOrdered = roundQty(items.reduce((acc, i) => acc + toNum(i.ordered_quantity), 0));
    const totalReceived = roundQty(items.reduce((acc, i) => acc + toNum(i.received_quantity), 0));
    const totalAccepted = roundQty(items.reduce((acc, i) => acc + toNum(i.accepted_quantity), 0));
    const jsonItems = Array.isArray(receipt.line_items) ? receipt.line_items : [];
    const enrichedItems = items.map((item, idx) => {
      const jsonMatch =
        jsonItems.find(
          (j) =>
            (item.item_code && j.item_code === item.item_code) ||
            (item.item_name && j.item_name === item.item_name),
        ) || jsonItems[idx];
      const damaged = roundQty(jsonMatch?.damaged_quantity ?? (['DAMAGED', 'DEFECTIVE'].includes(String(item.item_condition || '').toUpperCase()) ? item.rejected_quantity : 0));
      return { ...item, damaged_quantity: damaged };
    });
    const totalRejected = roundQty(enrichedItems.reduce((acc, i) => acc + toNum(i.rejected_quantity), 0));
    const totalDamaged = roundQty(enrichedItems.reduce((acc, i) => acc + toNum(i.damaged_quantity), 0));
    const totalPending = roundQty(enrichedItems.reduce((acc, i) => acc + toNum(i.pending_quantity), 0));

    return {
      ...receipt,
      items: enrichedItems,
      receipt_number: receipt.grn_number,
      status: normalizedStatus,
      required_approval_role: requiredApprovalRole,
      department: receipt.department || receipt.purchase_order?.department || null,
      requested_by: receipt.requested_by || receipt.purchase_order?.requester || receipt.purchase_order?.buyer || null,
      created_by_name: userDisplayName(receipt.created_by) || receipt.receiver_name || receipt.received_by || 'System',
      approved_by_name: userDisplayName(receipt.approved_by),
      approved_by_role: receipt.approved_by?.role || null,
      assigned_approver_name: userDisplayName(receipt.assigned_approver),
      totals: {
        totalItems: enrichedItems.length,
        totalOrderedQuantity: totalOrdered,
        totalReceivedQuantity: totalReceived,
        totalAcceptedQuantity: totalAccepted,
        totalRejectedQuantity: totalRejected,
        totalDamagedQuantity: totalDamaged,
        totalPendingQuantity: totalPending,
      },
    };
  }

  buildReceiptAuditMeta(
    receipt = {},
    items = [],
    { po = null, warehouse = null, user = null, approver = null, isPosted = false, stockChanges = [], extra = {} } = {},
  ) {
    const resolvedPo = po || receipt.purchase_order || null;
    const resolvedWh = warehouse || receipt.warehouse || null;
    const jsonLineItems = Array.isArray(receipt.line_items) ? receipt.line_items : [];
    const sourceItems = Array.isArray(items) && items.length ? items : jsonLineItems;
    const effectiveIsPosted =
      Boolean(isPosted) ||
      String(receipt.inventory_posting_status || '').toUpperCase() === 'POSTED' ||
      Boolean(extra.inventory_posting_status === 'POSTED');

    const stockByKey = new Map();
    for (const sc of stockChanges || []) {
      const k = normalizeItemKey({ item_code: sc.sku || sc.itemCode, item_name: sc.itemName });
      stockByKey.set(k, sc);
    }

    const normalizedItems = sourceItems.map((it, idx) => {
      const jsonMatch =
        jsonLineItems.find(
          (j) =>
            (it.item_code && j.item_code === it.item_code) ||
            (it.item_name && j.item_name === it.item_name),
        ) || jsonLineItems[idx];
      const scMatch = stockByKey.get(normalizeItemKey(it)) || null;
      return computeReceiptItemQuantities(it, {
        jsonMatch,
        isPosted: effectiveIsPosted,
        stockChange: scMatch,
      });
    });

    const totals = computeReceiptTotals(normalizedItems);
    const primaryItem = normalizedItems[0] || null;
    const itemSummary =
      normalizedItems.length === 0
        ? null
        : normalizedItems.length === 1
          ? primaryItem.sku
            ? `${primaryItem.itemName} (${primaryItem.sku})`
            : primaryItem.itemName
          : `${primaryItem.itemName} (+${normalizedItems.length - 1} more)`;

    const attachments = Array.isArray(receipt.attachments)
      ? receipt.attachments.map((att) => ({
          id: att.id,
          category: att.category,
          fileName: att.original_file_name || att.file_name,
          mimeType: att.mime_type,
          url: receipt.id && att.id ? `/api/v1/receipt-documents/${receipt.id}/attachments/${att.id}` : null,
        }))
      : receipt.attachment_url
        ? [{ fileName: receipt.attachment_name || 'Attachment', url: receipt.attachment_url }]
        : [];

    const stockMovementNumbers = (stockChanges || [])
      .map((s) => s.movementNumber)
      .filter(Boolean);

    return {
      referenceNumber: receipt.grn_number || null,
      grnNumber: receipt.grn_number || null,
      grnId: receipt.id || null,
      receiptDate: receipt.receipt_date || receipt.created_at || null,
      poNumber: resolvedPo?.po_number || receipt.po_number || null,
      purchaseOrderId: receipt.purchase_order_id || resolvedPo?.id || null,
      poDate: resolvedPo?.order_date || null,
      poStatus: resolvedPo?.status || null,
      vendorId: receipt.vendor_id || resolvedPo?.vendor_id || null,
      vendorName: receipt.vendor_name || receipt.vendor?.name || resolvedPo?.vendor?.name || null,
      warehouseId: receipt.warehouse_id || resolvedWh?.id || null,
      warehouseName: resolvedWh?.name || receipt.warehouse_name || null,
      warehouseCode: resolvedWh?.code || null,
      deliveryChallanNo: receipt.delivery_challan_no || null,
      vendorInvoiceNo: receipt.vendor_invoice_no || null,
      receivedBy: receipt.received_by || receipt.receiver_name || null,
      goodsCondition: receipt.goods_condition || GOODS_CONDITION.GOOD_CONDITION,
      inspectionRemarks: extra.inspectionRemarks ?? receipt.approval_remarks ?? receipt.remarks ?? null,
      actorName: user ? actorDisplayName(user) : receipt.created_by_name || receipt.received_by || null,
      actorRole: user?.role || null,
      submittedByName: userDisplayName(receipt.submitted_by) || null,
      submittedAt: receipt.submitted_at || null,
      approverName: approver ? actorDisplayName(approver) : userDisplayName(receipt.approved_by) || null,
      approverRole: approver?.role || receipt.approved_by?.role || receipt.required_approval_role || null,
      approvedAt: receipt.approved_at || null,
      itemName: primaryItem?.itemName || null,
      sku: primaryItem?.sku || null,
      itemSummary,
      ...totals,
      items: normalizedItems,
      ...(stockMovementNumbers.length ? { stockMovementNumbers } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...extra,
    };
  }

  async writeAuditLog(tx, { entityType = 'receipt_document', entityId, action, fromStatus = null, toStatus = null, user = null, performedById = null, remarks, oldValue, newValue, ipAddress, req = null }) {
    try {
      await createAuditEntry(tx, {
        entityType,
        entityId,
        action,
        fromStatus,
        toStatus,
        user,
        performedById: performedById || user?.id || null,
        remarks,
        oldValue,
        newValue,
        req: req || (ipAddress ? { ip: ipAddress, headers: {} } : null),
      });
    } catch {
      // Audit failures must not crash read/non-critical flows unless inside failing tx
    }
  }

  async writeApprovalLog(tx, { entityId, action, fromStatus, toStatus, performedById, remarks }) {
    try {
      await tx.approvalLog.create({
        data: {
          entity_type: 'receipt_document',
          entity_id: entityId,
          action,
          from_status: fromStatus || null,
          to_status: toStatus || null,
          performed_by_id: performedById || null,
          remarks: remarks || null,
        },
      });
    } catch {
      // Non-fatal if user FK missing in demo context
    }
  }

  async notifySafely({
    userId,
    role,
    notifyRoleAll = false,
    type,
    title,
    message,
    entityId,
    referenceId,
  }) {
    try {
      if (notifyRoleAll && role) {
        const recipients = await notificationService.getActiveUsersByRole(role);
        if (!recipients?.length) return;

        let targetRecipients = recipients;
        if (
          entityId &&
          ['RECEIPT_SUBMITTED', 'RECEIPT_VERIFICATION_ASSIGNED'].includes(type) &&
          typeof prisma?.notification?.findMany === 'function'
        ) {
          const existingUnread = await prisma.notification.findMany({
            where: {
              entity_type: 'receipt_document',
              entity_id: entityId,
              type: { in: ['RECEIPT_SUBMITTED', 'RECEIPT_VERIFICATION_ASSIGNED'] },
              is_read: false,
            },
            select: { user_id: true },
          });
          const alreadyNotified = new Set((existingUnread || []).map((n) => n.user_id));
          targetRecipients = recipients.filter((r) => !alreadyNotified.has(r.id));
        }

        for (const recipient of targetRecipients) {
          await notificationService.createNotification(
            recipient.id,
            type,
            title,
            message,
            'receipt_document',
            entityId,
            role,
            referenceId || null,
          );
        }
        return;
      }

      if (userId) {
        const existing = referenceId
          ? await prisma.notification.findFirst({
              where: { user_id: userId, type, entity_id: entityId, reference_id: referenceId },
            })
          : null;
        if (!existing) {
          await notificationService.createNotification(
            userId,
            type,
            title,
            message,
            'receipt_document',
            entityId,
            role || null,
            referenceId || null,
          );
        }
      } else if (role) {
        await notificationService.createNotificationsForRole(
          role,
          type,
          title,
          message,
          'receipt_document',
          entityId,
          referenceId || null,
        );
      }
    } catch {
      // Never block business transactions due to notification failures
    }
  }

  async resolvePendingVerificationNotifications(receiptId, client = prisma) {
    if (!receiptId || typeof client?.notification?.updateMany !== 'function') return;
    try {
      await client.notification.updateMany({
        where: {
          entity_type: 'receipt_document',
          entity_id: receiptId,
          type: { in: ['RECEIPT_SUBMITTED', 'RECEIPT_VERIFICATION_ASSIGNED'] },
          is_read: false,
        },
        data: {
          is_read: true,
          read_at: new Date(),
        },
      });
    } catch {
      // Never block business transactions due to notification cleanup
    }
  }

  async getApprovalConfig() {
    return paymentApprovalService.getApprovalConfig();
  }

  async getEligiblePurchaseOrders(search = '') {
    await ensureReceiptDocumentSchema();
    const where = {
      deleted_at: null,
      status: { notIn: DISALLOWED_PO_STATUSES },
    };
    if (search) {
      const q = String(search).trim();
      where.OR = [
        { po_number: { contains: q, mode: 'insensitive' } },
        { department: { contains: q, mode: 'insensitive' } },
        { vendor: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const pos = await prisma.purchaseOrder.findMany({
      where,
      orderBy: { created_at: 'desc' },
      take: 50,
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
            vendor_code: true,
            gst_number: true,
            email: true,
            phone: true,
            address: true,
            payment_terms: true,
          },
        },
        grns: {
          where: { deleted_at: null },
          include: { items: true },
        },
      },
    });

    return pos.map((po) => {
      const breakdown = computePoBreakdown(po, po.grns || []);
      const totalOrdered = roundQty(breakdown.reduce((s, i) => s + i.ordered_quantity, 0));
      const totalPreviouslyAccepted = roundQty(
        breakdown.reduce((s, i) => s + i.previously_accepted_quantity, 0),
      );
      const totalRemaining = roundQty(breakdown.reduce((s, i) => s + i.remaining_quantity, 0));
      const totalAvailableToReceive = roundQty(
        breakdown.reduce((s, i) => s + i.available_to_receive_quantity, 0),
      );
      return {
        id: po.id,
        po_number: po.po_number,
        order_date: po.order_date,
        expected_delivery_date: po.expected_delivery_date,
        amount: toNum(po.amount),
        currency: po.currency || 'INR',
        department: po.department,
        requested_by: po.requester || po.buyer || null,
        delivery_address: po.delivery_address,
        billing_address: po.billing_address,
        delivery_terms: po.delivery_terms,
        payment_terms: po.payment_terms,
        status: po.status,
        vendor: po.vendor,
        items: breakdown,
        summary: {
          totalOrdered,
          totalPreviouslyAccepted,
          totalRemaining,
          totalAvailableToReceive,
        },
      };
    });
  }

  async getPurchaseOrderReceivingDetails(poId, excludeReceiptId = null) {
    await ensureReceiptDocumentSchema();
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: poId, deleted_at: null },
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
            vendor_code: true,
            gst_number: true,
            email: true,
            phone: true,
            address: true,
            payment_terms: true,
          },
        },
      },
    });
    if (!po) {
      throw new ApiError(404, 'Purchase Order not found.');
    }
    if (DISALLOWED_PO_STATUSES.includes(String(po.status || '').toLowerCase())) {
      throw new ApiError(
        400,
        `Purchase Order ${po.po_number} has status "${po.status}" and is not eligible for goods receiving.`,
      );
    }

    const existingReceipts = await receiptDocumentRepository.findPurchaseOrderReceipts(
      po.id,
      excludeReceiptId,
    );
    const items = computePoBreakdown(po, existingReceipts);

    return {
      purchaseOrder: {
        id: po.id,
        po_number: po.po_number,
        order_date: po.order_date,
        expected_delivery_date: po.expected_delivery_date,
        amount: toNum(po.amount),
        currency: po.currency || 'INR',
        department: po.department,
        requested_by: po.requester || po.buyer || null,
        delivery_address: po.delivery_address,
        billing_address: po.billing_address,
        delivery_terms: po.delivery_terms,
        payment_terms: po.payment_terms,
        status: po.status,
      },
      vendor: po.vendor,
      items,
      existingReceiptsCount: existingReceipts.length,
    };
  }

  async validateAndPrepareReceiptPayload(payload, { po, existingReceipts, isSubmitting = false }) {
    const breakdown = computePoBreakdown(po, existingReceipts);
    const breakdownMap = new Map(breakdown.map((b) => [b.key, b]));

    let warehouse = null;
    if (!payload.warehouseId) {
      throw new ApiError(
        400,
        isSubmitting
          ? 'Receiving Warehouse is required before submitting Receipt Document.'
          : 'Receiving Warehouse is required.',
      );
    }
    warehouse = await prisma.warehouse.findUnique({ where: { id: payload.warehouseId } });
    if (!warehouse) throw new ApiError(404, 'Selected receiving Warehouse does not exist.');
    if (warehouse.status !== 'ACTIVE') {
      throw new ApiError(400, `Warehouse ${warehouse.name} is inactive and cannot receive goods.`);
    }

    if (payload.deliveryChallanId) {
      const dc = await prisma.deliveryChallan.findFirst({
        where: {
          id: payload.deliveryChallanId,
          purchase_order_id: po.id,
          deleted_at: null,
        },
      });
      if (!dc) {
        throw new ApiError(400, 'Selected Delivery Challan does not belong to this Purchase Order.');
      }
    }

    const preparedItems = [];
    const seenKeys = new Set();

    for (const rawItem of payload.items || []) {
      const k = normalizeItemKey(rawItem);
      if (seenKeys.has(k)) {
        throw new ApiError(400, `Duplicate item "${rawItem.item_name}" found in receipt line items.`);
      }
      seenKeys.add(k);

      const poRef = breakdownMap.get(k) ||
        breakdown.find((b) => b.item_name.toLowerCase() === rawItem.item_name.trim().toLowerCase());

      if (breakdown.length > 0 && !poRef) {
        throw new ApiError(
          400,
          `Item "${rawItem.item_name}" does not exist in Purchase Order ${po.po_number}.`,
        );
      }

      const orderedQty = poRef ? poRef.ordered_quantity : toNum(rawItem.ordered_quantity);
      const previouslyAccepted = poRef ? poRef.previously_accepted_quantity : 0;
      const availableToReceive = poRef
        ? poRef.available_to_receive_quantity
        : orderedQty;

      const receivedQty = roundQty(rawItem.received_quantity);
      let acceptedQty = roundQty(rawItem.accepted_quantity);
      let rejectedQty = roundQty(rawItem.rejected_quantity);
      const damagedQty = roundQty(rawItem.damaged_quantity || 0);
      const defectiveQty = roundQty(rawItem.defective_quantity || 0);
      const condition = rawItem.item_condition || GOODS_CONDITION.GOOD_CONDITION;

      if (receivedQty < 0 || acceptedQty < 0 || rejectedQty < 0 || damagedQty < 0 || defectiveQty < 0) {
        throw new ApiError(400, `Quantities for "${rawItem.item_name}" cannot be negative.`);
      }
      if (rejectedQty > 0 && damagedQty + defectiveQty > rejectedQty + 0.001) {
        throw new ApiError(
          400,
          `Damaged (${damagedQty}) + Defective (${defectiveQty}) cannot exceed rejected quantity (${rejectedQty}) for "${rawItem.item_name}".`,
        );
      }
      // Do not double-count damaged/defective units when included inside rejected quantity
      if ((damagedQty > 0 || defectiveQty > 0) && rejectedQty === 0) {
        rejectedQty = roundQty(damagedQty + defectiveQty);
      }
      if (receivedQty > availableToReceive + 0.001) {
        throw new ApiError(
          400,
          `Received quantity (${receivedQty}) for "${rawItem.item_name}" exceeds remaining available PO quantity (${availableToReceive}).`,
        );
      }
      if (acceptedQty + rejectedQty > receivedQty + 0.001) {
        throw new ApiError(
          400,
          `Accepted (${acceptedQty}) + Rejected (${rejectedQty}) cannot exceed Received (${receivedQty}) for "${rawItem.item_name}".`,
        );
      }

      // Guard against auto-accepting damaged or defective items
      if (
        (condition === GOODS_CONDITION.DAMAGED || condition === GOODS_CONDITION.DEFECTIVE) &&
        acceptedQty > 0
      ) {
        if (acceptedQty >= receivedQty && receivedQty > 0) {
          throw new ApiError(
            400,
            `Item "${rawItem.item_name}" is marked ${condition} and cannot be fully auto-accepted.`,
          );
        }
        if (!rawItem.inspection_remarks) {
          throw new ApiError(
            400,
            `Inspection remarks are required when accepting partial units of ${condition} item "${rawItem.item_name}".`,
          );
        }
      }

      const unitPrice = toNum(rawItem.unit_price, poRef ? poRef.unit_price : 0);
      const gstAmt = roundMoney(toNum(rawItem.gst_amount, 0));
      const pendingQty = Math.max(0, roundQty(receivedQty - acceptedQty - rejectedQty));
      const billingQty = acceptedQty > 0 ? acceptedQty : receivedQty;
      const lineTotal = roundMoney(billingQty * unitPrice + gstAmt);

      preparedItems.push({
        purchase_order_id: po.id,
        item_code: rawItem.item_code || poRef?.item_code || null,
        item_name: rawItem.item_name.trim(),
        description: rawItem.description || poRef?.description || null,
        unit: rawItem.unit || poRef?.unit || 'PCS',
        inventory_item_id: rawItem.inventory_item_id || null,
        ordered_quantity: orderedQty,
        previously_received_quantity: previouslyAccepted,
        received_quantity: receivedQty,
        accepted_quantity: acceptedQty,
        rejected_quantity: rejectedQty,
        damaged_quantity: damagedQty > 0 ? damagedQty : (defectiveQty === 0 && String(condition).toUpperCase() === 'DAMAGED' ? rejectedQty : 0),
        defective_quantity: defectiveQty > 0 ? defectiveQty : (damagedQty === 0 && String(condition).toUpperCase() === 'DEFECTIVE' ? rejectedQty : 0),
        pending_quantity: pendingQty,
        unit_price: unitPrice,
        gst_amount: gstAmt,
        line_total: lineTotal,
        item_condition: condition,
        inspection_remarks: rawItem.inspection_remarks || null,
        remarks: rawItem.remarks || null,
      });
    }

    const totalReceived = preparedItems.reduce((sum, i) => sum + i.received_quantity, 0);
    if (isSubmitting && totalReceived <= 0) {
      throw new ApiError(400, 'At least one item must have Received Quantity > 0 before submission.');
    }

    const subtotal = roundMoney(
      preparedItems.reduce(
        (sum, i) => sum + (i.accepted_quantity > 0 ? i.accepted_quantity : i.received_quantity) * i.unit_price,
        0,
      ),
    );
    const gstTotal = roundMoney(preparedItems.reduce((sum, i) => sum + i.gst_amount, 0));
    const totalAmount = roundMoney(subtotal + gstTotal);

    return { warehouse, preparedItems, subtotal, gstTotal, totalAmount };
  }

  async listReceipts(query) {
    const [{ items, total, page, limit }, summary, filterOptions] = await Promise.all([
      receiptDocumentRepository.findMany(query),
      receiptDocumentRepository.getDashboardSummary(),
      this.getFilterOptions(),
    ]);

    return {
      items: items.map((r) => this.serializeReceipt(r)),
      summary,
      filterOptions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getActiveWarehouses() {
    const warehouses = await prisma.warehouse.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        code: true,
        name: true,
        city: true,
        state: true,
        status: true,
      },
      orderBy: { name: 'asc' },
    });

    return warehouses.map((w) => ({
      ...w,
      location: [w.city, w.state].filter(Boolean).join(', ') || '',
    }));
  }

  async getFilterOptions() {
    const [vendors, warehouses, departmentsRows] = await Promise.all([
      prisma.vendor.findMany({
        where: { deleted_at: null },
        select: { id: true, name: true, vendor_code: true },
        orderBy: { name: 'asc' },
      }),
      prisma.warehouse.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, code: true, name: true, city: true, state: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.goodsReceiptNote.findMany({
        where: { deleted_at: null, department: { not: null } },
        distinct: ['department'],
        select: { department: true },
      }),
    ]);

    return {
      vendors,
      warehouses,
      departments: departmentsRows.map((d) => d.department).filter(Boolean),
    };
  }

  async getReceiptById(id) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) {
      throw new ApiError(404, 'Receipt Document not found.');
    }

    const inwardIds = (receipt.stock_inwards || []).map((s) => s.id);
    const [verificationHistory, auditHistory, stockMovements, poBreakdown] = await Promise.all([
      receiptDocumentRepository.getVerificationHistory(receipt.id),
      receiptDocumentRepository.getAuditHistory(receipt.id),
      receiptDocumentRepository.getStockMovementsForReceipt(receipt.id, inwardIds),
      this.getPurchaseOrderReceivingDetails(receipt.purchase_order_id, receipt.id).catch(() => null),
    ]);

    return {
      ...this.serializeReceipt(receipt),
      verificationHistory,
      auditHistory,
      stockMovements,
      poReceivingContext: poBreakdown,
    };
  }

  async createReceipt(payload, user, req) {
    await ensureReceiptDocumentSchema();

    const po = await prisma.purchaseOrder.findFirst({
      where: { id: payload.purchaseOrderId, deleted_at: null },
      include: { vendor: true },
    });
    if (!po) throw new ApiError(404, 'Purchase Order not found.');
    if (DISALLOWED_PO_STATUSES.includes(String(po.status || '').toLowerCase())) {
      throw new ApiError(
        400,
        `Purchase Order ${po.po_number} has status "${po.status}" and cannot have receipts created.`,
      );
    }

    const existingReceipts = await receiptDocumentRepository.findPurchaseOrderReceipts(po.id);
    const { warehouse, preparedItems, subtotal, gstTotal, totalAmount } =
      await this.validateAndPrepareReceiptPayload(payload, {
        po,
        existingReceipts,
        isSubmitting: Boolean(payload.submitImmediately),
      });

    const routingAmount = Math.max(toNum(totalAmount), toNum(po.amount));
    const requiredApprovalRole = getRequiredPaymentApprovalRole(routingAmount, po.currency);
    const [receiptNumber, assignedApprover] = await Promise.all([
      receiptDocumentRepository.generateReceiptNumber(),
      findEligibleApprover(requiredApprovalRole),
    ]);

    const created = await prisma.$transaction(
      async (tx) => {
        const now = new Date();

      const initialStatus = payload.submitImmediately
        ? RECEIPT_STATUS.PENDING_VERIFICATION
        : RECEIPT_STATUS.DRAFT;

      const createdNote = await tx.goodsReceiptNote.create({
        data: {
          grn_number: receiptNumber,
          purchase_order_id: po.id,
          vendor_id: po.vendor_id,
          warehouse_id: warehouse?.id || null,
          created_by_id: user?.id || null,
          updated_by_id: user?.id || null,
          status: initialStatus,
          vendor_name: po.vendor?.name || null,
          vendor_code: po.vendor?.vendor_code || null,
          gst_number: po.vendor?.gst_number || null,
          department: payload.department || po.department || null,
          requested_by: payload.requestedBy || po.requester || po.buyer || null,
          receipt_date: payload.receiptDate ? new Date(payload.receiptDate) : now,
          delivery_date: payload.deliveryDate ? new Date(payload.deliveryDate) : now,
          delivery_challan_id: payload.deliveryChallanId || null,
          delivery_challan_no: payload.deliveryChallanNo || null,
          vendor_invoice_no: payload.vendorInvoiceNo || null,
          delivery_reference: payload.deliveryReference || null,
          delivery_address: warehouse?.address || po.delivery_address || null,
          billing_address: po.billing_address || null,
          delivery_terms: po.delivery_terms || null,
          payment_terms: po.payment_terms || null,
          currency: po.currency || 'INR',
          subtotal,
          gst_amount: gstTotal,
          total_amount: totalAmount,
          line_items: preparedItems,
          goods_condition: payload.goodsCondition || GOODS_CONDITION.GOOD_CONDITION,
          remarks: payload.remarks || null,
          received_by: payload.receivedBy || userDisplayName(user) || 'Warehouse / Case Manager',
          receiver_name: payload.receivedBy || userDisplayName(user) || 'Warehouse / Case Manager',
          required_approval_role: requiredApprovalRole,
          assigned_approver_id: assignedApprover?.id || null,
          submitted_by_id: payload.submitImmediately ? user?.id || null : null,
          submitted_at: payload.submitImmediately ? now : null,
          inventory_posting_status: INVENTORY_POSTING_STATUS.PENDING,
            items: {
              create: preparedItems.map(({ damaged_quantity, defective_quantity, ...dbItem }) => dbItem),
            },
          },
          select: { id: true, grn_number: true, receipt_date: true, delivery_challan_no: true, vendor_invoice_no: true, goods_condition: true, remarks: true, vendor_id: true, vendor_name: true, purchase_order_id: true, warehouse_id: true, line_items: true, attachment_url: true, attachment_name: true },
        });

        const baseMeta = this.buildReceiptAuditMeta(createdNote, preparedItems, {
          po,
          warehouse,
          user,
          extra: { status: initialStatus, itemCount: preparedItems.length },
        });

        const logOps = [
          this.writeAuditLog(tx, {
            entityId: createdNote.id,
            action: 'receipt_created',
            fromStatus: null,
            toStatus: initialStatus,
            user,
            remarks: `Created Receipt Document ${receiptNumber} for PO ${po.po_number} at ${warehouse?.name || 'Warehouse'}.`,
            newValue: baseMeta,
            req,
          }),
        ];

        const totalRecCreate = preparedItems.reduce((s, i) => s + toNum(i.received_quantity), 0);
        if (totalRecCreate > 0) {
          logOps.push(
            this.writeAuditLog(tx, {
              entityId: createdNote.id,
              action: 'goods_received',
              fromStatus: null,
              toStatus: initialStatus,
              user,
              remarks: `Goods received against ${receiptNumber} (${po.po_number}): ${totalRecCreate} unit(s) at ${warehouse?.name || 'Warehouse'}.`,
              newValue: baseMeta,
              req,
            }),
          );
        }

        const damagedCreateItems = preparedItems.filter((i) => toNum(i.damaged_quantity) > 0);
        if (damagedCreateItems.length > 0) {
          const totalDmg = damagedCreateItems.reduce((s, i) => s + toNum(i.damaged_quantity), 0);
          logOps.push(
            this.writeAuditLog(tx, {
              entityId: createdNote.id,
              action: 'goods_damaged',
              fromStatus: null,
              toStatus: initialStatus,
              user,
              remarks: `Damaged goods recorded on ${receiptNumber}: ${totalDmg} unit(s).`,
              newValue: this.buildReceiptAuditMeta(createdNote, damagedCreateItems, { po, warehouse, user, extra: { damagedTotal: totalDmg } }),
              req,
            }),
          );
        }

        const defectiveCreateItems = preparedItems.filter((i) => toNum(i.defective_quantity) > 0);
        if (defectiveCreateItems.length > 0) {
          const totalDef = defectiveCreateItems.reduce((s, i) => s + toNum(i.defective_quantity), 0);
          logOps.push(
            this.writeAuditLog(tx, {
              entityId: createdNote.id,
              action: 'goods_defective',
              fromStatus: null,
              toStatus: initialStatus,
              user,
              remarks: `Defective goods recorded on ${receiptNumber}: ${totalDef} unit(s).`,
              newValue: this.buildReceiptAuditMeta(createdNote, defectiveCreateItems, { po, warehouse, user, extra: { defectiveTotal: totalDef } }),
              req,
            }),
          );
        }

        if (baseMeta.totalShortQuantity > 0) {
          logOps.push(
            this.writeAuditLog(tx, {
              entityId: createdNote.id,
              action: 'goods_short_supplied',
              fromStatus: null,
              toStatus: initialStatus,
              user,
              remarks: `Short supply on ${receiptNumber} (${po.po_number}): Ordered ${baseMeta.totalOrderedQuantity}, Total Received ${baseMeta.totalReceivedQuantity}, Short ${baseMeta.totalShortQuantity}.`,
              newValue: baseMeta,
              req,
            }),
          );
        }

        if (payload.submitImmediately) {
          logOps.push(
            this.writeApprovalLog(tx, {
              entityId: createdNote.id,
              action: 'SUBMITTED_FOR_VERIFICATION',
              fromStatus: RECEIPT_STATUS.DRAFT,
              toStatus: RECEIPT_STATUS.PENDING_VERIFICATION,
              performedById: user?.id,
              remarks: payload.remarks || `Submitted for ${requiredApprovalRole} verification.`,
            }),
            this.writeAuditLog(tx, {
              entityId: createdNote.id,
              action: 'receipt_submitted',
              fromStatus: RECEIPT_STATUS.DRAFT,
              toStatus: RECEIPT_STATUS.PENDING_VERIFICATION,
              user,
              remarks: `Submitted Receipt Document ${receiptNumber} to ${requiredApprovalRole} for verification.`,
              newValue: { ...baseMeta, status: RECEIPT_STATUS.PENDING_VERIFICATION, requiredApprovalRole },
              req,
            }),
          );
        }

        await Promise.all(logOps);

        return { createdNote, assignedApprover, requiredApprovalRole };
      },
      { maxWait: 10000, timeout: 30000 },
    );

    if (payload.submitImmediately) {
      await this.notifySafely({
        userId: created.assignedApprover?.id,
        role: created.requiredApprovalRole,
        notifyRoleAll: true,
        type: 'RECEIPT_VERIFICATION_ASSIGNED',
        title: `Receipt Verification Required: ${created.createdNote.grn_number}`,
        message: `Receipt Document ${created.createdNote.grn_number} for PO ${po.po_number} requires your verification.`,
        entityId: created.createdNote.id,
        referenceId: `submit-${created.createdNote.id}`,
      });
    }

    return this.getReceiptById(created.createdNote.id);
  }

  async updateReceipt(id, payload, user, req) {
    await ensureReceiptDocumentSchema();
    const existing = await receiptDocumentRepository.findById(id);
    if (!existing) throw new ApiError(404, 'Receipt Document not found.');

    const currentStatus = normalizeReceiptStatus(existing.status);
    if (!EDITABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(
        400,
        `Receipt Document in status "${currentStatus}" cannot be edited. Only Draft or Returned receipts are editable.`,
      );
    }

    const po = existing.purchase_order;
    const otherReceipts = await receiptDocumentRepository.findPurchaseOrderReceipts(po.id, id);

    let updateItemsData = null;
    let warehouseIdToSave = payload.warehouseId !== undefined ? payload.warehouseId : existing.warehouse_id;
    let subtotal = toNum(existing.subtotal);
    let gstTotal = toNum(existing.gst_amount);
    let totalAmount = toNum(existing.total_amount);

    if (Array.isArray(payload.items) && payload.items.length > 0) {
      const prepared = await this.validateAndPrepareReceiptPayload(
        { ...payload, warehouseId: warehouseIdToSave, purchaseOrderId: po.id },
        { po, existingReceipts: otherReceipts, isSubmitting: false },
      );
      updateItemsData = prepared.preparedItems;
      subtotal = prepared.subtotal;
      gstTotal = prepared.gstTotal;
      totalAmount = prepared.totalAmount;
    } else if (warehouseIdToSave) {
      const wh = await prisma.warehouse.findUnique({ where: { id: warehouseIdToSave } });
      if (!wh || wh.status !== 'ACTIVE') {
        throw new ApiError(400, 'Selected Warehouse is invalid or inactive.');
      }
    }

    const routingAmount = Math.max(toNum(totalAmount), toNum(po?.amount));
    const requiredApprovalRole = getRequiredPaymentApprovalRole(
      routingAmount,
      existing.currency || po?.currency,
    );
    const assignedApprover = await findEligibleApprover(requiredApprovalRole);

    const updated = await prisma.$transaction(async (tx) => {
      if (updateItemsData) {
        await tx.goodsReceiptItem.deleteMany({ where: { goods_receipt_note_id: id } });
      }

      const nextNote = await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          warehouse_id: warehouseIdToSave || null,
          required_approval_role: requiredApprovalRole,
          assigned_approver_id: assignedApprover?.id || existing.assigned_approver_id || null,
          department: payload.department ?? existing.department,
          requested_by: payload.requestedBy ?? existing.requested_by,
          receipt_date: payload.receiptDate ? new Date(payload.receiptDate) : existing.receipt_date,
          delivery_date: payload.deliveryDate ? new Date(payload.deliveryDate) : existing.delivery_date,
          delivery_challan_id:
            payload.deliveryChallanId !== undefined
              ? payload.deliveryChallanId || null
              : existing.delivery_challan_id,
          delivery_challan_no: payload.deliveryChallanNo ?? existing.delivery_challan_no,
          vendor_invoice_no: payload.vendorInvoiceNo ?? existing.vendor_invoice_no,
          delivery_reference: payload.deliveryReference ?? existing.delivery_reference,
          goods_condition: payload.goodsCondition ?? existing.goods_condition,
          remarks: payload.remarks ?? existing.remarks,
          received_by: payload.receivedBy ?? existing.received_by,
          receiver_name: payload.receivedBy ?? existing.receiver_name,
          updated_by_id: user?.id || existing.updated_by_id,
          subtotal,
          gst_amount: gstTotal,
          total_amount: totalAmount,
          ...(updateItemsData
            ? {
                line_items: updateItemsData,
                items: {
                  create: updateItemsData.map(({ damaged_quantity, defective_quantity, ...dbItem }) => dbItem),
                },
              }
            : {}),
        },
        include: RECEIPT_DETAIL_INCLUDE,
      });

      const updatedMeta = this.buildReceiptAuditMeta(nextNote, updateItemsData || nextNote.items, { po, warehouse: nextNote.warehouse, user });
      await this.writeAuditLog(tx, {
        entityId: id,
        action: updateItemsData ? 'quantities_updated' : 'receipt_updated',
        fromStatus: currentStatus,
        toStatus: nextNote.status,
        user,
        remarks: `Updated Receipt Document ${existing.grn_number}.`,
        oldValue: this.buildReceiptAuditMeta(existing, existing.items, { po }),
        newValue: updatedMeta,
        req,
      });

      const dmgUpdated = (updateItemsData || []).filter((i) => toNum(i.damaged_quantity) > 0);
      if (dmgUpdated.length > 0) {
        const dmgTotal = dmgUpdated.reduce((s, i) => s + toNum(i.damaged_quantity), 0);
        await this.writeAuditLog(tx, {
          entityId: id,
          action: 'goods_damaged',
          fromStatus: currentStatus,
          toStatus: nextNote.status,
          user,
          remarks: `Damaged goods updated on ${existing.grn_number}: ${dmgTotal} unit(s).`,
          newValue: this.buildReceiptAuditMeta(nextNote, dmgUpdated, { po, warehouse: nextNote.warehouse, user, extra: { damagedTotal: dmgTotal } }),
          req,
        });
      }

      const defUpdated = (updateItemsData || []).filter((i) => toNum(i.defective_quantity) > 0);
      if (defUpdated.length > 0) {
        const defTotal = defUpdated.reduce((s, i) => s + toNum(i.defective_quantity), 0);
        await this.writeAuditLog(tx, {
          entityId: id,
          action: 'goods_defective',
          fromStatus: currentStatus,
          toStatus: nextNote.status,
          user,
          remarks: `Defective goods updated on ${existing.grn_number}: ${defTotal} unit(s).`,
          newValue: this.buildReceiptAuditMeta(nextNote, defUpdated, { po, warehouse: nextNote.warehouse, user, extra: { defectiveTotal: defTotal } }),
          req,
        });
      }

      return nextNote;
    });

    if (payload.submitImmediately) {
      return this.submitReceipt(updated.id, user, req);
    }

    return this.getReceiptById(updated.id);
  }

  async addAttachments(receiptId, category, files = [], user, req) {
    await ensureReceiptDocumentSchema();
    const receipt = await receiptDocumentRepository.findById(receiptId);
    if (!receipt) {
      files.forEach((f) => removeReceiptFile(f.path));
      throw new ApiError(404, 'Receipt Document not found.');
    }

    if (!files || files.length === 0) {
      throw new ApiError(400, 'Please upload at least one file (PDF, PNG, JPG, JPEG, WEBP).');
    }

    const createdAttachments = await prisma.$transaction(async (tx) => {
      const created = [];
      for (const file of files) {
        const record = await tx.receiptAttachment.create({
          data: {
            goods_receipt_note_id: receipt.id,
            purchase_order_id: receipt.purchase_order_id,
            category,
            original_file_name: file.originalname,
            file_name: file.filename,
            storage_path: file.path,
            mime_type: file.mimetype,
            file_size: file.size,
            uploaded_by_id: user?.id || null,
          },
        });
        created.push(record);
      }

      const first = created[0];
      if (!receipt.attachment_url && first) {
        await tx.goodsReceiptNote.update({
          where: { id: receipt.id },
          data: {
            attachment_url: `/api/v1/receipt-documents/${receipt.id}/attachments/${first.id}`,
            attachment_name: first.original_file_name,
          },
        });
      }

      await this.writeAuditLog(tx, {
        entityId: receipt.id,
        action: 'document_uploaded',
        fromStatus: receipt.status,
        toStatus: receipt.status,
        user,
        remarks: `Uploaded ${created.length} file(s) (${category}) on ${receipt.grn_number}.`,
        newValue: this.buildReceiptAuditMeta(receipt, receipt.items, {
          user,
          extra: {
            uploadedFiles: created.map((a) => ({
              id: a.id,
              category: a.category,
              fileName: a.original_file_name,
              url: `/api/v1/receipt-documents/${receipt.id}/attachments/${a.id}`,
            })),
          },
        }),
        req,
      });

      return created;
    });

    return createdAttachments;
  }

  async deleteAttachment(receiptId, attachmentId, user, req) {
    const attachment = await receiptDocumentRepository.findAttachmentById(receiptId, attachmentId);
    if (!attachment) throw new ApiError(404, 'Attachment not found.');

    const receipt = await receiptDocumentRepository.findById(receiptId);
    const status = normalizeReceiptStatus(receipt?.status);
    if (!EDITABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(status)) {
      throw new ApiError(400, 'Attachments can only be removed while Receipt Document is Draft or Returned.');
    }

    await prisma.receiptAttachment.delete({ where: { id: attachmentId } });
    removeReceiptFile(attachment.storage_path);
    await this.writeAuditLog(prisma, {
      entityId: receiptId,
      action: 'document_deleted',
      performedById: user?.id,
      remarks: `Removed attachment ${attachment.original_file_name}.`,
      ipAddress: req?.ip,
    });
  }

  async getAttachmentForDownload(receiptId, attachmentId) {
    const attachment = await receiptDocumentRepository.findAttachmentById(receiptId, attachmentId);
    if (!attachment) throw new ApiError(404, 'Receipt attachment not found.');
    return attachment;
  }

  async submitReceipt(id, user, req) {
    await ensureReceiptDocumentSchema();
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!EDITABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(
        400,
        `Cannot submit Receipt Document from status "${currentStatus}".`,
      );
    }
    if (!receipt.warehouse_id) {
      throw new ApiError(400, 'Please select a Receiving Warehouse before submitting.');
    }

    const items = receipt.items || [];
    if (items.length === 0) {
      throw new ApiError(400, 'Receipt Document must contain at least one item.');
    }

    // Re-validate cumulative quantities right before submission
    const otherReceipts = await receiptDocumentRepository.findPurchaseOrderReceipts(
      receipt.purchase_order_id,
      receipt.id,
    );
    await this.validateAndPrepareReceiptPayload(
      {
        purchaseOrderId: receipt.purchase_order_id,
        warehouseId: receipt.warehouse_id,
        items: items.map((i) => ({
          ...i,
          ordered_quantity: toNum(i.ordered_quantity),
          received_quantity: toNum(i.received_quantity),
          accepted_quantity: toNum(i.accepted_quantity),
          rejected_quantity: toNum(i.rejected_quantity),
          unit_price: toNum(i.unit_price),
          gst_amount: toNum(i.gst_amount),
        })),
      },
      { po: receipt.purchase_order, existingReceipts: otherReceipts, isSubmitting: true },
    );

    const routingAmount = Math.max(
      toNum(receipt.total_amount),
      toNum(receipt.purchase_order?.amount),
    );
    const requiredApprovalRole = getRequiredPaymentApprovalRole(
      routingAmount,
      receipt.currency || receipt.purchase_order?.currency,
    );
    const assignedApprover = await findEligibleApprover(requiredApprovalRole);

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          status: RECEIPT_STATUS.PENDING_VERIFICATION,
          required_approval_role: requiredApprovalRole,
          assigned_approver_id: assignedApprover?.id || null,
          submitted_by_id: user?.id || null,
          submitted_at: now,
          updated_by_id: user?.id || null,
        },
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: 'SUBMITTED_FOR_VERIFICATION',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.PENDING_VERIFICATION,
        performedById: user?.id,
        remarks: `Submitted to ${requiredApprovalRole} for verification.`,
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: 'receipt_submitted',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.PENDING_VERIFICATION,
        user,
        remarks: `Receipt Document ${receipt.grn_number} submitted for verification (${requiredApprovalRole}).`,
        oldValue: { status: currentStatus, grnNumber: receipt.grn_number, poNumber: receipt.purchase_order?.po_number },
        newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { user, extra: { status: RECEIPT_STATUS.PENDING_VERIFICATION, requiredApprovalRole } }),
        req,
      });
    });

    await this.resolvePendingVerificationNotifications(id);
    await this.notifySafely({
      userId: assignedApprover?.id,
      role: requiredApprovalRole,
      notifyRoleAll: true,
      type: 'RECEIPT_SUBMITTED',
      title: `Receipt Verification Required: ${receipt.grn_number}`,
      message: `${receipt.grn_number} for PO ${receipt.purchase_order?.po_number || ''} is awaiting your verification.`,
      entityId: receipt.id,
      referenceId: `submitted-${receipt.id}-${now.getTime()}`,
    });

    return this.getReceiptById(id);
  }

  ensureVerifierAuthorization(receipt, user) {
    if (!user) throw new ApiError(401, 'Authentication required.');
    if (user.role === ROLES.SUPER_ADMIN) return;

    const allowedVerifierRoles = [ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD];
    if (!allowedVerifierRoles.includes(user.role)) {
      throw new ApiError(403, 'You are not authorized to verify Receipt Documents.');
    }

    const requiredRole = this.resolveRequiredApprovalRole(receipt);
    if (requiredRole && requiredRole !== user.role) {
      throw new ApiError(
        403,
        `This Receipt Document requires verification by ${requiredRole}.`,
      );
    }

    if (receipt.created_by_id === user.id || receipt.submitted_by_id === user.id) {
      throw new ApiError(403, 'You cannot verify or approve a Receipt Document you created or submitted.');
    }
  }

  async startReview(id, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    this.ensureVerifierAuthorization(receipt, user);

    const status = normalizeReceiptStatus(receipt.status);
    if (
      ![RECEIPT_STATUS.SUBMITTED, RECEIPT_STATUS.PENDING_VERIFICATION].includes(status)
    ) {
      throw new ApiError(400, `Cannot start review from status "${status}".`);
    }

    await prisma.$transaction(async (tx) => {
      await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          status: RECEIPT_STATUS.UNDER_REVIEW,
          reviewed_by_id: user.id,
          reviewed_at: new Date(),
          updated_by_id: user.id,
        },
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: 'UNDER_REVIEW',
        fromStatus: status,
        toStatus: RECEIPT_STATUS.UNDER_REVIEW,
        performedById: user.id,
        remarks: 'Verification review started.',
      });
    });

    return this.getReceiptById(id);
  }

  async approveReceipt(id, payload = {}, user, req) {
    await ensureReceiptDocumentSchema();
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    if (!receipt.purchase_order || receipt.purchase_order.deleted_at) {
      throw new ApiError(400, 'Associated Purchase Order was not found or has been deleted.');
    }
    if (DISALLOWED_PO_STATUSES.includes(String(receipt.purchase_order.status || '').toLowerCase())) {
      throw new ApiError(
        400,
        `Purchase Order ${receipt.purchase_order.po_number} has status "${receipt.purchase_order.status}" and cannot be approved for receipt posting.`,
      );
    }
    this.ensureVerifierAuthorization(receipt, user);

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!VERIFIABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(
        400,
        `Receipt Document in status "${currentStatus}" cannot be approved.`,
      );
    }

    const updatedItemsInput = Array.isArray(payload.items) ? payload.items : [];
    const inputById = new Map(updatedItemsInput.filter((x) => x.id).map((x) => [x.id, x]));

    let totalAccepted = 0;
    let totalRejected = 0;
    let totalReceived = 0;

    const itemUpdates = [];
    for (const item of receipt.items || []) {
      const override = inputById.get(item.id);
      const received = roundQty(item.received_quantity);
      const accepted = override
        ? roundQty(override.accepted_quantity)
        : toNum(item.accepted_quantity) > 0 || toNum(item.rejected_quantity) > 0
          ? roundQty(item.accepted_quantity)
          : item.item_condition === GOODS_CONDITION.DAMAGED ||
              item.item_condition === GOODS_CONDITION.DEFECTIVE
            ? 0
            : received;
      let rejected = override
        ? roundQty(override.rejected_quantity)
        : toNum(item.rejected_quantity);
      const existingJsonItem = Array.isArray(receipt.line_items)
        ? receipt.line_items.find((j) => (item.item_code && j.item_code === item.item_code) || j.item_name === item.item_name)
        : null;
      const damaged = override?.damaged_quantity !== undefined
        ? roundQty(override.damaged_quantity)
        : roundQty(existingJsonItem?.damaged_quantity || 0);
      const defective = override?.defective_quantity !== undefined
        ? roundQty(override.defective_quantity)
        : roundQty(existingJsonItem?.defective_quantity || 0);

      if (rejected > 0 && damaged + defective > rejected + 0.001) {
        throw new ApiError(
          400,
          `Damaged (${damaged}) + Defective (${defective}) cannot exceed rejected quantity (${rejected}) for "${item.item_name}".`,
        );
      }
      if ((damaged > 0 || defective > 0) && rejected === 0) {
        rejected = roundQty(damaged + defective);
      }

      const effectiveCondition = override?.item_condition || item.item_condition;
      if (
        (effectiveCondition === GOODS_CONDITION.DAMAGED ||
          effectiveCondition === GOODS_CONDITION.DEFECTIVE) &&
        accepted > 0 &&
        accepted >= received &&
        received > 0
      ) {
        throw new ApiError(
          400,
          `Damaged or defective item "${item.item_name}" cannot be auto-accepted in full.`,
        );
      }

      if (accepted < 0 || rejected < 0 || accepted + rejected > received + 0.001) {
        throw new ApiError(
          400,
          `Accepted (${accepted}) + Rejected (${rejected}) must not exceed Received (${received}) for "${item.item_name}".`,
        );
      }

      const pending = Math.max(0, roundQty(received - accepted - rejected));
      const lineTotal = roundMoney(accepted * toNum(item.unit_price) + toNum(item.gst_amount));
      totalReceived += received;
      totalAccepted += accepted;
      totalRejected += rejected;

      itemUpdates.push({
        id: item.id,
        inventory_item_id: item.inventory_item_id,
        item_name: item.item_name,
        item_code: item.item_code,
        ordered_quantity: toNum(item.ordered_quantity),
        previously_received_quantity: toNum(item.previously_received_quantity),
        received_quantity: received,
        accepted_quantity: accepted,
        rejected_quantity: rejected,
        damaged_quantity: damaged > 0 ? damaged : (defective === 0 && String(effectiveCondition || '').toUpperCase() === 'DAMAGED' ? rejected : 0),
        defective_quantity: defective > 0 ? defective : (damaged === 0 && String(effectiveCondition || '').toUpperCase() === 'DEFECTIVE' ? rejected : 0),
        pending_quantity: pending,
        item_condition: effectiveCondition,
        inspection_remarks: override?.inspection_remarks ?? item.inspection_remarks,
        line_total: lineTotal,
        unit_price: toNum(item.unit_price),
      });
    }

    if (totalAccepted <= 0) {
      throw new ApiError(
        400,
        'Accepted quantity across items must be greater than 0 to approve. Use Reject if all delivered goods were rejected.',
      );
    }

    // Check PO-wide remaining quantities after this acceptance
    const otherApproved = await receiptDocumentRepository.findPurchaseOrderReceipts(
      receipt.purchase_order_id,
      receipt.id,
    );
    const poBreakdown = computePoBreakdown(receipt.purchase_order, otherApproved);
    const acceptedByKey = new Map(
      itemUpdates.map((u) => [normalizeItemKey(u), u.accepted_quantity]),
    );
    const hasRemainingPoBalance = poBreakdown.some((poItem) => {
      const thisAcc = acceptedByKey.get(poItem.key) || 0;
      return poItem.remaining_quantity - thisAcc > 0.001;
    });

    const targetStatus =
      totalRejected > 0 || totalAccepted < totalReceived || hasRemainingPoBalance
        ? RECEIPT_STATUS.PARTIALLY_ACCEPTED
        : RECEIPT_STATUS.ACCEPTED;

    const newSubtotal = roundMoney(
      itemUpdates.reduce((s, i) => s + i.accepted_quantity * i.unit_price, 0),
    );
    const newTotal = roundMoney(itemUpdates.reduce((s, i) => s + i.line_total, 0));
    const now = new Date();

    await prisma.$transaction(
      async (tx) => {
        const claimed = await tx.goodsReceiptNote.updateMany({
          where: {
            id,
            deleted_at: null,
            status: { in: VERIFIABLE_RECEIPT_STATUSES },
          },
          data: {
            status: targetStatus,
            approved_by_id: user.id,
            approved_at: now,
            reviewed_by_id: receipt.reviewed_by_id || user.id,
            reviewed_at: receipt.reviewed_at || now,
            approval_remarks: payload.remarks || null,
            updated_by_id: user.id,
            subtotal: newSubtotal,
            total_amount: newTotal,
            line_items: itemUpdates,
          },
        });
        if (!claimed || claimed.count === 0) {
          const latestNote = await tx.goodsReceiptNote.findFirst({
            where: { id, deleted_at: null },
            select: { status: true },
          });
          throw new ApiError(
            400,
            `Receipt Document in status "${normalizeReceiptStatus(latestNote?.status)}" cannot be approved.`,
          );
        }

        await Promise.all([
          ...itemUpdates.map((u) =>
            tx.goodsReceiptItem.update({
              where: { id: u.id },
              data: {
                accepted_quantity: u.accepted_quantity,
                rejected_quantity: u.rejected_quantity,
                pending_quantity: u.pending_quantity,
                item_condition: u.item_condition,
                inspection_remarks: u.inspection_remarks,
                line_total: u.line_total,
              },
            }),
          ),
          this.writeApprovalLog(tx, {
            entityId: id,
            action: targetStatus,
            fromStatus: currentStatus,
            toStatus: targetStatus,
            performedById: user.id,
            remarks:
              payload.remarks ||
              `Approved by ${user.role} with ${totalAccepted} accepted and ${totalRejected} rejected unit(s).`,
          }),
          (() => {
            const approvedAuditMeta = this.buildReceiptAuditMeta(receipt, itemUpdates, {
              approver: user,
              user,
              extra: {
                status: targetStatus,
                approvedAt: now.toISOString(),
                approvalRemarks: payload.remarks || null,
              },
            });
            const auditPromises = [
              this.writeAuditLog(tx, {
                entityId: id,
                action: 'goods_inspected',
                fromStatus: currentStatus,
                toStatus: targetStatus,
                user,
                remarks: `Goods inspected for ${receipt.grn_number} (${receipt.goods_condition}): Accepted ${totalAccepted}, Rejected ${totalRejected}, Damaged ${approvedAuditMeta.totalDamagedQuantity}, Short ${approvedAuditMeta.totalShortQuantity}.`,
                oldValue: this.buildReceiptAuditMeta(receipt, receipt.items, { extra: { status: currentStatus } }),
                newValue: approvedAuditMeta,
                req,
              }),
              this.writeAuditLog(tx, {
                entityId: id,
                action: 'goods_accepted',
                fromStatus: currentStatus,
                toStatus: targetStatus,
                user,
                remarks: `Accepted ${totalAccepted} good unit(s) on ${receipt.grn_number} (PO ${receipt.purchase_order?.po_number || ''}).`,
                newValue: approvedAuditMeta,
                req,
              }),
              this.writeAuditLog(tx, {
                entityId: id,
                action: 'receipt_approved',
                fromStatus: currentStatus,
                toStatus: targetStatus,
                user,
                remarks: `Receipt ${receipt.grn_number} ${targetStatus} by ${actorDisplayName(user)} (${user.role}) — Accepted: ${totalAccepted}, Rejected: ${totalRejected}, Short: ${approvedAuditMeta.totalShortQuantity}.`,
                oldValue: { status: currentStatus, grnNumber: receipt.grn_number },
                newValue: approvedAuditMeta,
                req,
              }),
            ];
            if (totalRejected > 0) {
              auditPromises.push(
                this.writeAuditLog(tx, {
                  entityId: id,
                  action: 'goods_rejected',
                  fromStatus: currentStatus,
                  toStatus: targetStatus,
                  user,
                  remarks: `Rejected ${totalRejected} unit(s) during inspection of ${receipt.grn_number}.`,
                  newValue: approvedAuditMeta,
                  req,
                }),
              );
            }
            if (approvedAuditMeta.totalDamagedQuantity > 0) {
              auditPromises.push(
                this.writeAuditLog(tx, {
                  entityId: id,
                  action: 'goods_damaged',
                  fromStatus: currentStatus,
                  toStatus: targetStatus,
                  user,
                  remarks: `Recorded ${approvedAuditMeta.totalDamagedQuantity} damaged unit(s) on ${receipt.grn_number}.`,
                  newValue: approvedAuditMeta,
                  req,
                }),
              );
            }
            if (approvedAuditMeta.totalDefectiveQuantity > 0) {
              auditPromises.push(
                this.writeAuditLog(tx, {
                  entityId: id,
                  action: 'goods_defective',
                  fromStatus: currentStatus,
                  toStatus: targetStatus,
                  user,
                  remarks: `Recorded ${approvedAuditMeta.totalDefectiveQuantity} defective unit(s) on ${receipt.grn_number}.`,
                  newValue: approvedAuditMeta,
                  req,
                }),
              );
            }
            if (approvedAuditMeta.totalShortQuantity > 0) {
              auditPromises.push(
                this.writeAuditLog(tx, {
                  entityId: id,
                  action: 'goods_short_supplied',
                  fromStatus: currentStatus,
                  toStatus: targetStatus,
                  user,
                  remarks: `Short supply on ${receipt.grn_number}: Ordered ${approvedAuditMeta.totalOrderedQuantity}, Received ${approvedAuditMeta.totalReceivedQuantity}, Short ${approvedAuditMeta.totalShortQuantity}.`,
                  newValue: approvedAuditMeta,
                  req,
                }),
              );
            }
            return Promise.all(auditPromises);
          })(),
          this.resolvePendingVerificationNotifications(id, tx),
        ]);
      },
      { maxWait: 10000, timeout: 30000 },
    );

    await this.notifySafely({
      userId: receipt.submitted_by_id || receipt.created_by_id,
      type: 'RECEIPT_APPROVED',
      title: `Receipt ${targetStatus === RECEIPT_STATUS.ACCEPTED ? 'Accepted' : 'Partially Accepted'}: ${receipt.grn_number}`,
      message: `Receipt Document ${receipt.grn_number} was verified (${totalAccepted} accepted, ${totalRejected} rejected).`,
      entityId: receipt.id,
      referenceId: `approved-${receipt.id}`,
    });

    // Execute Stage 6 Automatic Inventory Posting
    await this.executeInventoryPosting(id, user, req);

    return this.getReceiptById(id);
  }

  async executeInventoryPosting(receiptId, user = null, req = null, { simulateFailure = false } = {}) {
    await ensureReceiptDocumentSchema();
    const receipt = await receiptDocumentRepository.findById(receiptId);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');

    const status = normalizeReceiptStatus(receipt.status);
    if (
      status !== RECEIPT_STATUS.ACCEPTED &&
      status !== RECEIPT_STATUS.PARTIALLY_ACCEPTED
    ) {
      throw new ApiError(
        400,
        `Inventory can only be posted after verification approval (ACCEPTED or PARTIALLY_ACCEPTED). Current: ${status}`,
      );
    }

    // Strict idempotency guard
    if (
      receipt.stock_inward_id ||
      receipt.inventory_posting_status === INVENTORY_POSTING_STATUS.POSTED
    ) {
      return { alreadyPosted: true, stockInwardId: receipt.stock_inward_id };
    }

    try {
      if (simulateFailure) {
        throw new Error('Simulated inventory posting failure for recovery test.');
      }

      const acceptedItems = (receipt.items || []).filter(
        (i) => toNum(i.accepted_quantity) > 0,
      );

      if (acceptedItems.length === 0) {
        await prisma.goodsReceiptNote.update({
          where: { id: receipt.id },
          data: {
            inventory_posting_status: INVENTORY_POSTING_STATUS.NOT_APPLICABLE,
            inventory_error: null,
          },
        });
        return { success: true, skipped: true };
      }

      if (!receipt.warehouse_id) {
        throw new Error('Receiving Warehouse is missing on Receipt Document.');
      }

      const warehouse = await prisma.warehouse.findUnique({
        where: { id: receipt.warehouse_id },
      });
      if (!warehouse || warehouse.status !== 'ACTIVE') {
        throw new Error('Selected Warehouse is inactive or does not exist.');
      }

      const inwardLineItems = await Promise.all(
        acceptedItems.map(async (item) => {
          let invItem = null;
          if (item.inventory_item_id) {
            invItem = await prisma.inventoryItem.findUnique({
              where: { id: item.inventory_item_id },
            });
          }
          if (!invItem && item.item_code) {
            invItem = await prisma.inventoryItem.findFirst({
              where: { item_code: { equals: item.item_code, mode: 'insensitive' } },
            });
          }
          if (!invItem) {
            invItem = await prisma.inventoryItem.findFirst({
              where: { item_name: { equals: item.item_name, mode: 'insensitive' } },
            });
          }
          if (!invItem) {
            const generatedCode =
              item.item_code ||
              `SKU-${String(item.item_name || 'ITEM')
                .replace(/[^A-Za-z0-9]/g, '')
                .slice(0, 6)
                .toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
            invItem = await prisma.inventoryItem.create({
              data: {
                item_code: generatedCode,
                item_name: item.item_name,
                category: receipt.department || 'PROCUREMENT',
                description: item.description || null,
                uom: item.unit || 'PCS',
                unit_price: toNum(item.unit_price),
                status: 'ACTIVE',
              },
            });
          }

          return {
            grnItem: item,
            invItem,
            quantity: roundQty(item.accepted_quantity),
            unitPrice: toNum(item.unit_price),
          };
        }),
      );

      const result = await prisma.$transaction(
        async (tx) => {
          const freshReceipt = await tx.goodsReceiptNote.findFirst({
            where: { id: receipt.id, deleted_at: null },
            select: { stock_inward_id: true, inventory_posting_status: true },
          });
          if (
            freshReceipt?.stock_inward_id ||
            freshReceipt?.inventory_posting_status === INVENTORY_POSTING_STATUS.POSTED
          ) {
            return { alreadyPosted: true, stockInwardId: freshReceipt.stock_inward_id };
          }

          const duplicateInward = await tx.stockInward.findFirst({
            where: { goods_receipt_note_id: receipt.id },
          });
          if (duplicateInward) {
            await tx.goodsReceiptNote.update({
              where: { id: receipt.id },
              data: {
                stock_inward_id: duplicateInward.id,
                inventory_posting_status: INVENTORY_POSTING_STATUS.POSTED,
                inventory_posted_at: duplicateInward.created_at || new Date(),
                inventory_error: null,
              },
            });
            return { alreadyPosted: true, stockInward: duplicateInward };
          }

          const inwardNumber = generateSeq('INW');
          const [stockInward] = await Promise.all([
            tx.stockInward.create({
              data: {
                inward_number: inwardNumber,
                warehouse_id: warehouse.id,
                vendor_id: receipt.vendor_id,
                purchase_order_id: receipt.purchase_order_id,
                goods_receipt_note_id: receipt.id,
                received_date: receipt.receipt_date || new Date(),
                status: 'CONFIRMED',
                received_condition: receipt.goods_condition || GOODS_CONDITION.GOOD_CONDITION,
                remarks: `Auto-posted from verified Receipt Document ${receipt.grn_number} (PO: ${receipt.purchase_order?.po_number || ''})`,
                document_url: receipt.attachment_url || null,
                created_by_id: user?.id || receipt.approved_by_id || receipt.created_by_id || null,
                verified_by_id: receipt.approved_by_id || user?.id || null,
                items: {
                  create: inwardLineItems.map((entry) => ({
                    item_id: entry.invItem.id,
                    quantity: entry.quantity,
                    unit_price: entry.unitPrice,
                    remarks: entry.grnItem.inspection_remarks || entry.grnItem.remarks || null,
                  })),
                },
              },
              select: { id: true, inward_number: true },
            }),
            ...inwardLineItems
              .filter((entry) => entry.grnItem.inventory_item_id !== entry.invItem.id)
              .map((entry) =>
                tx.goodsReceiptItem.update({
                  where: { id: entry.grnItem.id },
                  data: { inventory_item_id: entry.invItem.id },
                }),
              ),
          ]);

          const stockChanges = [];
          for (const entry of inwardLineItems) {
            const existingStock = await tx.warehouseStock.findUnique({
              where: {
                warehouse_id_item_id: {
                  warehouse_id: warehouse.id,
                  item_id: entry.invItem.id,
                },
              },
            });

            const prevTotal = existingStock ? toNum(existingStock.total_quantity) : 0;
            const prevAvail = existingStock ? toNum(existingStock.available_quantity) : 0;
            const prevDamaged = existingStock ? toNum(existingStock.damaged_quantity) : 0;
            const newTotal = roundQty(prevTotal + entry.quantity);
            const newAvail = roundQty(prevAvail + entry.quantity);
            const stockStatus = calculateStockStatus(
              newTotal,
              newAvail,
              entry.invItem.reorder_level,
              prevDamaged,
            );
            const movementNumber = generateSeq('MOV');

            await Promise.all([
              tx.warehouseStock.upsert({
                where: {
                  warehouse_id_item_id: {
                    warehouse_id: warehouse.id,
                    item_id: entry.invItem.id,
                  },
                },
                create: {
                  warehouse_id: warehouse.id,
                  item_id: entry.invItem.id,
                  total_quantity: newTotal,
                  available_quantity: newAvail,
                  reserved_quantity: 0,
                  in_transit_quantity: 0,
                  damaged_quantity: 0,
                  status: stockStatus,
                },
                update: {
                  total_quantity: newTotal,
                  available_quantity: newAvail,
                  status: stockStatus,
                },
              }),
              tx.stockMovement.create({
                data: {
                  movement_number: movementNumber,
                  movement_type: 'STOCK_INWARD',
                  warehouse_id: warehouse.id,
                  item_id: entry.invItem.id,
                  opening_stock: prevTotal,
                  quantity_in: entry.quantity,
                  quantity_out: 0,
                  closing_stock: newTotal,
                  reference_type: 'RECEIPT_DOCUMENT',
                  reference_id: receipt.id,
                  reference_number: inwardNumber,
                  transaction_date: receipt.receipt_date || new Date(),
                  remarks: `Receipt: ${receipt.grn_number} | PO: ${receipt.purchase_order?.po_number || '-'} | Vendor: ${receipt.vendor_name || receipt.vendor?.name || '-'}`,
                  performed_by_id: user?.id || receipt.approved_by_id || null,
                },
              }),
            ]);

            const fullQty = computeReceiptItemQuantities(entry.grnItem, {
              jsonMatch: Array.isArray(receipt.line_items)
                ? receipt.line_items.find(
                    (j) =>
                      (entry.grnItem.item_code && j.item_code === entry.grnItem.item_code) ||
                      j.item_name === entry.grnItem.item_name,
                  )
                : null,
              isPosted: true,
              stockChange: {
                itemId: entry.invItem.id,
                sku: entry.invItem.item_code || entry.grnItem.item_code || null,
                itemCode: entry.invItem.item_code || entry.grnItem.item_code || null,
                itemName: entry.invItem.item_name || entry.grnItem.item_name,
                previousStock: prevTotal,
                changeQuantity: entry.quantity,
                updatedStock: newTotal,
                movementNumber,
              },
            });
            stockChanges.push({
              ...fullQty,
              inwardQuantity: entry.quantity,
              acceptedQuantityPosted: entry.quantity,
            });
          }

          const postedAt = new Date();
          const postingMeta = this.buildReceiptAuditMeta(receipt, receipt.items, {
            warehouse,
            user,
            approver: receipt.approved_by || user,
            isPosted: true,
            stockChanges,
            extra: {
              status: 'POSTED',
              inventory_posting_status: INVENTORY_POSTING_STATUS.POSTED,
              postingTimestamp: postedAt.toISOString(),
              stockInwardId: stockInward.id,
              inwardNumber,
              referenceNumber: inwardNumber,
              linkedGrnNumber: receipt.grn_number,
              stockChanges,
              itemCount: (receipt.items || []).length,
            },
          });

          await Promise.all([
            tx.goodsReceiptNote.update({
              where: { id: receipt.id },
              data: {
                inventory_posting_status: INVENTORY_POSTING_STATUS.POSTED,
                inventory_posted_at: postedAt,
                stock_inward_id: stockInward.id,
                inventory_error: null,
              },
            }),
            this.writeAuditLog(tx, {
              entityType: 'receipt_document',
              entityId: receipt.id,
              action: 'inventory_posted',
              fromStatus: receipt.inventory_posting_status || INVENTORY_POSTING_STATUS.PENDING,
              toStatus: INVENTORY_POSTING_STATUS.POSTED,
              user,
              performedById: user?.id || receipt.approved_by_id,
              remarks: `Inventory posted to Warehouse ${warehouse.name} (${warehouse.code || ''}) via ${inwardNumber} for ${receipt.grn_number}.`,
              oldValue: {
                inventory_posting_status: receipt.inventory_posting_status || INVENTORY_POSTING_STATUS.PENDING,
                stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
              },
              newValue: postingMeta,
              req,
            }),
            this.writeAuditLog(tx, {
              entityType: 'stock_inward',
              entityId: stockInward.id,
              action: 'stock_inward_created',
              fromStatus: null,
              toStatus: 'CONFIRMED',
              user,
              performedById: user?.id || receipt.approved_by_id,
              remarks: `Stock Inward ${inwardNumber} created from ${receipt.grn_number} at Warehouse ${warehouse.name}.`,
              oldValue: {
                stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
              },
              newValue: postingMeta,
              req,
            }),
          ]);

          return { alreadyPosted: false, stockInward };
        },
        { maxWait: 10000, timeout: 30000 },
      );

      if (result.stockInward && !result.alreadyPosted) {
        await this.notifySafely({
          role: ROLES.SUPER_ADMIN,
          type: 'RECEIPT_INVENTORY_UPDATED',
          title: `Warehouse Inventory Updated: ${receipt.grn_number}`,
          message: `Accepted goods from ${receipt.grn_number} posted to ${receipt.warehouse?.name || 'Warehouse'} (${result.stockInward.inward_number}).`,
          entityId: receipt.id,
          referenceId: `inv-ok-${receipt.id}`,
        });
      }

      return { success: true, ...result };
    } catch (err) {
      const errorMessage = err?.message || 'Failed to post accepted goods to Warehouse inventory.';
      await prisma.goodsReceiptNote.update({
        where: { id: receipt.id },
        data: {
          inventory_posting_status: INVENTORY_POSTING_STATUS.FAILED,
          inventory_error: errorMessage,
          inventory_posted_at: null,
        },
      });
      await this.writeAuditLog(prisma, {
        entityId: receipt.id,
        action: 'inventory_posting_failed',
        fromStatus: receipt.inventory_posting_status || INVENTORY_POSTING_STATUS.PENDING,
        toStatus: INVENTORY_POSTING_STATUS.FAILED,
        user,
        remarks: `Inventory posting failed for ${receipt.grn_number}: ${errorMessage}`,
        newValue: this.buildReceiptAuditMeta(receipt, receipt.items, {
          user,
          extra: {
            inventory_posting_status: INVENTORY_POSTING_STATUS.FAILED,
            error: errorMessage,
          },
        }),
        req,
      });
      await this.notifySafely({
        role: ROLES.SUPER_ADMIN,
        type: 'RECEIPT_INVENTORY_FAILED',
        title: `Inventory Posting Failed: ${receipt.grn_number}`,
        message: `Automatic Warehouse stock posting failed for ${receipt.grn_number}: ${errorMessage}`,
        entityId: receipt.id,
        referenceId: `inv-fail-${Date.now()}`,
      });
      return { success: false, error: errorMessage };
    }
  }

  async retryInventoryPosting(id, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');

    const result = await this.executeInventoryPosting(id, user, req);
    if (result.success === false) {
      throw new ApiError(400, result.error || 'Inventory posting retry failed.');
    }
    return this.getReceiptById(id);
  }

  async rejectReceipt(id, payload, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    this.ensureVerifierAuthorization(receipt, user);

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!VERIFIABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(400, `Receipt Document in status "${currentStatus}" cannot be rejected.`);
    }

    const now = new Date();
    await prisma.$transaction(
      async (tx) => {
        await Promise.all([
          tx.goodsReceiptNote.update({
            where: { id },
            data: {
              status: RECEIPT_STATUS.REJECTED,
              rejected_by_id: user.id,
              rejected_at: now,
              rejection_reason: payload.reason,
              approval_remarks: payload.remarks || payload.reason,
              updated_by_id: user.id,
              inventory_posting_status: INVENTORY_POSTING_STATUS.NOT_APPLICABLE,
            },
          }),
          this.writeApprovalLog(tx, {
            entityId: id,
            action: 'REJECTED',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.REJECTED,
            performedById: user.id,
            remarks: payload.reason,
          }),
          this.writeAuditLog(tx, {
            entityId: id,
            action: 'receipt_rejected',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.REJECTED,
            user,
            remarks: `Receipt ${receipt.grn_number} rejected by ${actorDisplayName(user)} (${user.role}): ${payload.reason}`,
            oldValue: { status: currentStatus, grnNumber: receipt.grn_number },
            newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { approver: user, user, extra: { status: RECEIPT_STATUS.REJECTED, reason: payload.reason } }),
            req,
          }),
          this.writeAuditLog(tx, {
            entityId: id,
            action: 'goods_rejected',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.REJECTED,
            user,
            remarks: `Goods rejected on ${receipt.grn_number}: ${payload.reason}`,
            newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { approver: user, user, extra: { status: RECEIPT_STATUS.REJECTED, reason: payload.reason } }),
            req,
          }),
          this.resolvePendingVerificationNotifications(id, tx),
        ]);
      },
      { maxWait: 10000, timeout: 30000 },
    );

    await this.notifySafely({
      userId: receipt.submitted_by_id || receipt.created_by_id,
      type: 'RECEIPT_REJECTED',
      title: `Receipt Rejected: ${receipt.grn_number}`,
      message: `Receipt Document ${receipt.grn_number} was rejected. Reason: ${payload.reason}`,
      entityId: receipt.id,
      referenceId: `rejected-${receipt.id}`,
    });

    return this.getReceiptById(id);
  }

  async holdReceipt(id, payload, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    this.ensureVerifierAuthorization(receipt, user);

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!VERIFIABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(400, `Receipt Document in status "${currentStatus}" cannot be placed on hold.`);
    }

    const now = new Date();
    await prisma.$transaction(
      async (tx) => {
        await Promise.all([
          tx.goodsReceiptNote.update({
            where: { id },
            data: {
              status: RECEIPT_STATUS.ON_HOLD,
              reviewed_by_id: user.id,
              reviewed_at: now,
              approval_remarks: payload.remarks || payload.reason,
              updated_by_id: user.id,
            },
          }),
          this.writeApprovalLog(tx, {
            entityId: id,
            action: 'ON_HOLD',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.ON_HOLD,
            performedById: user.id,
            remarks: payload.reason,
          }),
          this.writeAuditLog(tx, {
            entityId: id,
            action: 'receipt_on_hold',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.ON_HOLD,
            user,
            remarks: `Receipt ${receipt.grn_number} placed on hold by ${actorDisplayName(user)} (${user.role}): ${payload.reason}`,
            oldValue: { status: currentStatus, grnNumber: receipt.grn_number },
            newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { approver: user, user, extra: { status: RECEIPT_STATUS.ON_HOLD, reason: payload.reason } }),
            req,
          }),
        ]);
      },
      { maxWait: 10000, timeout: 30000 },
    );

    await this.notifySafely({
      userId: receipt.submitted_by_id || receipt.created_by_id,
      type: 'RECEIPT_ON_HOLD',
      title: `Receipt On Hold: ${receipt.grn_number}`,
      message: `Receipt Document ${receipt.grn_number} was placed on hold: ${payload.reason}`,
      entityId: receipt.id,
      referenceId: `hold-${receipt.id}-${now.getTime()}`,
    });

    return this.getReceiptById(id);
  }

  async returnForCorrection(id, payload, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    this.ensureVerifierAuthorization(receipt, user);

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!VERIFIABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(400, `Receipt Document in status "${currentStatus}" cannot be returned.`);
    }

    await prisma.$transaction(
      async (tx) => {
        await Promise.all([
          tx.goodsReceiptNote.update({
            where: { id },
            data: {
              status: RECEIPT_STATUS.RETURNED_FOR_CORRECTION,
              reviewed_by_id: user.id,
              reviewed_at: new Date(),
              return_reason: payload.reason,
              approval_remarks: payload.remarks || payload.reason,
              updated_by_id: user.id,
            },
          }),
          this.writeApprovalLog(tx, {
            entityId: id,
            action: 'RETURNED_FOR_CORRECTION',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.RETURNED_FOR_CORRECTION,
            performedById: user.id,
            remarks: payload.reason,
          }),
          this.writeAuditLog(tx, {
            entityId: id,
            action: 'receipt_returned',
            fromStatus: currentStatus,
            toStatus: RECEIPT_STATUS.RETURNED_FOR_CORRECTION,
            user,
            remarks: `Receipt ${receipt.grn_number} returned for correction: ${payload.reason}`,
            oldValue: { status: currentStatus, grnNumber: receipt.grn_number },
            newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { approver: user, user, extra: { status: RECEIPT_STATUS.RETURNED_FOR_CORRECTION, reason: payload.reason } }),
            req,
          }),
          this.resolvePendingVerificationNotifications(id, tx),
        ]);
      },
      { maxWait: 10000, timeout: 30000 },
    );

    await this.notifySafely({
      userId: receipt.submitted_by_id || receipt.created_by_id,
      type: 'RECEIPT_RETURNED',
      title: `Receipt Returned for Correction: ${receipt.grn_number}`,
      message: `Receipt Document ${receipt.grn_number} was returned for correction: ${payload.reason}`,
      entityId: receipt.id,
      referenceId: `returned-${Date.now()}`,
    });

    return this.getReceiptById(id);
  }

  async cancelReceipt(id, payload = {}, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (
      [RECEIPT_STATUS.ACCEPTED, RECEIPT_STATUS.PARTIALLY_ACCEPTED, RECEIPT_STATUS.CANCELLED].includes(
        currentStatus,
      )
    ) {
      throw new ApiError(
        400,
        `Receipt Document in status "${currentStatus}" cannot be cancelled.`,
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          status: RECEIPT_STATUS.CANCELLED,
          updated_by_id: user?.id || null,
          remarks: payload.reason
            ? `${receipt.remarks ? `${receipt.remarks}\n` : ''}Cancelled: ${payload.reason}`
            : receipt.remarks,
          inventory_posting_status: INVENTORY_POSTING_STATUS.NOT_APPLICABLE,
        },
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: 'CANCELLED',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.CANCELLED,
        performedById: user?.id,
        remarks: payload.reason || 'Cancelled.',
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: 'receipt_cancelled',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.CANCELLED,
        user,
        remarks: `Receipt ${receipt.grn_number} cancelled${payload.reason ? `: ${payload.reason}` : '.'}`,
        oldValue: { status: currentStatus, grnNumber: receipt.grn_number },
        newValue: this.buildReceiptAuditMeta(receipt, receipt.items, { user, extra: { status: RECEIPT_STATUS.CANCELLED, reason: payload.reason || null } }),
        req,
      });

      await this.resolvePendingVerificationNotifications(id, tx);
    });

    return this.getReceiptById(id);
  }

  async getInvoiceComparisonSummary(receiptId) {
    const receipt = await receiptDocumentRepository.findById(receiptId);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');

    const status = normalizeReceiptStatus(receipt.status);
    const warnings = [];

    if (
      status !== RECEIPT_STATUS.ACCEPTED &&
      status !== RECEIPT_STATUS.PARTIALLY_ACCEPTED
    ) {
      warnings.push({
        code: 'UNVERIFIED_RECEIPT',
        severity: 'warning',
        message: `Receipt ${receipt.grn_number} is currently "${status}" and has not been verified/accepted yet. Invoices should not be auto-approved.`,
      });
    } else if (status === RECEIPT_STATUS.PARTIALLY_ACCEPTED) {
      warnings.push({
        code: 'PARTIAL_DELIVERY',
        severity: 'warning',
        message: `Receipt ${receipt.grn_number} is Partially Accepted. Verify invoiced quantities match accepted goods only.`,
      });
    }

    const invoices = await prisma.invoice.findMany({
      where: { purchase_order_id: receipt.purchase_order_id, deleted_at: null },
      select: {
        id: true,
        invoice_number: true,
        amount: true,
        invoice_total: true,
        status: true,
        three_way_match_status: true,
        line_items: true,
        invoice_date: true,
      },
      orderBy: { created_at: 'desc' },
    });

    const totalAcceptedQty = (receipt.items || []).reduce(
      (s, i) => s + toNum(i.accepted_quantity),
      0,
    );
    const acceptedByItem = new Map(
      (receipt.items || []).map((i) => [normalizeItemKey(i), toNum(i.accepted_quantity)]),
    );

    const comparedInvoices = invoices.map((inv) => {
      let lineItems = inv.line_items;
      if (typeof lineItems === 'string') {
        try {
          lineItems = JSON.parse(lineItems);
        } catch {
          lineItems = [];
        }
      }
      const invItems = Array.isArray(lineItems) ? lineItems : [];
      const itemWarnings = [];
      for (const li of invItems) {
        const key = normalizeItemKey(li);
        const invQty = toNum(li.quantity ?? li.qty, 0);
        const acceptedQty = acceptedByItem.get(key) ?? null;
        if (acceptedQty !== null && invQty > acceptedQty + 0.001) {
          itemWarnings.push({
            item_name: li.item_name || li.name || li.description,
            invoiced_quantity: invQty,
            accepted_quantity: acceptedQty,
            message: `Invoiced qty (${invQty}) exceeds accepted receipt qty (${acceptedQty}).`,
          });
        }
      }

      const invTotal = toNum(inv.invoice_total || inv.amount);
      const receiptAcceptedTotal = toNum(receipt.total_amount);
      const amountExceedsReceipt =
        receiptAcceptedTotal > 0 && invTotal > receiptAcceptedTotal + 1;

      if (itemWarnings.length > 0 || amountExceedsReceipt) {
        warnings.push({
          code: 'INVOICE_EXCEEDS_ACCEPTED',
          severity: 'error',
          invoiceId: inv.id,
          invoiceNumber: inv.invoice_number,
          message: `Invoice ${inv.invoice_number} exceeds accepted quantities or accepted receipt value.`,
        });
      }

      return {
        ...inv,
        invoice_total: invTotal,
        itemWarnings,
        amountExceedsReceipt,
      };
    });

    return {
      receiptId: receipt.id,
      grnNumber: receipt.grn_number,
      receiptStatus: status,
      poNumber: receipt.purchase_order?.po_number || null,
      totalAcceptedQuantity: roundQty(totalAcceptedQty),
      acceptedAmount: toNum(receipt.total_amount),
      invoices: comparedInvoices,
      warnings,
      autoApproveAllowed: false,
    };
  }
}

export default new ReceiptDocumentService();
