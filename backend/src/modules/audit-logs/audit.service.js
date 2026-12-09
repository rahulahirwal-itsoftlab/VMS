import ApiError from '../../utils/ApiError.js';
import auditRepository from './audit.repository.js';
import prisma from '../../config/prisma.js';
import { ROLES } from '../../zodSchema/index.js';
import { actorDisplayName } from '../../utils/audit-helper.js';
import {
  computeReceiptItemQuantities,
  computeReceiptTotals,
  roundQty,
  toQty,
} from '../../utils/receipt-audit-quantities.js';

const FINANCE_HEAD_MANAGED_ROLES = [ROLES.MANAGER, ROLES.TEAM_LEAD, ROLES.CASE_MANAGER];
const SAFE_VALUE_BLOCKLIST = new Set([
  'password',
  'password_hash',
  'refresh_token',
  'access_token',
  'temporary_password',
  'token',
  'authorization',
  'cookie',
  'bank_account_no',
  'account_number',
  'ifsc',
  'otp',
  'secret',
]);

const RECEIPT_LIKE_ENTITY_TYPES = new Set(['receipt_document', 'stock_inward']);
const LOGIN_NOISE_ACTIONS = ['login_success', 'login_failed', 'logout'];

const DEFAULT_ENTITY_TYPES = [
  'receipt_document',
  'stock_inward',
  'stock_outward',
  'stock_transfer',
  'stock_adjustment',
  'warehouse',
  'inventory_item',
  'purchase_order',
  'product_request',
  'quotation_comparison',
  'vendor',
  'invoice',
  'three_way_match',
  'payment_approval',
  'payment',
  'user',
];

const DEFAULT_ACTIONS = [
  'receipt_created',
  'receipt_submitted',
  'goods_received',
  'goods_inspected',
  'goods_accepted',
  'goods_rejected',
  'goods_damaged',
  'goods_defective',
  'goods_short_supplied',
  'receipt_approved',
  'receipt_rejected',
  'receipt_on_hold',
  'receipt_returned',
  'receipt_cancelled',
  'inventory_posted',
  'inventory_posting_failed',
  'stock_inward_created',
  'stock_outward_created',
  'stock_transfer_requested',
  'stock_transfer_approved',
  'stock_transfer_rejected',
  'stock_transfer_dispatched',
  'stock_transfer_received',
  'stock_transfer_cancelled',
  'stock_adjustment_requested',
  'stock_adjustment_approved',
  'stock_adjustment_rejected',
  'warehouse_created',
  'warehouse_updated',
  'item_created',
  'item_updated',
  'vendor_created',
  'vendor_updated',
  'vendor_approve',
  'vendor_reject',
  'vendor_on_hold',
  'vendor_block',
  'created',
  'approved',
  'rejected',
  'on_hold',
  'comparison_created',
  'vendor_recommended',
  'comparison_submitted',
  'comparison_approved',
  'po_created',
  'matching_completed',
  'mismatch_detected',
  'payment_approval_approved',
  'payment_approval_rejected',
  'payment_failed',
];

const ACTION_ALIAS_GROUPS = {
  goods_inspected: ['goods_inspected', 'inspection_completed'],
  inspection_completed: ['goods_inspected', 'inspection_completed'],
  inventory_posted: ['inventory_posted', 'inventory_updated'],
  inventory_updated: ['inventory_posted', 'inventory_updated'],
};

const sanitizeAuditValue = (value) => {
  if (Array.isArray(value)) return value.map(sanitizeAuditValue);
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();

  return Object.entries(value).reduce((safe, [key, item]) => {
    const normalizedKey = key.toLowerCase();
    if ([...SAFE_VALUE_BLOCKLIST].some((blocked) => normalizedKey.includes(blocked))) {
      return safe;
    }
    safe[key] = sanitizeAuditValue(item);
    return safe;
  }, {});
};

const safeObj = (val) => (val && typeof val === 'object' && !Array.isArray(val) ? val : {});

const firstNonEmpty = (...values) => {
  for (const val of values) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return null;
};

const normalizeItemKey = (it) =>
  `${String(it?.item_code || it?.sku || it?.itemCode || '').trim().toLowerCase()}::${String(
    it?.item_name || it?.itemName || it?.name || '',
  )
    .trim()
    .toLowerCase()}`;

const summarizeItemsLabel = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) return null;
  const first = items[0];
  const name = first.itemName || first.item_name || first.name || 'Item';
  const sku = first.sku || first.itemCode || first.item_code || null;
  const base = sku ? `${name} (${sku})` : name;
  return items.length === 1 ? base : `${base} (+${items.length - 1} more)`;
};

const extractAuditSummaryFields = (log) => {
  const newVal = safeObj(log?.new_value);
  const oldVal = safeObj(log?.old_value);

  const grnNumber = firstNonEmpty(newVal.grnNumber, newVal.linkedGrnNumber, oldVal.grnNumber);
  const poNumber = firstNonEmpty(newVal.poNumber, oldVal.poNumber);
  const inwardNumber = firstNonEmpty(newVal.inwardNumber, oldVal.inwardNumber);
  const outwardNumber = firstNonEmpty(newVal.outwardNumber, oldVal.outwardNumber);
  const transferNumber = firstNonEmpty(newVal.transferNumber, oldVal.transferNumber);
  const adjustmentNumber = firstNonEmpty(newVal.adjustmentNumber, oldVal.adjustmentNumber);
  const invoiceNumber = firstNonEmpty(newVal.invoiceNumber, oldVal.invoiceNumber);
  const comparisonNumber = firstNonEmpty(newVal.comparisonNumber, oldVal.comparisonNumber);
  const requestNumber = firstNonEmpty(newVal.requestNumber, oldVal.requestNumber);
  const paymentNumber = firstNonEmpty(newVal.paymentNumber, oldVal.paymentNumber);
  const vendorCode = firstNonEmpty(newVal.vendorCode, oldVal.vendorCode);

  const referenceNumber = firstNonEmpty(
    newVal.referenceNumber,
    grnNumber,
    inwardNumber,
    outwardNumber,
    transferNumber,
    adjustmentNumber,
    poNumber,
    invoiceNumber,
    comparisonNumber,
    requestNumber,
    paymentNumber,
    vendorCode,
    newVal.documentNumber,
    newVal.warehouseCode,
    newVal.itemCode,
    newVal.employeeId,
    newVal.email,
    oldVal.referenceNumber,
    oldVal.grnNumber,
    oldVal.poNumber,
    log?.entity_id,
  );

  const warehouseId = firstNonEmpty(
    newVal.warehouseId,
    newVal.sourceWarehouseId,
    newVal.destinationWarehouseId,
    oldVal.warehouseId,
    log?.entity_type === 'warehouse' ? log?.entity_id : null,
  );

  const warehouseName = firstNonEmpty(
    newVal.warehouseName,
    newVal.sourceWarehouseName && newVal.destinationWarehouseName
      ? `${newVal.sourceWarehouseName} -> ${newVal.destinationWarehouseName}`
      : null,
    newVal.sourceWarehouseName,
    newVal.destinationWarehouseName,
    log?.entity_type === 'warehouse' ? newVal.name : null,
    oldVal.warehouseName,
  );

  const vendorName = firstNonEmpty(newVal.vendorName, oldVal.vendorName);
  const vendorId = firstNonEmpty(newVal.vendorId, oldVal.vendorId);
  const status = firstNonEmpty(log?.to_status, newVal.status, log?.from_status);

  const isReceiptLike =
    RECEIPT_LIKE_ENTITY_TYPES.has(log?.entity_type) || Boolean(grnNumber);

  const rawItems = Array.isArray(newVal.items)
    ? newVal.items
    : Array.isArray(newVal.stockChanges)
      ? newVal.stockChanges
      : [];

  const itemSummary = firstNonEmpty(newVal.itemSummary, summarizeItemsLabel(rawItems));
  const primarySku = firstNonEmpty(
    newVal.sku,
    rawItems[0]?.sku,
    rawItems[0]?.itemCode,
    rawItems[0]?.item_code,
  );

  let receiptQuantities = {};
  if (isReceiptLike && rawItems.length > 0) {
    const computed = rawItems.map((it) => computeReceiptItemQuantities(it));
    const totals = computeReceiptTotals(computed);
    receiptQuantities = {
      orderedQuantity: toQty(newVal.totalOrderedQuantity, totals.totalOrderedQuantity),
      previouslyReceivedQuantity: toQty(
        newVal.totalPreviouslyReceivedQuantity,
        totals.totalPreviouslyReceivedQuantity,
      ),
      receivedQuantity: toQty(
        newVal.totalCurrentReceivedQuantity ?? newVal.totalReceivedQuantity,
        totals.totalCurrentReceivedQuantity,
      ),
      totalReceivedQuantity: toQty(newVal.totalReceivedQuantity, totals.totalReceivedQuantity),
      acceptedQuantity: toQty(newVal.totalAcceptedQuantity ?? newVal.totalAccepted, totals.totalAcceptedQuantity),
      rejectedQuantity: toQty(newVal.totalRejectedQuantity ?? newVal.totalRejected, totals.totalRejectedQuantity),
      damagedQuantity: toQty(newVal.totalDamagedQuantity ?? newVal.damagedTotal, totals.totalDamagedQuantity),
      defectiveQuantity: toQty(newVal.totalDefectiveQuantity, totals.totalDefectiveQuantity),
      shortQuantity: toQty(newVal.totalShortQuantity, totals.totalShortQuantity),
    };
  } else if (isReceiptLike) {
    // Wait until hydrateMissingReferences populates from persisted GRN items if new_value lacked items
    const hasTopLevelAccepted =
      newVal.totalAccepted !== undefined || newVal.totalAcceptedQuantity !== undefined;
    if (hasTopLevelAccepted) {
      receiptQuantities = {
        acceptedQuantity: toQty(newVal.totalAcceptedQuantity ?? newVal.totalAccepted, null),
        rejectedQuantity: toQty(newVal.totalRejectedQuantity ?? newVal.totalRejected, null),
      };
    }
  }

  return {
    referenceNumber,
    grnNumber,
    poNumber,
    vendorId,
    vendorName,
    warehouseId,
    warehouseName,
    inwardNumber,
    outwardNumber,
    transferNumber,
    adjustmentNumber,
    invoiceNumber,
    comparisonNumber,
    requestNumber,
    paymentNumber,
    itemSummary,
    primarySku,
    status,
    ...receiptQuantities,
  };
};

