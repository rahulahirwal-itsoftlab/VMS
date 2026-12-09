import { actorDisplayName } from '../../utils/audit-helper.js';
import {
  computeReceiptItemQuantities,
  computeReceiptTotals,
} from '../../utils/receipt-audit-quantities.js';

const normalizeKey = (it) =>
  `${String(it?.item_code || it?.sku || it?.itemCode || '').trim().toLowerCase()}::${String(
    it?.item_name || it?.itemName || it?.name || '',
  )
    .trim()
    .toLowerCase()}`;

/**
 * Safely and idempotently backfills missing GRN / Inventory AuditLog events
 * from actual persisted database records without modifying existing rows or fabricating timestamps.
 */
export const backfillMissingReceiptAuditLogs = async (client) => {
  const grns = await client.goodsReceiptNote.findMany({
    where: { deleted_at: null },
    include: {
      purchase_order: { select: { id: true, po_number: true, order_date: true, status: true, vendor_id: true } },
      vendor: { select: { id: true, name: true, vendor_code: true } },
      warehouse: { select: { id: true, name: true, code: true } },
      items: { orderBy: { created_at: 'asc' } },
      attachments: { orderBy: { uploaded_at: 'asc' } },
      created_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      submitted_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      approved_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      stock_inwards: {
        orderBy: { created_at: 'desc' },
        take: 1,
        include: {
          warehouse: { select: { id: true, name: true, code: true } },
          created_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      },
    },
    orderBy: { created_at: 'asc' },
  });

  const summary = { inspectedGrns: grns.length, insertedCount: 0, details: [] };

  for (const grn of grns) {
    const inward = grn.stock_inwards?.[0] || null;
    const movements = await client.stockMovement.findMany({
      where: {
        OR: [
          { reference_id: grn.id },
          ...(inward?.id ? [{ reference_id: inward.id }] : []),
          ...(inward?.inward_number ? [{ reference_number: inward.inward_number }] : []),
        ],
      },
      include: { item: { select: { id: true, item_code: true, item_name: true } } },
      orderBy: { created_at: 'asc' },
    });

    const existingLogs = await client.auditLog.findMany({
      where: {
        OR: [
          { entity_id: grn.id },
          ...(inward?.id ? [{ entity_id: inward.id }] : []),
        ],
      },
      select: { id: true, entity_type: true, entity_id: true, action: true },
    });

    const hasReceiptAction = (actions) =>
      existingLogs.some(
        (l) => l.entity_id === grn.id && actions.includes(String(l.action || '').toLowerCase()),
      );
    const hasInwardAction = (action) =>
      inward?.id &&
      existingLogs.some(
        (l) => l.entity_id === inward.id && String(l.action || '').toLowerCase() === action,
      );

    const movementByKey = new Map();
    const stockChanges = movements.map((mv) => {
      const sc = {
        itemId: mv.item_id,
        sku: mv.item?.item_code || null,
        itemCode: mv.item?.item_code || null,
        itemName: mv.item?.item_name || 'Item',
        previousStock: Number(mv.opening_stock ?? 0),
        changeQuantity: Number(mv.quantity_in ?? 0),
        acceptedQuantityPosted: Number(mv.quantity_in ?? 0),
        updatedStock: Number(mv.closing_stock ?? 0),
        movementNumber: mv.movement_number,
      };
      movementByKey.set(normalizeKey(sc), sc);
      return sc;
    });

    const jsonLineItems = Array.isArray(grn.line_items) ? grn.line_items : [];
    const isPosted = String(grn.inventory_posting_status || '').toUpperCase() === 'POSTED';
    const items = (grn.items || []).map((it, idx) => {
      const jsonMatch =
        jsonLineItems.find(
          (j) =>
            (it.item_code && j.item_code === it.item_code) ||
            (it.item_name && j.item_name === it.item_name),
        ) || jsonLineItems[idx];
      return computeReceiptItemQuantities(it, {
        jsonMatch,
        isPosted,
        stockChange: movementByKey.get(normalizeKey(it)) || null,
      });
    });

    const totals = computeReceiptTotals(items);
    const primary = items[0] || null;
    const itemSummary =
      items.length === 0
        ? null
        : items.length === 1
          ? primary.sku
            ? `${primary.itemName} (${primary.sku})`
            : primary.itemName
          : `${primary.itemName} (+${items.length - 1} more)`;

    const attachments = (grn.attachments || []).map((att) => ({
      id: att.id,
      category: att.category,
      fileName: att.original_file_name || att.file_name,
      mimeType: att.mime_type,
      url: `/api/v1/receipt-documents/${grn.id}/attachments/${att.id}`,
    }));

    const buildPayload = ({ actorUser = null, approverUser = null, extra = {} } = {}) => ({
      referenceNumber: grn.grn_number,
      grnNumber: grn.grn_number,
      grnId: grn.id,
      receiptDate: grn.receipt_date || grn.created_at,
      poNumber: grn.purchase_order?.po_number || null,
      purchaseOrderId: grn.purchase_order_id,
      poDate: grn.purchase_order?.order_date || null,
      poStatus: grn.purchase_order?.status || null,
      vendorId: grn.vendor_id,
      vendorName: grn.vendor_name || grn.vendor?.name || null,
      vendorCode: grn.vendor?.vendor_code || null,
      warehouseId: grn.warehouse_id,
      warehouseName: grn.warehouse?.name || null,
      warehouseCode: grn.warehouse?.code || null,
      deliveryChallanNo: grn.delivery_challan_no || null,
      vendorInvoiceNo: grn.vendor_invoice_no || null,
      receivedBy: grn.received_by || grn.receiver_name || null,
      goodsCondition: grn.goods_condition,
      inspectionRemarks: grn.approval_remarks || grn.remarks || null,
      actorName: actorUser ? actorDisplayName(actorUser) : grn.received_by || 'System',
      actorRole: actorUser?.role || null,
      submittedByName: grn.submitted_by ? actorDisplayName(grn.submitted_by) : null,
      submittedAt: grn.submitted_at || null,
      approverName: approverUser ? actorDisplayName(approverUser) : null,
      approverRole: approverUser?.role || grn.required_approval_role || null,
      approvedAt: grn.approved_at || null,
      itemName: primary?.itemName || null,
      sku: primary?.sku || null,
      itemSummary,
      ...totals,
      items,
      ...(stockChanges.length ? { stockChanges, stockMovementNumbers: stockChanges.map((s) => s.movementNumber).filter(Boolean) } : {}),
      ...(inward ? { stockInwardId: inward.id, inwardNumber: inward.inward_number } : {}),
      ...(attachments.length ? { attachments } : {}),
      backfilledFromPersistedRecords: true,
      ...extra,
    });

    const toInsert = [];
    const statusUpper = String(grn.status || '').toUpperCase();
    const isFinalDecision = ['ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED'].includes(statusUpper);
    const isApproved = ['ACCEPTED', 'PARTIALLY_ACCEPTED'].includes(statusUpper);

    if (!hasReceiptAction(['receipt_created'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'receipt_created',
        from_status: null,
        to_status: 'DRAFT',
        performed_by_id: grn.created_by_id || null,
        remarks: `Created Receipt Document ${grn.grn_number} for PO ${grn.purchase_order?.po_number || ''}.`,
        new_value: buildPayload({ actorUser: grn.created_by, extra: { status: 'DRAFT' } }),
        created_at: grn.created_at,
      });
    }

    if (totals.totalCurrentReceivedQuantity > 0 && !hasReceiptAction(['goods_received'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_received',
        from_status: null,
        to_status: statusUpper === 'DRAFT' ? 'DRAFT' : 'PENDING_VERIFICATION',
        performed_by_id: grn.created_by_id || null,
        remarks: `Goods received against ${grn.grn_number} (${grn.purchase_order?.po_number || ''}): ${totals.totalCurrentReceivedQuantity} unit(s) at ${grn.warehouse?.name || 'Warehouse'}.`,
        new_value: buildPayload({ actorUser: grn.created_by, extra: { status: grn.status } }),
        created_at: grn.receipt_date || grn.created_at,
      });
    }

    if (grn.submitted_at && !hasReceiptAction(['receipt_submitted'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'receipt_submitted',
        from_status: 'DRAFT',
        to_status: 'PENDING_VERIFICATION',
        performed_by_id: grn.submitted_by_id || grn.created_by_id || null,
        remarks: `Receipt Document ${grn.grn_number} submitted for verification (${grn.required_approval_role || 'TEAM_LEAD'}).`,
        old_value: { status: 'DRAFT', grnNumber: grn.grn_number },
        new_value: buildPayload({
          actorUser: grn.submitted_by || grn.created_by,
          extra: { status: 'PENDING_VERIFICATION', requiredApprovalRole: grn.required_approval_role },
        }),
        created_at: grn.submitted_at,
      });
    }

    if (totals.totalShortQuantity > 0 && !hasReceiptAction(['goods_short_supplied'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_short_supplied',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || grn.submitted_by_id || grn.created_by_id || null,
        remarks: `Short supply on ${grn.grn_number}: Ordered ${totals.totalOrderedQuantity}, Received ${totals.totalReceivedQuantity}, Short ${totals.totalShortQuantity}.`,
        new_value: buildPayload({
          actorUser: grn.approved_by || grn.submitted_by || grn.created_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.submitted_at || grn.created_at,
      });
    }

    if (totals.totalDamagedQuantity > 0 && !hasReceiptAction(['goods_damaged'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_damaged',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || grn.created_by_id || null,
        remarks: `Recorded ${totals.totalDamagedQuantity} damaged unit(s) on ${grn.grn_number}.`,
        new_value: buildPayload({
          actorUser: grn.approved_by || grn.created_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.created_at,
      });
    }

    if (totals.totalDefectiveQuantity > 0 && !hasReceiptAction(['goods_defective'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_defective',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || grn.created_by_id || null,
        remarks: `Recorded ${totals.totalDefectiveQuantity} defective unit(s) on ${grn.grn_number}.`,
        new_value: buildPayload({
          actorUser: grn.approved_by || grn.created_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.created_at,
      });
    }

    if (isFinalDecision && !hasReceiptAction(['goods_inspected', 'inspection_completed'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_inspected',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || grn.reviewed_by_id || null,
        remarks: `Goods inspected for ${grn.grn_number} (${grn.goods_condition}): Accepted ${totals.totalAcceptedQuantity}, Rejected ${totals.totalRejectedQuantity}, Damaged ${totals.totalDamagedQuantity}, Short ${totals.totalShortQuantity}.`,
        new_value: buildPayload({
          actorUser: grn.approved_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.reviewed_at || grn.updated_at || grn.created_at,
      });
    }

    if (isApproved && totals.totalAcceptedQuantity > 0 && !hasReceiptAction(['goods_accepted'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_accepted',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || null,
        remarks: `Accepted ${totals.totalAcceptedQuantity} good unit(s) on ${grn.grn_number} (PO ${grn.purchase_order?.po_number || ''}).`,
        new_value: buildPayload({
          actorUser: grn.approved_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.updated_at || grn.created_at,
      });
    }

    if (totals.totalRejectedQuantity > 0 && !hasReceiptAction(['goods_rejected'])) {
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'goods_rejected',
        from_status: 'PENDING_VERIFICATION',
        to_status: grn.status,
        performed_by_id: grn.approved_by_id || null,
        remarks: `Rejected ${totals.totalRejectedQuantity} unit(s) during inspection of ${grn.grn_number}.`,
        new_value: buildPayload({
          actorUser: grn.approved_by,
          approverUser: grn.approved_by,
          extra: { status: grn.status },
        }),
        created_at: grn.approved_at || grn.updated_at || grn.created_at,
      });
    }

    if (isPosted && inward && !hasReceiptAction(['inventory_posted'])) {
      const postedTime = grn.inventory_posted_at || inward.created_at;
      const postActor = inward.created_by || grn.approved_by;
      toInsert.push({
        entity_type: 'receipt_document',
        entity_id: grn.id,
        action: 'inventory_posted',
        from_status: 'PENDING',
        to_status: 'POSTED',
        performed_by_id: postActor?.id || null,
        remarks: `Inventory posted to Warehouse ${grn.warehouse?.name || ''} via ${inward.inward_number} for ${grn.grn_number}.`,
        new_value: buildPayload({
          actorUser: postActor,
          approverUser: grn.approved_by,
          extra: {
            status: 'POSTED',
            inventory_posting_status: 'POSTED',
            postingTimestamp: postedTime ? new Date(postedTime).toISOString() : null,
            referenceNumber: inward.inward_number,
            linkedGrnNumber: grn.grn_number,
          },
        }),
        created_at: postedTime,
      });
    }

    if (inward && !hasInwardAction('stock_inward_created')) {
      const inwardTime = inward.created_at || grn.inventory_posted_at;
      const postActor = inward.created_by || grn.approved_by;
      toInsert.push({
        entity_type: 'stock_inward',
        entity_id: inward.id,
        action: 'stock_inward_created',
        from_status: null,
        to_status: inward.status || 'CONFIRMED',
        performed_by_id: postActor?.id || null,
        remarks: `Stock Inward ${inward.inward_number} created from ${grn.grn_number} at Warehouse ${inward.warehouse?.name || grn.warehouse?.name || ''}.`,
        new_value: buildPayload({
          actorUser: postActor,
          approverUser: grn.approved_by,
          extra: {
            status: inward.status || 'CONFIRMED',
            postingTimestamp: inwardTime ? new Date(inwardTime).toISOString() : null,
            referenceNumber: inward.inward_number,
            linkedGrnNumber: grn.grn_number,
          },
        }),
        created_at: inwardTime,
      });
    }

    if (toInsert.length > 0) {
      await client.auditLog.createMany({ data: toInsert });
      summary.insertedCount += toInsert.length;
      summary.details.push({
        grnNumber: grn.grn_number,
        insertedActions: toInsert.map((r) => `${r.entity_type}:${r.action}`),
      });
    }
  }

  return summary;
};
