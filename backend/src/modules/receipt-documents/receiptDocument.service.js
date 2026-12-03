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
  serializeReceipt(receipt) {
    if (!receipt) return null;
    const items = Array.isArray(receipt.items) ? receipt.items : [];
    const normalizedStatus = normalizeReceiptStatus(receipt.status);
    const totalOrdered = roundQty(items.reduce((acc, i) => acc + toNum(i.ordered_quantity), 0));
    const totalReceived = roundQty(items.reduce((acc, i) => acc + toNum(i.received_quantity), 0));
    const totalAccepted = roundQty(items.reduce((acc, i) => acc + toNum(i.accepted_quantity), 0));
    const totalRejected = roundQty(items.reduce((acc, i) => acc + toNum(i.rejected_quantity), 0));
    const totalPending = roundQty(items.reduce((acc, i) => acc + toNum(i.pending_quantity), 0));

    return {
      ...receipt,
      receipt_number: receipt.grn_number,
      status: normalizedStatus,
      department: receipt.department || receipt.purchase_order?.department || null,
      requested_by: receipt.requested_by || receipt.purchase_order?.requester || receipt.purchase_order?.buyer || null,
      created_by_name: userDisplayName(receipt.created_by) || receipt.receiver_name || receipt.received_by || 'System',
      approved_by_name: userDisplayName(receipt.approved_by),
      assigned_approver_name: userDisplayName(receipt.assigned_approver),
      totals: {
        totalItems: items.length,
        totalOrderedQuantity: totalOrdered,
        totalReceivedQuantity: totalReceived,
        totalAcceptedQuantity: totalAccepted,
        totalRejectedQuantity: totalRejected,
        totalPendingQuantity: totalPending,
      },
    };
  }

  async writeAuditLog(tx, { entityId, action, performedById, remarks, oldValue, newValue, ipAddress }) {
    try {
      await tx.auditLog.create({
        data: {
          entity_type: 'receipt_document',
          entity_id: entityId,
          action,
          performed_by_id: performedById || null,
          remarks: remarks || null,
          old_value: oldValue ?? undefined,
          new_value: newValue ?? undefined,
          ip_address: ipAddress || null,
        },
      });
    } catch {
      // Audit failures must not crash read/non-critical flows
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

  async notifySafely({ userId, role, type, title, message, entityId, referenceId }) {
    try {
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
    if (payload.warehouseId) {
      warehouse = await prisma.warehouse.findUnique({ where: { id: payload.warehouseId } });
      if (!warehouse) throw new ApiError(404, 'Selected receiving Warehouse does not exist.');
      if (warehouse.status !== 'ACTIVE') {
        throw new ApiError(400, `Warehouse ${warehouse.name} is inactive and cannot receive goods.`);
      }
    } else if (isSubmitting) {
      throw new ApiError(400, 'Receiving Warehouse is required before submitting Receipt Document.');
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
      const rejectedQty = roundQty(rawItem.rejected_quantity);
      const condition = rawItem.item_condition || GOODS_CONDITION.GOOD_CONDITION;

      if (receivedQty < 0 || acceptedQty < 0 || rejectedQty < 0) {
        throw new ApiError(400, `Quantities for "${rawItem.item_name}" cannot be negative.`);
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

  async getFilterOptions() {
    const [vendors, warehouses, departmentsRows] = await Promise.all([
      prisma.vendor.findMany({
        where: { deleted_at: null },
        select: { id: true, name: true, vendor_code: true },
        orderBy: { name: 'asc' },
      }),
      prisma.warehouse.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, code: true, name: true },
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

    const created = await prisma.$transaction(async (tx) => {
      const receiptNumber = await receiptDocumentRepository.generateReceiptNumber(tx);
      const now = new Date();
      const routingAmount = totalAmount > 0 ? totalAmount : toNum(po.amount);
      const requiredApprovalRole = getRequiredPaymentApprovalRole(routingAmount, po.currency);
      const assignedApprover = await findEligibleApprover(requiredApprovalRole, tx);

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
            create: preparedItems,
          },
        },
        include: RECEIPT_DETAIL_INCLUDE,
      });

      await this.writeAuditLog(tx, {
        entityId: createdNote.id,
        action: 'receipt_created',
        performedById: user?.id,
        remarks: `Created Receipt Document ${receiptNumber} for PO ${po.po_number}.`,
        newValue: { status: initialStatus, itemCount: preparedItems.length, warehouseId: warehouse?.id },
        ipAddress: req?.ip,
      });

      if (payload.submitImmediately) {
        await this.writeApprovalLog(tx, {
          entityId: createdNote.id,
          action: 'SUBMITTED_FOR_VERIFICATION',
          fromStatus: RECEIPT_STATUS.DRAFT,
          toStatus: RECEIPT_STATUS.PENDING_VERIFICATION,
          performedById: user?.id,
          remarks: payload.remarks || `Submitted for ${requiredApprovalRole} verification.`,
        });
        await this.writeAuditLog(tx, {
          entityId: createdNote.id,
          action: 'receipt_submitted',
          performedById: user?.id,
          remarks: `Submitted Receipt Document ${receiptNumber} to ${requiredApprovalRole}.`,
          ipAddress: req?.ip,
        });
      }

      return { createdNote, assignedApprover, requiredApprovalRole };
    });

    if (payload.submitImmediately) {
      await this.notifySafely({
        userId: created.assignedApprover?.id,
        role: created.requiredApprovalRole,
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

    const updated = await prisma.$transaction(async (tx) => {
      if (updateItemsData) {
        await tx.goodsReceiptItem.deleteMany({ where: { goods_receipt_note_id: id } });
      }

      const nextNote = await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          warehouse_id: warehouseIdToSave || null,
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
                items: { create: updateItemsData },
              }
            : {}),
        },
        include: RECEIPT_DETAIL_INCLUDE,
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: updateItemsData ? 'quantities_updated' : 'receipt_updated',
        performedById: user?.id,
        remarks: `Updated Receipt Document ${existing.grn_number}.`,
        ipAddress: req?.ip,
      });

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
        performedById: user?.id,
        remarks: `Uploaded ${created.length} file(s) under category ${category}.`,
        newValue: created.map((a) => ({ id: a.id, category: a.category, name: a.original_file_name })),
        ipAddress: req?.ip,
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

    const routingAmount =
      toNum(receipt.total_amount) > 0
        ? toNum(receipt.total_amount)
        : toNum(receipt.purchase_order?.amount);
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
        performedById: user?.id,
        remarks: `Receipt Document ${receipt.grn_number} submitted for verification (${requiredApprovalRole}).`,
        oldValue: { status: currentStatus },
        newValue: { status: RECEIPT_STATUS.PENDING_VERIFICATION, requiredApprovalRole },
        ipAddress: req?.ip,
      });
    });

    await this.notifySafely({
      userId: assignedApprover?.id,
      role: requiredApprovalRole,
      type: 'RECEIPT_SUBMITTED',
      title: `Receipt Verification Required: ${receipt.grn_number}`,
      message: `${receipt.grn_number} for PO ${receipt.purchase_order?.po_number || ''} is awaiting your verification.`,
      entityId: receipt.id,
      referenceId: `submitted-${now.getTime()}`,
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

    if (receipt.required_approval_role && receipt.required_approval_role !== user.role) {
      throw new ApiError(
        403,
        `This Receipt Document requires verification by ${receipt.required_approval_role}.`,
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
      const rejected = override
        ? roundQty(override.rejected_quantity)
        : toNum(item.rejected_quantity);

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
        item_name: item.item_name,
        item_code: item.item_code,
        accepted_quantity: accepted,
        rejected_quantity: rejected,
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

    await prisma.$transaction(async (tx) => {
      for (const u of itemUpdates) {
        await tx.goodsReceiptItem.update({
          where: { id: u.id },
          data: {
            accepted_quantity: u.accepted_quantity,
            rejected_quantity: u.rejected_quantity,
            pending_quantity: u.pending_quantity,
            item_condition: u.item_condition,
            inspection_remarks: u.inspection_remarks,
            line_total: u.line_total,
          },
        });
      }

      await tx.goodsReceiptNote.update({
        where: { id },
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
        },
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: targetStatus,
        fromStatus: currentStatus,
        toStatus: targetStatus,
        performedById: user.id,
        remarks:
          payload.remarks ||
          `Verified with ${totalAccepted} accepted and ${totalRejected} rejected unit(s).`,
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: 'receipt_approved',
        performedById: user.id,
        remarks: `Receipt ${receipt.grn_number} ${targetStatus} (Accepted: ${totalAccepted}, Rejected: ${totalRejected}).`,
        oldValue: { status: currentStatus },
        newValue: { status: targetStatus, totalAccepted, totalRejected },
        ipAddress: req?.ip,
      });
    });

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

      const result = await prisma.$transaction(async (tx) => {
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

        const acceptedItems = (receipt.items || []).filter(
          (i) => toNum(i.accepted_quantity) > 0,
        );

        if (acceptedItems.length === 0) {
          await tx.goodsReceiptNote.update({
            where: { id: receipt.id },
            data: {
              inventory_posting_status: INVENTORY_POSTING_STATUS.NOT_APPLICABLE,
              inventory_error: null,
            },
          });
          return { skipped: true };
        }

        if (!receipt.warehouse_id) {
          throw new Error('Receiving Warehouse is missing on Receipt Document.');
        }

        const warehouse = await tx.warehouse.findUnique({
          where: { id: receipt.warehouse_id },
        });
        if (!warehouse || warehouse.status !== 'ACTIVE') {
          throw new Error('Selected Warehouse is inactive or does not exist.');
        }

        const inwardLineItems = [];
        for (const item of acceptedItems) {
          let invItem = null;
          if (item.inventory_item_id) {
            invItem = await tx.inventoryItem.findUnique({
              where: { id: item.inventory_item_id },
            });
          }
          if (!invItem && item.item_code) {
            invItem = await tx.inventoryItem.findFirst({
              where: { item_code: { equals: item.item_code, mode: 'insensitive' } },
            });
          }
          if (!invItem) {
            invItem = await tx.inventoryItem.findFirst({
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
            invItem = await tx.inventoryItem.create({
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

          await tx.goodsReceiptItem.update({
            where: { id: item.id },
            data: { inventory_item_id: invItem.id },
          });

          inwardLineItems.push({
            grnItem: item,
            invItem,
            quantity: roundQty(item.accepted_quantity),
            unitPrice: toNum(item.unit_price),
          });
        }

        const inwardNumber = generateSeq('INW');
        const stockInward = await tx.stockInward.create({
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
          include: { items: true },
        });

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

          await tx.warehouseStock.upsert({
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
          });

          await tx.stockMovement.create({
            data: {
              movement_number: generateSeq('MOV'),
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
          });
        }

        const postedAt = new Date();
        await tx.goodsReceiptNote.update({
          where: { id: receipt.id },
          data: {
            inventory_posting_status: INVENTORY_POSTING_STATUS.POSTED,
            inventory_posted_at: postedAt,
            stock_inward_id: stockInward.id,
            inventory_error: null,
          },
        });

        await this.writeAuditLog(tx, {
          entityId: receipt.id,
          action: 'inventory_updated',
          performedById: user?.id || receipt.approved_by_id,
          remarks: `Posted accepted quantities to Warehouse ${warehouse.name} via ${inwardNumber}.`,
          newValue: {
            stockInwardId: stockInward.id,
            inwardNumber,
            warehouseId: warehouse.id,
            itemCount: inwardLineItems.length,
          },
          ipAddress: req?.ip,
        });

        return { alreadyPosted: false, stockInward };
      });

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
        performedById: user?.id,
        remarks: `Inventory posting failed for ${receipt.grn_number}: ${errorMessage}`,
        ipAddress: req?.ip,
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
    await prisma.$transaction(async (tx) => {
      await tx.goodsReceiptNote.update({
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
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: 'REJECTED',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.REJECTED,
        performedById: user.id,
        remarks: payload.reason,
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: 'receipt_rejected',
        performedById: user.id,
        remarks: `Receipt ${receipt.grn_number} rejected: ${payload.reason}`,
        oldValue: { status: currentStatus },
        newValue: { status: RECEIPT_STATUS.REJECTED, reason: payload.reason },
        ipAddress: req?.ip,
      });
    });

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

  async returnForCorrection(id, payload, user, req) {
    const receipt = await receiptDocumentRepository.findById(id);
    if (!receipt) throw new ApiError(404, 'Receipt Document not found.');
    this.ensureVerifierAuthorization(receipt, user);

    const currentStatus = normalizeReceiptStatus(receipt.status);
    if (!VERIFIABLE_RECEIPT_STATUSES.map((s) => String(s).toUpperCase()).includes(currentStatus)) {
      throw new ApiError(400, `Receipt Document in status "${currentStatus}" cannot be returned.`);
    }

    await prisma.$transaction(async (tx) => {
      await tx.goodsReceiptNote.update({
        where: { id },
        data: {
          status: RECEIPT_STATUS.RETURNED_FOR_CORRECTION,
          reviewed_by_id: user.id,
          reviewed_at: new Date(),
          return_reason: payload.reason,
          approval_remarks: payload.remarks || payload.reason,
          updated_by_id: user.id,
        },
      });

      await this.writeApprovalLog(tx, {
        entityId: id,
        action: 'RETURNED_FOR_CORRECTION',
        fromStatus: currentStatus,
        toStatus: RECEIPT_STATUS.RETURNED_FOR_CORRECTION,
        performedById: user.id,
        remarks: payload.reason,
      });

      await this.writeAuditLog(tx, {
        entityId: id,
        action: 'receipt_returned',
        performedById: user.id,
        remarks: `Receipt ${receipt.grn_number} returned for correction: ${payload.reason}`,
        oldValue: { status: currentStatus },
        newValue: { status: RECEIPT_STATUS.RETURNED_FOR_CORRECTION, reason: payload.reason },
        ipAddress: req?.ip,
      });
    });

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
        performedById: user?.id,
        remarks: `Receipt ${receipt.grn_number} cancelled.`,
        ipAddress: req?.ip,
      });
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