const sanitizeAuditLog = (log) => {
  if (!log) return log;
  const sanitizedOld = sanitizeAuditValue(log.old_value);
  const sanitizedNew = sanitizeAuditValue(log.new_value);
  const base = {
    ...log,
    old_value: sanitizedOld,
    new_value: sanitizedNew,
    performed_by: log.performed_by
      ? {
          id: log.performed_by.id,
          employee_id: log.performed_by.employee_id,
          email: log.performed_by.email,
          first_name: log.performed_by.first_name,
          last_name: log.performed_by.last_name,
          role: log.performed_by.role,
        }
      : null,
  };
  const summary = extractAuditSummaryFields(base);
  return {
    ...base,
    ...summary,
  };
};

const buildFinanceHeadAuditScope = async (actor) => {
  const managedUsers = await prisma.user.findMany({
    where: {
      deleted_at: null,
      role: { in: FINANCE_HEAD_MANAGED_ROLES },
    },
    select: { id: true },
  });

  const managedUserIds = managedUsers.map((user) => user.id);
  const scopedActorIds = [actor.id, ...managedUserIds];

  return {
    OR: [
      { performed_by_id: { in: scopedActorIds } },
      {
        entity_type: 'user',
        entity_id: { in: managedUserIds },
      },
    ],
  };
};

const buildUserFilters = async (query, actor) => {
  if (!query.role && !query.employeeId && !query.employee) {
    return null;
  }

  const userWhere = {
    deleted_at: null,
    ...(actor?.role === ROLES.FINANCE_HEAD && {
      role: { in: FINANCE_HEAD_MANAGED_ROLES },
    }),
    ...(query.role && { role: query.role }),
    ...(query.employeeId && { employee_id: { contains: query.employeeId, mode: 'insensitive' } }),
    ...(query.employee && {
      OR: [
        { employee_id: { contains: query.employee, mode: 'insensitive' } },
        { first_name: { contains: query.employee, mode: 'insensitive' } },
        { last_name: { contains: query.employee, mode: 'insensitive' } },
        { email: { contains: query.employee, mode: 'insensitive' } },
      ],
    }),
  };

  const users = await prisma.user.findMany({
    where: userWhere,
    select: { id: true },
  });

  return users.map((user) => user.id);
};

const safeFindMany = async (model, args) => {
  if (!model || typeof model.findMany !== 'function') return [];
  try {
    return await model.findMany(args);
  } catch {
    return [];
  }
};

const safeFindUnique = async (model, args) => {
  if (!model || typeof model.findUnique !== 'function') return null;
  try {
    return await model.findUnique(args);
  } catch {
    return null;
  }
};

const findWarehouseScopedEntityIds = async (warehouseId) => {
  if (!warehouseId) return [];
  const [grns, inwards, outwards, transfers, adjustments] = await Promise.all([
    safeFindMany(prisma.goodsReceiptNote, { where: { warehouse_id: warehouseId }, select: { id: true } }),
    safeFindMany(prisma.stockInward, { where: { warehouse_id: warehouseId }, select: { id: true } }),
    safeFindMany(prisma.stockOutward, { where: { warehouse_id: warehouseId }, select: { id: true } }),
    safeFindMany(prisma.stockTransfer, {
      where: { OR: [{ source_warehouse_id: warehouseId }, { destination_warehouse_id: warehouseId }] },
      select: { id: true },
    }),
    safeFindMany(prisma.stockAdjustment, { where: { warehouse_id: warehouseId }, select: { id: true } }),
  ]);

  return [
    warehouseId,
    ...grns.map((r) => r.id),
    ...inwards.map((r) => r.id),
    ...outwards.map((r) => r.id),
    ...transfers.map((r) => r.id),
    ...adjustments.map((r) => r.id),
  ];
};

const findOutcomeScopedEntityIds = async (goodsOutcome) => {
  if (!goodsOutcome) return { entityIds: [], actions: [] };
  const normalized = String(goodsOutcome).trim().toUpperCase();

  const grns = await safeFindMany(prisma.goodsReceiptNote, {
    where: { deleted_at: null },
    select: {
      id: true,
      stock_inward_id: true,
      goods_condition: true,
      line_items: true,
      items: {
        select: {
          ordered_quantity: true,
          previously_received_quantity: true,
          received_quantity: true,
          accepted_quantity: true,
          rejected_quantity: true,
          item_condition: true,
        },
      },
    },
    take: 500,
  });

  const matchingIds = new Set();
  for (const g of grns) {
    const jsonLineItems = Array.isArray(g.line_items) ? g.line_items : [];
    const computed = (g.items || []).map((it, idx) =>
      computeReceiptItemQuantities(it, { jsonMatch: jsonLineItems[idx] }),
    );
    const totals = computeReceiptTotals(computed);

    const matched =
      (normalized === 'ACCEPTED' && totals.totalAcceptedQuantity > 0) ||
      (normalized === 'REJECTED' && totals.totalRejectedQuantity > 0) ||
      (normalized === 'DAMAGED' &&
        (totals.totalDamagedQuantity > 0 ||
          totals.totalDefectiveQuantity > 0 ||
          ['DAMAGED', 'DEFECTIVE'].includes(String(g.goods_condition || '').toUpperCase()))) ||
      (normalized === 'SHORT' && totals.totalShortQuantity > 0);

    if (matched) {
      matchingIds.add(g.id);
      if (g.stock_inward_id) matchingIds.add(g.stock_inward_id);
    }
  }

  const actionsMap = {
    ACCEPTED: ['goods_accepted', 'receipt_approved', 'inventory_posted', 'stock_inward_created'],
    REJECTED: ['goods_rejected', 'receipt_rejected'],
    DAMAGED: ['goods_damaged', 'goods_defective'],
    SHORT: ['goods_short_supplied'],
  };

  return {
    entityIds: [...matchingIds],
    actions: actionsMap[normalized] || [],
  };
};

const findSearchEntityIds = async (searchTerm) => {
  if (!searchTerm) return [];
  const containsFilter = { contains: searchTerm, mode: 'insensitive' };

  const [
    grns,
    pos,
    vendors,
    warehouses,
    invoices,
    inwards,
    outwards,
    transfers,
    adjustments,
    prs,
    comparisons,
    payments,
    movements,
  ] = await Promise.all([
    safeFindMany(prisma.goodsReceiptNote, {
      where: {
        OR: [
          { grn_number: containsFilter },
          { delivery_challan_no: containsFilter },
          { vendor_invoice_no: containsFilter },
          { vendor_name: containsFilter },
          { purchase_order: { po_number: containsFilter } },
          { vendor: { name: containsFilter } },
          { warehouse: { name: containsFilter } },
          { items: { some: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } } },
        ],
      },
      select: { id: true, stock_inward_id: true },
      take: 100,
    }),
    safeFindMany(prisma.purchaseOrder, {
      where: { OR: [{ po_number: containsFilter }, { vendor: { name: containsFilter } }] },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.vendor, {
      where: { OR: [{ name: containsFilter }, { vendor_code: containsFilter }] },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.warehouse, {
      where: { OR: [{ name: containsFilter }, { code: containsFilter }] },
      select: { id: true },
      take: 50,
    }),
    safeFindMany(prisma.invoice, {
      where: { OR: [{ invoice_number: containsFilter }, { purchase_order: { po_number: containsFilter } }] },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.stockInward, {
      where: {
        OR: [
          { inward_number: containsFilter },
          { warehouse: { name: containsFilter } },
          { items: { some: { item: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } } } },
        ],
      },
      select: { id: true, goods_receipt_note_id: true },
      take: 100,
    }),
    safeFindMany(prisma.stockOutward, {
      where: {
        OR: [
          { outward_number: containsFilter },
          { warehouse: { name: containsFilter } },
          { items: { some: { item: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } } } },
        ],
      },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.stockTransfer, {
      where: {
        OR: [
          { transfer_number: containsFilter },
          { source_warehouse: { name: containsFilter } },
          { destination_warehouse: { name: containsFilter } },
          { items: { some: { item: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } } } },
        ],
      },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.stockAdjustment, {
      where: {
        OR: [
          { adjustment_number: containsFilter },
          { warehouse: { name: containsFilter } },
          { items: { some: { item: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } } } },
        ],
      },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.productRequest, {
      where: { OR: [{ request_number: containsFilter }, { product_name: containsFilter }] },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.quotationComparison, {
      where: { comparison_number: containsFilter },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.payment, {
      where: { payment_number: containsFilter },
      select: { id: true },
      take: 100,
    }),
    safeFindMany(prisma.stockMovement, {
      where: {
        OR: [
          { movement_number: containsFilter },
          { reference_number: containsFilter },
          { item: { OR: [{ item_name: containsFilter }, { item_code: containsFilter }] } },
        ],
      },
      select: { reference_id: true },
      take: 100,
    }),
  ]);

  const ids = new Set();
  for (const g of grns) {
    if (g?.id) ids.add(g.id);
    if (g?.stock_inward_id) ids.add(g.stock_inward_id);
  }
  for (const sw of inwards) {
    if (sw?.id) ids.add(sw.id);
    if (sw?.goods_receipt_note_id) ids.add(sw.goods_receipt_note_id);
  }
  for (const list of [pos, vendors, warehouses, invoices, outwards, transfers, adjustments, prs, comparisons, payments]) {
    for (const row of list) if (row?.id) ids.add(row.id);
  }
  for (const row of movements) if (row?.reference_id) ids.add(row.reference_id);
  return [...ids];
};

const hydrateMissingReferences = async (logs = []) => {
  if (!Array.isArray(logs) || logs.length === 0) return logs;

  const collectIds = (entityType, predicate) => [
    ...new Set(
      logs
        .filter((l) => l.entity_type === entityType && l.entity_id && predicate(l))
        .map((l) => l.entity_id),
    ),
  ];

  // Hydrate ALL receipt_document and stock_inward rows lacking full 12-field quantities or document refs
  const grnIds = collectIds(
    'receipt_document',
    (l) =>
      !l.grnNumber ||
      !l.warehouseName ||
      !l.poNumber ||
      !l.itemSummary ||
      l.receivedQuantity === undefined ||
      l.shortQuantity === undefined,
  );
  const inwardIds = collectIds(
    'stock_inward',
    (l) =>
      !l.inwardNumber ||
      !l.warehouseName ||
      !l.itemSummary ||
      l.receivedQuantity === undefined ||
      l.defectiveQuantity === undefined,
  );
  const outwardIds = collectIds('stock_outward', (l) => !l.outwardNumber || !l.warehouseName || !l.itemSummary);
  const transferIds = collectIds('stock_transfer', (l) => !l.transferNumber || !l.warehouseName || !l.itemSummary);
  const adjustmentIds = collectIds('stock_adjustment', (l) => !l.adjustmentNumber || !l.warehouseName || !l.itemSummary);
  const poIds = collectIds('purchase_order', (l) => !l.poNumber);
  const vendorIds = collectIds('vendor', (l) => !l.vendorName);
  const invoiceIds = collectIds('invoice', (l) => !l.invoiceNumber || !l.poNumber);
  const matchIds = collectIds('three_way_match', (l) => !l.invoiceNumber || !l.poNumber || !l.grnNumber);
  const paymentIds = collectIds('payment', (l) => !l.paymentNumber || !l.invoiceNumber);
  const userEntityIds = collectIds('user', () => true);
  const prIds = collectIds('product_request', (l) => !l.requestNumber || !l.itemSummary);
  const compIds = collectIds('quotation_comparison', (l) => !l.comparisonNumber);
  const whIds = collectIds('warehouse', (l) => !l.warehouseName);

  const [grns, inwards, outwards, transfers, adjustments, pos, vendors, invoices, matches, payments, userRows, prs, comparisons, warehouses] =
    await Promise.all([
      grnIds.length
        ? safeFindMany(prisma.goodsReceiptNote, {
            where: { id: { in: grnIds } },
            select: {
              id: true,
              grn_number: true,
              status: true,
              inventory_posting_status: true,
              vendor_id: true,
              vendor_name: true,
              warehouse_id: true,
              line_items: true,
              warehouse: { select: { id: true, name: true, code: true } },
              purchase_order: { select: { id: true, po_number: true } },
              items: {
                select: {
                  item_code: true,
                  item_name: true,
                  ordered_quantity: true,
                  previously_received_quantity: true,
                  received_quantity: true,
                  accepted_quantity: true,
                  rejected_quantity: true,
                  pending_quantity: true,
                  item_condition: true,
                },
              },
            },
          })
        : [],
      inwardIds.length
        ? safeFindMany(prisma.stockInward, {
            where: { id: { in: inwardIds } },
            select: {
              id: true,
              inward_number: true,
              status: true,
              warehouse_id: true,
              goods_receipt_note_id: true,
              warehouse: { select: { id: true, name: true, code: true } },
              purchase_order: { select: { po_number: true } },
              goods_receipt_note: {
                select: {
                  id: true,
                  grn_number: true,
                  vendor_name: true,
                  line_items: true,
                  items: {
                    select: {
                      item_code: true,
                      item_name: true,
                      ordered_quantity: true,
                      previously_received_quantity: true,
                      received_quantity: true,
                      accepted_quantity: true,
                      rejected_quantity: true,
                      item_condition: true,
                    },
                  },
                },
              },
              items: {
                select: {
                  quantity: true,
                  item: { select: { id: true, item_code: true, item_name: true } },
                },
              },
            },
          })
        : [],
      outwardIds.length
        ? safeFindMany(prisma.stockOutward, {
            where: { id: { in: outwardIds } },
            select: {
              id: true,
              outward_number: true,
              status: true,
              warehouse_id: true,
              warehouse: { select: { id: true, name: true, code: true } },
              items: { select: { item: { select: { item_code: true, item_name: true } } } },
            },
          })
        : [],
      transferIds.length
        ? safeFindMany(prisma.stockTransfer, {
            where: { id: { in: transferIds } },
            select: {
              id: true,
              transfer_number: true,
              status: true,
              source_warehouse_id: true,
              source_warehouse: { select: { name: true } },
              destination_warehouse: { select: { name: true } },
              items: { select: { item: { select: { item_code: true, item_name: true } } } },
            },
          })
        : [],
      adjustmentIds.length
        ? safeFindMany(prisma.stockAdjustment, {
            where: { id: { in: adjustmentIds } },
            select: {
              id: true,
              adjustment_number: true,
              status: true,
              warehouse_id: true,
              warehouse: { select: { name: true } },
              items: { select: { item: { select: { item_code: true, item_name: true } } } },
            },
          })
        : [],
      poIds.length
        ? safeFindMany(prisma.purchaseOrder, {
            where: { id: { in: poIds } },
            select: { id: true, po_number: true, status: true, vendor_id: true, vendor: { select: { name: true } } },
          })
        : [],
      vendorIds.length
        ? safeFindMany(prisma.vendor, {
            where: { id: { in: vendorIds } },
            select: { id: true, name: true, vendor_code: true, status: true },
          })
        : [],
      invoiceIds.length
        ? safeFindMany(prisma.invoice, {
            where: { id: { in: [...new Set(invoiceIds)] } },
            select: {
              id: true,
              invoice_number: true,
              status: true,
              vendor_id: true,
              vendor: { select: { name: true } },
              purchase_order: { select: { po_number: true } },
            },
          })
        : [],
      matchIds.length
        ? safeFindMany(prisma.threeWayMatch, {
            where: { id: { in: matchIds } },
            select: {
              id: true,
              status: true,
              invoice: { select: { invoice_number: true, vendor: { select: { name: true } } } },
              purchase_order: { select: { po_number: true } },
              grn: { select: { grn_number: true } },
            },
          })
        : [],
      paymentIds.length
        ? safeFindMany(prisma.payment, {
            where: { id: { in: paymentIds } },
            select: {
              id: true,
              payment_number: true,
              status: true,
              vendor: { select: { name: true } },
              invoice: { select: { invoice_number: true } },
              purchase_order: { select: { po_number: true } },
            },
          })
        : [],
      userEntityIds.length
        ? safeFindMany(prisma.user, {
            where: { id: { in: userEntityIds } },
            select: { id: true, employee_id: true, email: true, status: true },
          })
        : [],
      prIds.length
        ? safeFindMany(prisma.productRequest, {
            where: { id: { in: prIds } },
            select: { id: true, request_number: true, product_name: true, product_code: true, status: true },
          })
        : [],
      compIds.length
        ? safeFindMany(prisma.quotationComparison, {
            where: { id: { in: compIds } },
            select: { id: true, comparison_number: true, status: true },
          })
        : [],
      whIds.length
        ? safeFindMany(prisma.warehouse, {
            where: { id: { in: whIds } },
            select: { id: true, name: true, code: true, status: true },
          })
        : [],
    ]);

  const byId = (arr) => new Map(arr.map((row) => [row.id, row]));
  const grnMap = byId(grns);
  const inwardMap = byId(inwards);
  const outwardMap = byId(outwards);
  const transferMap = byId(transfers);
  const adjustmentMap = byId(adjustments);
  const poMap = byId(pos);
  const vendorMap = byId(vendors);
  const invoiceMap = byId(invoices);
  const matchMap = byId(matches);
  const paymentMap = byId(payments);
  const userMap = byId(userRows);
  const prMap = byId(prs);
  const compMap = byId(comparisons);
  const whMap = byId(warehouses);

  return logs.map((log) => {
    const out = { ...log };
    if (log.entity_type === 'receipt_document' && grnMap.has(log.entity_id)) {
      const g = grnMap.get(log.entity_id);
      const jsonLineItems = Array.isArray(g.line_items) ? g.line_items : [];
      const computed = (g.items || []).map((it, idx) =>
        computeReceiptItemQuantities(it, {
          jsonMatch: jsonLineItems[idx],
          isPosted: String(g.inventory_posting_status || '').toUpperCase() === 'POSTED',
        }),
      );
      const totals = computeReceiptTotals(computed);

      out.grnNumber = out.grnNumber || g.grn_number;
      out.poNumber = out.poNumber || g.purchase_order?.po_number || null;
      out.vendorId = out.vendorId || g.vendor_id || null;
      out.vendorName = out.vendorName || g.vendor_name || null;
      out.warehouseId = out.warehouseId || g.warehouse_id || null;
      out.warehouseName = out.warehouseName || g.warehouse?.name || null;
      out.referenceNumber = out.grnNumber || out.referenceNumber;
      out.status = out.status || g.status;
      out.itemSummary = out.itemSummary || summarizeItemsLabel(computed);
      out.primarySku = out.primarySku || computed[0]?.sku || null;

      if (out.orderedQuantity === undefined) out.orderedQuantity = totals.totalOrderedQuantity;
      if (out.previouslyReceivedQuantity === undefined) {
        out.previouslyReceivedQuantity = totals.totalPreviouslyReceivedQuantity;
      }
      if (out.receivedQuantity === undefined) out.receivedQuantity = totals.totalCurrentReceivedQuantity;
      if (out.totalReceivedQuantity === undefined) out.totalReceivedQuantity = totals.totalReceivedQuantity;
      if (out.acceptedQuantity === undefined || out.acceptedQuantity === null) {
        out.acceptedQuantity = totals.totalAcceptedQuantity;
      }
      if (out.rejectedQuantity === undefined || out.rejectedQuantity === null) {
        out.rejectedQuantity = totals.totalRejectedQuantity;
      }
      if (out.damagedQuantity === undefined) out.damagedQuantity = totals.totalDamagedQuantity;
      if (out.defectiveQuantity === undefined) out.defectiveQuantity = totals.totalDefectiveQuantity;
      if (out.shortQuantity === undefined) out.shortQuantity = totals.totalShortQuantity;
    } else if (log.entity_type === 'stock_inward' && inwardMap.has(log.entity_id)) {
      const sw = inwardMap.get(log.entity_id);
      const linkedGrn = sw.goods_receipt_note || null;
      out.inwardNumber = out.inwardNumber || sw.inward_number;
      out.grnNumber = out.grnNumber || linkedGrn?.grn_number || null;
      out.poNumber = out.poNumber || sw.purchase_order?.po_number || null;
      out.vendorName = out.vendorName || linkedGrn?.vendor_name || null;
      out.warehouseId = out.warehouseId || sw.warehouse_id || null;
      out.warehouseName = out.warehouseName || sw.warehouse?.name || null;
      out.referenceNumber = out.grnNumber || out.inwardNumber || out.referenceNumber;
      out.status = out.status || sw.status;

      const swItems = (sw.items || []).map((si) => ({
        itemName: si.item?.item_name || 'Item',
        sku: si.item?.item_code || null,
        quantity: Number(si.quantity || 0),
      }));
      out.itemSummary = out.itemSummary || summarizeItemsLabel(swItems);
      out.primarySku = out.primarySku || swItems[0]?.sku || null;

      if (linkedGrn?.items?.length) {
        const jsonLineItems = Array.isArray(linkedGrn.line_items) ? linkedGrn.line_items : [];
        const computed = linkedGrn.items.map((it, idx) =>
          computeReceiptItemQuantities(it, { jsonMatch: jsonLineItems[idx], isPosted: true }),
        );
        const totals = computeReceiptTotals(computed);
        if (out.orderedQuantity === undefined) out.orderedQuantity = totals.totalOrderedQuantity;
        if (out.previouslyReceivedQuantity === undefined) {
          out.previouslyReceivedQuantity = totals.totalPreviouslyReceivedQuantity;
        }
        if (out.receivedQuantity === undefined) out.receivedQuantity = totals.totalCurrentReceivedQuantity;
        if (out.totalReceivedQuantity === undefined) out.totalReceivedQuantity = totals.totalReceivedQuantity;
        if (out.acceptedQuantity === undefined) out.acceptedQuantity = totals.totalAcceptedQuantity;
        if (out.rejectedQuantity === undefined) out.rejectedQuantity = totals.totalRejectedQuantity;
        if (out.damagedQuantity === undefined) out.damagedQuantity = totals.totalDamagedQuantity;
        if (out.defectiveQuantity === undefined) out.defectiveQuantity = totals.totalDefectiveQuantity;
        if (out.shortQuantity === undefined) out.shortQuantity = totals.totalShortQuantity;
      }
    } else if (log.entity_type === 'stock_outward' && outwardMap.has(log.entity_id)) {
      const so = outwardMap.get(log.entity_id);
      out.outwardNumber = out.outwardNumber || so.outward_number;
      out.warehouseId = out.warehouseId || so.warehouse_id || null;
      out.warehouseName = out.warehouseName || so.warehouse?.name || null;
      out.referenceNumber = out.outwardNumber || out.referenceNumber;
      out.status = out.status || so.status;
      out.itemSummary =
        out.itemSummary ||
        summarizeItemsLabel(
          (so.items || []).map((x) => ({ itemName: x.item?.item_name, sku: x.item?.item_code })),
        );
    } else if (log.entity_type === 'stock_transfer' && transferMap.has(log.entity_id)) {
      const st = transferMap.get(log.entity_id);
      out.transferNumber = out.transferNumber || st.transfer_number;
      out.warehouseId = out.warehouseId || st.source_warehouse_id || null;
      out.warehouseName =
        out.warehouseName ||
        (st.source_warehouse?.name && st.destination_warehouse?.name
          ? `${st.source_warehouse.name} -> ${st.destination_warehouse.name}`
          : st.source_warehouse?.name || null);
      out.referenceNumber = out.transferNumber || out.referenceNumber;
      out.status = out.status || st.status;
      out.itemSummary =
        out.itemSummary ||
        summarizeItemsLabel(
          (st.items || []).map((x) => ({ itemName: x.item?.item_name, sku: x.item?.item_code })),
        );
    } else if (log.entity_type === 'stock_adjustment' && adjustmentMap.has(log.entity_id)) {
      const adj = adjustmentMap.get(log.entity_id);
      out.adjustmentNumber = out.adjustmentNumber || adj.adjustment_number;
      out.warehouseId = out.warehouseId || adj.warehouse_id || null;
      out.warehouseName = out.warehouseName || adj.warehouse?.name || null;
      out.referenceNumber = out.adjustmentNumber || out.referenceNumber;
      out.status = out.status || adj.status;
      out.itemSummary =
        out.itemSummary ||
        summarizeItemsLabel(
          (adj.items || []).map((x) => ({ itemName: x.item?.item_name, sku: x.item?.item_code })),
        );
    } else if (log.entity_type === 'purchase_order' && poMap.has(log.entity_id)) {
      const po = poMap.get(log.entity_id);
      out.poNumber = out.poNumber || po.po_number;
      out.vendorId = out.vendorId || po.vendor_id || null;
      out.vendorName = out.vendorName || po.vendor?.name || null;
      out.referenceNumber = out.poNumber || out.referenceNumber;
      out.status = out.status || po.status;
    } else if (log.entity_type === 'vendor' && vendorMap.has(log.entity_id)) {
      const v = vendorMap.get(log.entity_id);
      out.vendorId = out.vendorId || v.id;
      out.vendorName = out.vendorName || v.name;
      out.referenceNumber = v.vendor_code || out.referenceNumber;
      out.status = out.status || v.status;
    } else if (log.entity_type === 'invoice' && invoiceMap.has(log.entity_id)) {
      const inv = invoiceMap.get(log.entity_id);
      out.invoiceNumber = out.invoiceNumber || inv.invoice_number;
      out.poNumber = out.poNumber || inv.purchase_order?.po_number || null;
      out.vendorId = out.vendorId || inv.vendor_id || null;
      out.vendorName = out.vendorName || inv.vendor?.name || null;
      out.referenceNumber = out.invoiceNumber || out.referenceNumber;
      out.status = out.status || inv.status;
    } else if (log.entity_type === 'three_way_match' && matchMap.has(log.entity_id)) {
      const m = matchMap.get(log.entity_id);
      out.invoiceNumber = out.invoiceNumber || m.invoice?.invoice_number || null;
      out.poNumber = out.poNumber || m.purchase_order?.po_number || null;
      out.grnNumber = out.grnNumber || m.grn?.grn_number || null;
      out.vendorName = out.vendorName || m.invoice?.vendor?.name || null;
      out.referenceNumber = out.invoiceNumber || out.grnNumber || out.poNumber || out.referenceNumber;
      out.status = out.status || m.status;
    } else if (log.entity_type === 'payment' && paymentMap.has(log.entity_id)) {
      const pay = paymentMap.get(log.entity_id);
      out.paymentNumber = out.paymentNumber || pay.payment_number || null;
      out.invoiceNumber = out.invoiceNumber || pay.invoice?.invoice_number || null;
      out.poNumber = out.poNumber || pay.purchase_order?.po_number || null;
      out.vendorName = out.vendorName || pay.vendor?.name || null;
      out.referenceNumber = out.paymentNumber || out.invoiceNumber || out.referenceNumber;
      out.status = out.status || pay.status;
    } else if (log.entity_type === 'user' && userMap.has(log.entity_id)) {
      const u = userMap.get(log.entity_id);
      out.referenceNumber = u.employee_id || u.email || out.referenceNumber;
      out.status = out.status || u.status;
    } else if (log.entity_type === 'product_request' && prMap.has(log.entity_id)) {
      const pr = prMap.get(log.entity_id);
      out.requestNumber = out.requestNumber || pr.request_number;
      out.referenceNumber = out.requestNumber || out.referenceNumber;
      out.itemSummary =
        out.itemSummary || (pr.product_code ? `${pr.product_name} (${pr.product_code})` : pr.product_name);
      out.status = out.status || pr.status;
    } else if (log.entity_type === 'quotation_comparison' && compMap.has(log.entity_id)) {
      const qc = compMap.get(log.entity_id);
      out.comparisonNumber = out.comparisonNumber || qc.comparison_number;
      out.referenceNumber = out.comparisonNumber || out.referenceNumber;
      out.status = out.status || qc.status;
    } else if (log.entity_type === 'warehouse' && whMap.has(log.entity_id)) {
      const w = whMap.get(log.entity_id);
      out.warehouseId = w.id;
      out.warehouseName = out.warehouseName || w.name;
      out.referenceNumber = w.code || out.referenceNumber;
      out.status = out.status || w.status;
    }
    return out;
  });
};

const extractPoOrderedItems = (po) => {
  if (!po) return [];
  const raw = Array.isArray(po.line_items) ? po.line_items : [];
  return raw.map((line, index) => ({
    itemName: String(line.item_name || line.itemName || line.name || `Item ${index + 1}`).trim(),
    sku: line.item_code || line.itemCode || line.code || line.sku || null,
    orderedQuantity: toQty(line.quantity ?? line.ordered_quantity ?? line.qty, 0),
    unitPrice: Number(line.unit_price ?? line.unitPrice ?? line.price ?? 0),
    unit: line.unit || line.uom || 'PCS',
  }));
};

const normalizeDetailItems = (log, liveGrn, liveInward, liveEntity, movements = []) => {
  const newVal = safeObj(log?.new_value);
  const stockChanges = Array.isArray(newVal.stockChanges) ? newVal.stockChanges : [];
  const rawItems = Array.isArray(newVal.items) ? newVal.items : [];

  if (liveGrn && Array.isArray(liveGrn.items) && liveGrn.items.length > 0) {
    const jsonLineItems = Array.isArray(liveGrn.line_items) ? liveGrn.line_items : [];
    const isPosted = String(liveGrn.inventory_posting_status || '').toUpperCase() === 'POSTED';
    const scByKey = new Map();
    for (const sc of stockChanges) scByKey.set(normalizeItemKey(sc), sc);

    const movByName = new Map();
    for (const mv of movements || []) {
      const k = normalizeItemKey({ item_code: mv.item?.item_code, item_name: mv.item?.item_name });
      movByName.set(k, {
        itemId: mv.item_id,
        sku: mv.item?.item_code || null,
        itemName: mv.item?.item_name || 'Item',
        previousStock: Number(mv.opening_stock ?? 0),
        changeQuantity: Number(mv.quantity_in ?? 0),
        updatedStock: Number(mv.closing_stock ?? 0),
        movementNumber: mv.movement_number,
      });
    }

    return liveGrn.items.map((it, idx) => {
      const jsonMatch =
        jsonLineItems.find(
          (j) =>
            (it.item_code && j.item_code === it.item_code) ||
            (it.item_name && j.item_name === it.item_name),
        ) || jsonLineItems[idx];
      const key = normalizeItemKey(it);
      const scMatch = scByKey.get(key) || movByName.get(key) || null;
      return computeReceiptItemQuantities(it, {
        jsonMatch,
        isPosted,
        stockChange: scMatch,
      });
    });
  }

  if (stockChanges.length > 0) {
    return stockChanges.map((sc) => ({
      ...computeReceiptItemQuantities(sc, { isPosted: true, stockChange: sc }),
      adjustmentType: sc.adjustmentType || null,
      transferType: sc.transferType || null,
    }));
  }

  if (rawItems.length > 0) {
    return rawItems.map((it) => computeReceiptItemQuantities(it));
  }

  const fallbackSource = liveInward || liveEntity;
  if (Array.isArray(fallbackSource?.items)) {
    return fallbackSource.items.map((it) => ({
      itemId: it.item_id || it.id || null,
      sku: it.item_code || it.item?.item_code || null,
      itemName: it.item_name || it.item?.item_name || 'Item',
      orderedQuantity: it.ordered_quantity !== undefined ? Number(it.ordered_quantity) : null,
      previouslyReceivedQuantity:
        it.previously_received_quantity !== undefined ? Number(it.previously_received_quantity) : null,
      currentReceivedQuantity: it.received_quantity !== undefined ? Number(it.received_quantity) : null,
      receivedQuantity: it.received_quantity !== undefined ? Number(it.received_quantity) : null,
      totalReceivedQuantity: null,
      acceptedQuantity: it.accepted_quantity !== undefined ? Number(it.accepted_quantity) : null,
      rejectedQuantity: it.rejected_quantity !== undefined ? Number(it.rejected_quantity) : null,
      damagedQuantity: null,
      defectiveQuantity: null,
      shortQuantity: null,
      pendingDeliveryQuantity: null,
      remainingPoQuantity: null,
      inventoryPostedQuantity: it.quantity !== undefined ? Number(it.quantity) : null,
      previousStock: it.previous_quantity !== undefined ? Number(it.previous_quantity) : null,
      changeQuantity:
        it.adjustment_quantity !== undefined
          ? Number(it.adjustment_quantity)
          : it.quantity !== undefined
            ? Number(it.quantity)
            : null,
      updatedStock: it.new_quantity !== undefined ? Number(it.new_quantity) : null,
      goodsCondition: it.goods_condition || it.item_condition || null,
      inspectionRemarks: it.inspection_remarks || it.remarks || null,
    }));
  }

  return [];
};

class AuditService {
  /**
   * Return filter dropdown metadata (warehouses, actors, roles, entity types, actions, statuses).
   */
  async getAuditFilterOptions(actor) {
    const isFinanceHead = actor?.role === ROLES.FINANCE_HEAD;
    const [warehouses, actors, rawEntityTypes, rawActions, rawStatuses] = await Promise.all([
      safeFindMany(prisma.warehouse, {
        select: { id: true, name: true, code: true, status: true },
        orderBy: { name: 'asc' },
      }),
      safeFindMany(prisma.user, {
        where: {
          deleted_at: null,
          ...(isFinanceHead && { role: { in: [actor.role, ...FINANCE_HEAD_MANAGED_ROLES] } }),
        },
        select: { id: true, first_name: true, last_name: true, email: true, employee_id: true, role: true },
        orderBy: { first_name: 'asc' },
      }),
      safeFindMany(prisma.auditLog, {
        distinct: ['entity_type'],
        select: { entity_type: true },
      }),
      safeFindMany(prisma.auditLog, {
        distinct: ['action'],
        select: { action: true },
      }),
      safeFindMany(prisma.auditLog, {
        distinct: ['to_status'],
        select: { to_status: true },
      }),
    ]);

    const entityTypes = [
      ...new Set([
        ...DEFAULT_ENTITY_TYPES,
        ...rawEntityTypes.map((r) => r.entity_type).filter(Boolean),
      ]),
    ].sort();

    const actions = [
      ...new Set([
        ...DEFAULT_ACTIONS,
        ...rawActions.map((r) => r.action).filter(Boolean),
      ]),
    ].sort();

    const statuses = [
      ...new Set([
        'DRAFT',
        'PENDING_VERIFICATION',
        'ON_HOLD',
        'ACCEPTED',
        'PARTIALLY_ACCEPTED',
        'REJECTED',
        'POSTED',
        'FAILED',
        'CONFIRMED',
        'COMPLETED',
        'APPROVED',
        'IN_TRANSIT',
        'FULFILLED',
        'ACTIVE',
        'SUCCESS',
        ...rawStatuses.map((r) => r.to_status).filter(Boolean),
      ]),
    ];

    const roles = isFinanceHead
      ? [ROLES.FINANCE_HEAD, ...FINANCE_HEAD_MANAGED_ROLES]
      : Object.values(ROLES);

    return {
      warehouses,
      actors: actors.map((u) => ({
        id: u.id,
        name: actorDisplayName(u),
        email: u.email,
        employeeId: u.employee_id,
        role: u.role,
      })),
      roles,
      entityTypes,
      actions,
      statuses,
    };
  }

  /**
   * Get paginated audit logs with comprehensive filters.
   */
  async getAuditLogs(query = {}, actor = null) {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit || 50)));
    const scopedUserIds = await buildUserFilters(query, actor);
    const financeHeadScope = actor?.role === ROLES.FINANCE_HEAD
      ? await buildFinanceHeadAuditScope(actor)
      : null;

    const andFilters = [];
    if (financeHeadScope) andFilters.push(financeHeadScope);

    if (query.includeTest !== 'true' && query.includeTest !== true) {
      andFilters.push(
        { OR: [{ user_agent: null }, { user_agent: { not: 'node' } }] },
        {
          OR: [
            { remarks: null },
            {
              AND: [
                { NOT: { remarks: { contains: 'PR-E2E-', mode: 'insensitive' } } },
                { NOT: { remarks: { contains: 'INV-E2E-', mode: 'insensitive' } } },
              ],
            },
          ],
        },
      );
    }

    if (query.excludeLogin === 'true' || query.excludeLogin === true) {
      andFilters.push({
        NOT: { action: { in: LOGIN_NOISE_ACTIONS } },
      });
    }

    if (query.entityType) {
      const types = String(query.entityType)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (types.length > 1) {
        andFilters.push({ entity_type: { in: types } });
      } else if (types.length === 1) {
        andFilters.push({ entity_type: types[0] });
      }
    }

    if (query.action) {
      const rawAct = String(query.action).trim().toLowerCase();
      const aliases = ACTION_ALIAS_GROUPS[rawAct];
      if (aliases) {
        andFilters.push({ action: { in: aliases } });
      } else {
        andFilters.push({ action: { equals: query.action.trim(), mode: 'insensitive' } });
      }
    }

    if (query.goodsOutcome) {
      const { entityIds, actions } = await findOutcomeScopedEntityIds(query.goodsOutcome);
      const outcomeClauses = [];
      if (entityIds.length) outcomeClauses.push({ entity_id: { in: entityIds } });
      if (actions.length) outcomeClauses.push({ action: { in: actions } });
      if (outcomeClauses.length) {
        andFilters.push({
          AND: [
            { entity_type: { in: ['receipt_document', 'stock_inward'] } },
            { OR: outcomeClauses },
          ],
        });
      } else {
        // Guaranteed empty match if outcome yields zero matching receipts
        andFilters.push({ entity_id: { in: [] } });
      }
    }

    if (query.status) {
      andFilters.push({
        OR: [
          { from_status: query.status },
          { to_status: query.status },
          { new_value: { path: ['status'], equals: query.status } },
        ],
      });
    }

    if (scopedUserIds) {
      andFilters.push({
        OR: [
          { performed_by_id: { in: scopedUserIds } },
          { entity_type: 'user', entity_id: { in: scopedUserIds } },
          ...(query.role ? [{ new_value: { path: ['actorRole'], equals: query.role } }] : []),
        ],
      });
    }

    if (query.warehouseId) {
      const whEntityIds = await findWarehouseScopedEntityIds(query.warehouseId);
      andFilters.push({
        OR: [
          { entity_id: { in: whEntityIds } },
          { new_value: { path: ['warehouseId'], equals: query.warehouseId } },
          { new_value: { path: ['sourceWarehouseId'], equals: query.warehouseId } },
          { new_value: { path: ['destinationWarehouseId'], equals: query.warehouseId } },
          { old_value: { path: ['warehouseId'], equals: query.warehouseId } },
        ],
      });
    }

    if (query.search && query.search.trim()) {
      const searchTerm = query.search.trim();
      const matchedEntityIds = await findSearchEntityIds(searchTerm);
      andFilters.push({
        OR: [
          { remarks: { contains: searchTerm, mode: 'insensitive' } },
          { action: { contains: searchTerm, mode: 'insensitive' } },
          { entity_type: { contains: searchTerm, mode: 'insensitive' } },
          { entity_id: { contains: searchTerm, mode: 'insensitive' } },
          ...(matchedEntityIds.length ? [{ entity_id: { in: matchedEntityIds } }] : []),
          ...[
            'referenceNumber',
            'grnNumber',
            'linkedGrnNumber',
            'poNumber',
            'vendorName',
            'warehouseName',
            'inwardNumber',
            'outwardNumber',
            'transferNumber',
            'adjustmentNumber',
            'invoiceNumber',
            'comparisonNumber',
            'requestNumber',
            'paymentNumber',
            'vendorCode',
            'sku',
            'itemName',
            'itemSummary',
          ].map((jsonKey) => ({
            new_value: { path: [jsonKey], string_contains: searchTerm, mode: 'insensitive' },
          })),
          {
            performed_by: {
              OR: [
                { first_name: { contains: searchTerm, mode: 'insensitive' } },
                { last_name: { contains: searchTerm, mode: 'insensitive' } },
                { email: { contains: searchTerm, mode: 'insensitive' } },
                { employee_id: { contains: searchTerm, mode: 'insensitive' } },
              ],
            },
          },
        ],
      });
    }

    const where = {
      ...(andFilters.length ? { AND: andFilters } : {}),
      ...(query.entityId && { entity_id: query.entityId }),
      ...(query.performedById && { performed_by_id: query.performedById }),
      ...(query.dateFrom || query.dateTo
        ? {
            created_at: {
              ...(query.dateFrom && { gte: new Date(query.dateFrom) }),
              ...(query.dateTo && {
                lte: query.dateTo.includes('T')
                  ? new Date(query.dateTo)
                  : new Date(query.dateTo + 'T23:59:59.999Z'),
              }),
            },
          }
        : {}),
    };

    const result = await auditRepository.findAll({
      where,
      skip: (page - 1) * limit,
      take: limit,
    });

    const sanitizedLogs = result.logs.map(sanitizeAuditLog);
    const hydratedLogs = await hydrateMissingReferences(sanitizedLogs);

    return {
      ...result,
      logs: hydratedLogs,
      page,
      limit,
      totalPages: Math.ceil(result.total / limit) || 1,
    };
  }

  /**
   * Get a single audit log by ID with structured Sections A-F and chronological related events.
   */
  async getAuditLogById(id, actor) {
    const financeHeadScope = actor?.role === ROLES.FINANCE_HEAD
      ? await buildFinanceHeadAuditScope(actor)
      : null;
    const log = financeHeadScope
      ? await auditRepository.findFirst({ where: { id, AND: [financeHeadScope] } })
      : await auditRepository.findById(id);
    if (!log) {
      throw new ApiError(404, 'Audit log entry not found.');
    }

    const [sanitized] = await hydrateMissingReferences([sanitizeAuditLog(log)]);
    const newVal = safeObj(sanitized.new_value);

    const grnInclude = {
      warehouse: { select: { id: true, name: true, code: true } },
      purchase_order: {
        select: { id: true, po_number: true, order_date: true, status: true, amount: true, currency: true, line_items: true },
      },
      vendor: { select: { id: true, name: true, vendor_code: true } },
      items: { orderBy: { created_at: 'asc' } },
      attachments: { orderBy: { uploaded_at: 'asc' } },
      created_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      submitted_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      reviewed_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      approved_by: { select: { id: true, first_name: true, last_name: true, email: true, role: true } },
      stock_inwards: {
        orderBy: { created_at: 'desc' },
        take: 1,
        include: {
          warehouse: { select: { id: true, name: true, code: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      },
    };

    let liveGrn = null;
    let liveInward = null;
    let liveEntity = null;

    if (sanitized.entity_type === 'receipt_document') {
      liveGrn = await safeFindUnique(prisma.goodsReceiptNote, {
        where: { id: sanitized.entity_id },
        include: grnInclude,
      });
      liveInward = liveGrn?.stock_inwards?.[0] || null;
      if (!liveInward && liveGrn?.stock_inward_id) {
        liveInward = await safeFindUnique(prisma.stockInward, {
          where: { id: liveGrn.stock_inward_id },
          include: {
            warehouse: { select: { id: true, name: true, code: true } },
            items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
          },
        });
      }
      liveEntity = liveGrn;
    } else if (sanitized.entity_type === 'stock_inward') {
      liveInward = await safeFindUnique(prisma.stockInward, {
        where: { id: sanitized.entity_id },
        include: {
          warehouse: { select: { id: true, name: true, code: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      });
      const linkedGrnId = liveInward?.goods_receipt_note_id || newVal.linkedGrnId || newVal.grnId;
      if (linkedGrnId) {
        liveGrn = await safeFindUnique(prisma.goodsReceiptNote, {
          where: { id: linkedGrnId },
          include: grnInclude,
        });
      }
      liveEntity = liveInward;
    } else if (sanitized.entity_type === 'stock_outward') {
      liveEntity = await safeFindUnique(prisma.stockOutward, {
        where: { id: sanitized.entity_id },
        include: {
          warehouse: { select: { id: true, name: true, code: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      });
    } else if (sanitized.entity_type === 'stock_transfer') {
      liveEntity = await safeFindUnique(prisma.stockTransfer, {
        where: { id: sanitized.entity_id },
        include: {
          source_warehouse: { select: { id: true, name: true, code: true } },
          destination_warehouse: { select: { id: true, name: true, code: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      });
    } else if (sanitized.entity_type === 'stock_adjustment') {
      liveEntity = await safeFindUnique(prisma.stockAdjustment, {
        where: { id: sanitized.entity_id },
        include: {
          warehouse: { select: { id: true, name: true, code: true } },
          items: { include: { item: { select: { id: true, item_code: true, item_name: true } } } },
        },
      });
    }

    // Load linked StockMovement records when receipt or stock inward exists
    const movementRefIds = [liveGrn?.id, liveInward?.id, sanitized.entity_id].filter(Boolean);
    const inwardNum = firstNonEmpty(newVal.inwardNumber, liveInward?.inward_number);
    const movements = movementRefIds.length
      ? await safeFindMany(prisma.stockMovement, {
          where: {
            OR: [
              { reference_id: { in: movementRefIds } },
              ...(inwardNum ? [{ reference_number: inwardNum }] : []),
            ],
          },
          include: {
            item: { select: { id: true, item_code: true, item_name: true } },
          },
          orderBy: { created_at: 'asc' },
        })
      : [];

    // Related chronological timeline (entity itself + linked GRN / StockInward)
    let relatedEventsRaw = [];
    if (typeof prisma.auditLog?.findMany === 'function') {
      try {
        relatedEventsRaw = await auditRepository.findByEntity(sanitized.entity_type, sanitized.entity_id);
        const extraEntities = [];
        if (newVal.linkedGrnId) extraEntities.push({ entityType: 'receipt_document', entityId: newVal.linkedGrnId });
        if (newVal.stockInwardId) extraEntities.push({ entityType: 'stock_inward', entityId: newVal.stockInwardId });
        if (liveGrn?.stock_inward_id) {
          extraEntities.push({ entityType: 'stock_inward', entityId: liveGrn.stock_inward_id });
        }
        if (liveInward?.goods_receipt_note_id) {
          extraEntities.push({ entityType: 'receipt_document', entityId: liveInward.goods_receipt_note_id });
        }
        for (const extra of extraEntities) {
          const extraRows = await auditRepository.findByEntity(extra.entityType, extra.entityId);
          relatedEventsRaw.push(...extraRows);
        }
      } catch {
        relatedEventsRaw = [];
      }
    }

    const seenEventIds = new Set();
    const relatedEvents = relatedEventsRaw
      .filter((ev) => {
        if (!ev?.id) return false;
        const key = `${ev.log_source || 'audit'}:${ev.id}`;
        if (seenEventIds.has(key)) return false;
        seenEventIds.add(key);
        return true;
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .map(sanitizeAuditLog);

    const items = normalizeDetailItems(sanitized, liveGrn, liveInward, liveEntity, movements);
    const isReceiptContext = Boolean(liveGrn || liveInward || sanitized.grnNumber);
    const totals = isReceiptContext ? computeReceiptTotals(items) : null;

    const attachments = Array.isArray(newVal.attachments) && newVal.attachments.length
      ? newVal.attachments.map((att) => ({
          ...att,
          fileUrl: att.fileUrl || att.url || null,
        }))
      : Array.isArray(liveGrn?.attachments) && liveGrn.attachments.length
        ? liveGrn.attachments.map((att) => ({
            id: att.id,
            category: att.category,
            fileName: att.original_file_name || att.original_name || att.file_name,
            fileUrl: liveGrn?.id && att.id
              ? `/api/v1/receipt-documents/${liveGrn.id}/attachments/${att.id}`
              : att.file_url || null,
            mimeType: att.mime_type,
          }))
        : liveGrn?.attachment_url
          ? [{ fileName: liveGrn.attachment_name || 'Attachment', fileUrl: liveGrn.attachment_url }]
          : liveInward?.document_url
            ? [{ category: 'SUPPORTING_DOCUMENT', fileName: 'Inward Document', fileUrl: liveInward.document_url }]
            : [];

    const stockChangesFromMovements =
      Array.isArray(newVal.stockChanges) && newVal.stockChanges.length
        ? newVal.stockChanges
        : movements.map((mv) => ({
            itemId: mv.item_id,
            sku: mv.item?.item_code || null,
            itemName: mv.item?.item_name || 'Item',
            previousStock: Number(mv.opening_stock ?? 0),
            acceptedQuantityPosted: Number(mv.quantity_in ?? 0),
            changeQuantity: Number(mv.quantity_in ?? 0) - Number(mv.quantity_out ?? 0),
            updatedStock: Number(mv.closing_stock ?? 0),
            movementNumber: mv.movement_number,
          }));

    const stockMovementNumbers = [
      ...new Set(
        [
          ...(Array.isArray(newVal.stockMovementNumbers) ? newVal.stockMovementNumbers : []),
          ...stockChangesFromMovements.map((s) => s.movementNumber),
          ...movements.map((m) => m.movement_number),
        ].filter(Boolean),
      ),
    ];

    const resolvedPo = liveGrn?.purchase_order || null;
    const sections = {
      sectionA_purchaseOrder: {
        purchaseOrderId: firstNonEmpty(newVal.purchaseOrderId, resolvedPo?.id, liveGrn?.purchase_order_id),
        poNumber: firstNonEmpty(sanitized.poNumber, resolvedPo?.po_number),
        poDate: firstNonEmpty(newVal.poDate, resolvedPo?.order_date),
        poStatus: firstNonEmpty(newVal.poStatus, resolvedPo?.status),
        currency: resolvedPo?.currency || newVal.currency || 'INR',
        amount: resolvedPo?.amount !== undefined ? Number(resolvedPo.amount) : newVal.amount ?? null,
        vendorId: firstNonEmpty(sanitized.vendorId, liveGrn?.vendor_id),
        vendorName: firstNonEmpty(sanitized.vendorName, liveGrn?.vendor_name, liveGrn?.vendor?.name),
        vendorCode: firstNonEmpty(newVal.vendorCode, liveGrn?.vendor?.vendor_code),
        orderedItems: extractPoOrderedItems(resolvedPo),
      },
      sectionB_goodsReceiving: {
        grnId: firstNonEmpty(newVal.grnId, liveGrn?.id),
        grnNumber: firstNonEmpty(sanitized.grnNumber, liveGrn?.grn_number),
        receiptDate: firstNonEmpty(newVal.receiptDate, liveGrn?.receipt_date, liveGrn?.created_at),
        warehouseId: firstNonEmpty(sanitized.warehouseId, liveGrn?.warehouse_id, liveInward?.warehouse_id),
        warehouseName: firstNonEmpty(
          sanitized.warehouseName,
          liveGrn?.warehouse?.name,
          liveInward?.warehouse?.name,
        ),
        warehouseCode: firstNonEmpty(
          newVal.warehouseCode,
          liveGrn?.warehouse?.code,
          liveInward?.warehouse?.code,
        ),
        deliveryChallanNo: firstNonEmpty(newVal.deliveryChallanNo, liveGrn?.delivery_challan_no),
        vendorInvoiceNo: firstNonEmpty(
          newVal.vendorInvoiceNo,
          newVal.vendorInvoiceRef,
          liveGrn?.vendor_invoice_no,
        ),
        receivedBy: firstNonEmpty(
          newVal.receivedBy,
          liveGrn?.received_by,
          liveGrn?.receiver_name,
          liveGrn?.created_by ? actorDisplayName(liveGrn.created_by) : null,
        ),
        totalPreviouslyReceivedQuantity: totals?.totalPreviouslyReceivedQuantity ?? null,
        totalCurrentReceivedQuantity: totals?.totalCurrentReceivedQuantity ?? null,
        totalReceivedQuantity: totals?.totalReceivedQuantity ?? null,
      },
      sectionC_qualityInspection: {
        goodsCondition: firstNonEmpty(newVal.goodsCondition, liveGrn?.goods_condition),
        inspectionRemarks: firstNonEmpty(
          newVal.inspectionRemarks,
          liveGrn?.inspection_remarks,
          liveGrn?.approval_remarks,
        ),
        items,
        totals,
      },
      sectionD_inventoryPosting: {
        inventoryPostingStatus: firstNonEmpty(
          newVal.inventory_posting_status,
          liveGrn?.inventory_posting_status,
          liveInward ? 'POSTED' : null,
        ),
        acceptedQuantityPosted:
          totals?.totalInventoryPostedQuantity ??
          roundQty(stockChangesFromMovements.reduce((s, c) => s + toQty(c.changeQuantity, 0), 0)),
        warehouseId: firstNonEmpty(
          sanitized.warehouseId,
          liveInward?.warehouse_id,
          liveGrn?.warehouse_id,
        ),
        warehouseName: firstNonEmpty(
          sanitized.warehouseName,
          liveInward?.warehouse?.name,
          liveGrn?.warehouse?.name,
        ),
        inwardNumber: inwardNum,
        stockInwardId: firstNonEmpty(newVal.stockInwardId, liveInward?.id, liveGrn?.stock_inward_id),
        stockMovementNumbers,
        postingTimestamp: firstNonEmpty(
          newVal.postingTimestamp,
          liveGrn?.inventory_posted_at,
          liveInward?.created_at,
        ),
        stockChanges: stockChangesFromMovements,
      },
      sectionE_approvalHistory: {
        requiredApprovalRole: firstNonEmpty(newVal.requiredApprovalRole, liveGrn?.required_approval_role),
        submittedBy: firstNonEmpty(
          newVal.submittedByName,
          liveGrn?.submitted_by ? actorDisplayName(liveGrn.submitted_by) : null,
        ),
        submittedAt: firstNonEmpty(newVal.submittedAt, liveGrn?.submitted_at),
        verifiedBy: liveGrn?.reviewed_by ? actorDisplayName(liveGrn.reviewed_by) : null,
        verifiedAt: liveGrn?.reviewed_at || null,
        approvedBy: firstNonEmpty(
          newVal.approverName,
          liveGrn?.approved_by ? actorDisplayName(liveGrn.approved_by) : null,
        ),
        approverRole: firstNonEmpty(
          newVal.approverRole,
          liveGrn?.approved_by?.role,
          liveGrn?.required_approval_role,
        ),
        approvedAt: firstNonEmpty(newVal.approvedAt, liveGrn?.approved_at),
        approvalStatus: firstNonEmpty(sanitized.status, liveGrn?.status, liveEntity?.status),
        remarks: firstNonEmpty(
          sanitized.remarks,
          liveGrn?.approval_remarks,
          liveGrn?.rejection_reason,
          liveGrn?.hold_reason,
          newVal.reason,
        ),
        events: relatedEvents,
      },
      sectionF_supportingDocuments: {
        deliveryChallanNo: firstNonEmpty(newVal.deliveryChallanNo, liveGrn?.delivery_challan_no),
        vendorInvoiceNo: firstNonEmpty(
          newVal.vendorInvoiceNo,
          newVal.vendorInvoiceRef,
          liveGrn?.vendor_invoice_no,
        ),
        attachments,
      },
    };

    const transactionDetails = {
      referenceNumber: sanitized.referenceNumber,
      grnNumber: sections.sectionB_goodsReceiving.grnNumber,
      poNumber: sections.sectionA_purchaseOrder.poNumber,
      vendorId: sections.sectionA_purchaseOrder.vendorId,
      vendorName: sections.sectionA_purchaseOrder.vendorName,
      warehouseId: sections.sectionB_goodsReceiving.warehouseId,
      warehouseName: sections.sectionB_goodsReceiving.warehouseName,
      warehouseCode: sections.sectionB_goodsReceiving.warehouseCode,
      sourceWarehouseName: firstNonEmpty(newVal.sourceWarehouseName, liveEntity?.source_warehouse?.name),
      destinationWarehouseName: firstNonEmpty(
        newVal.destinationWarehouseName,
        liveEntity?.destination_warehouse?.name,
      ),
      inwardNumber: inwardNum,
      stockMovementNumbers,
      outwardNumber: firstNonEmpty(sanitized.outwardNumber, liveEntity?.outward_number),
      transferNumber: firstNonEmpty(sanitized.transferNumber, liveEntity?.transfer_number),
      adjustmentNumber: firstNonEmpty(sanitized.adjustmentNumber, liveEntity?.adjustment_number),
      invoiceNumber: firstNonEmpty(sanitized.invoiceNumber, liveEntity?.invoice_number),
      deliveryChallanNo: sections.sectionB_goodsReceiving.deliveryChallanNo,
      vendorInvoiceRef: sections.sectionB_goodsReceiving.vendorInvoiceNo,
      goodsCondition: sections.sectionC_qualityInspection.goodsCondition,
      inspectionRemarks: sections.sectionC_qualityInspection.inspectionRemarks,
      reason: firstNonEmpty(
        newVal.reason,
        newVal.rejectionReason,
        newVal.holdReason,
        liveEntity?.rejection_reason,
        liveEntity?.hold_reason,
        liveEntity?.reason,
      ),
      adjustmentType: firstNonEmpty(newVal.adjustmentType, liveEntity?.reason),
      approverName: sections.sectionE_approvalHistory.approvedBy,
      approverRole: sections.sectionE_approvalHistory.approverRole,
      actorName: firstNonEmpty(
        newVal.actorName,
        sanitized.performed_by ? actorDisplayName(sanitized.performed_by) : null,
      ),
      actorRole: firstNonEmpty(newVal.actorRole, sanitized.performed_by?.role),
      status: sections.sectionE_approvalHistory.approvalStatus,
      items,
      totals,
      attachments,
    };

    return {
      ...sanitized,
      transactionDetails,
      sections,
      relatedEvents,
    };
  }
}

export default new AuditService();
