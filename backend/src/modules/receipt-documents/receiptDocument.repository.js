import prisma from '../../config/prisma.js';
import {
  ACCEPTED_RECEIPT_STATUSES,
  OPEN_IN_PROGRESS_RECEIPT_STATUSES,
  RECEIPT_STATUS,
} from './receiptDocument.constants.js';

let schemaReadyPromise = null;

export const ensureReceiptDocumentSchema = async () => {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      try {
        await prisma.$executeRawUnsafe(`
          ALTER TABLE "goods_receipt_notes"
            ADD COLUMN IF NOT EXISTS "warehouse_id" TEXT,
            ADD COLUMN IF NOT EXISTS "department" TEXT,
            ADD COLUMN IF NOT EXISTS "requested_by" TEXT,
            ADD COLUMN IF NOT EXISTS "vendor_invoice_no" TEXT,
            ADD COLUMN IF NOT EXISTS "delivery_reference" TEXT,
            ADD COLUMN IF NOT EXISTS "goods_condition" TEXT DEFAULT 'GOOD_CONDITION',
            ADD COLUMN IF NOT EXISTS "supporting_documents" JSONB,
            ADD COLUMN IF NOT EXISTS "required_approval_role" TEXT,
            ADD COLUMN IF NOT EXISTS "assigned_approver_id" TEXT,
            ADD COLUMN IF NOT EXISTS "submitted_by_id" TEXT,
            ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMP(3),
            ADD COLUMN IF NOT EXISTS "reviewed_by_id" TEXT,
            ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMP(3),
            ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT,
            ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3),
            ADD COLUMN IF NOT EXISTS "rejected_by_id" TEXT,
            ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMP(3),
            ADD COLUMN IF NOT EXISTS "approval_remarks" TEXT,
            ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT,
            ADD COLUMN IF NOT EXISTS "return_reason" TEXT,
            ADD COLUMN IF NOT EXISTS "updated_by_id" TEXT,
            ADD COLUMN IF NOT EXISTS "inventory_posting_status" TEXT NOT NULL DEFAULT 'PENDING',
            ADD COLUMN IF NOT EXISTS "inventory_posted_at" TIMESTAMP(3),
            ADD COLUMN IF NOT EXISTS "inventory_error" TEXT,
            ADD COLUMN IF NOT EXISTS "stock_inward_id" TEXT;
        `);
        await prisma.$executeRawUnsafe(`
          ALTER TABLE "goods_receipt_items"
            ADD COLUMN IF NOT EXISTS "item_code" TEXT,
            ADD COLUMN IF NOT EXISTS "unit" TEXT DEFAULT 'PCS',
            ADD COLUMN IF NOT EXISTS "inventory_item_id" TEXT,
            ADD COLUMN IF NOT EXISTS "previously_received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS "pending_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS "item_condition" TEXT DEFAULT 'GOOD_CONDITION',
            ADD COLUMN IF NOT EXISTS "inspection_remarks" TEXT;
        `);
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "receipt_attachments" (
            "id" TEXT NOT NULL,
            "goods_receipt_note_id" TEXT NOT NULL,
            "purchase_order_id" TEXT NOT NULL,
            "category" TEXT NOT NULL,
            "original_file_name" TEXT NOT NULL,
            "file_name" TEXT NOT NULL,
            "storage_path" TEXT NOT NULL,
            "mime_type" TEXT NOT NULL,
            "file_size" INTEGER NOT NULL,
            "uploaded_by_id" TEXT,
            "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT "receipt_attachments_pkey" PRIMARY KEY ("id")
          );
        `);
        await prisma.$executeRawUnsafe(
          `CREATE SEQUENCE IF NOT EXISTS receipt_document_number_seq START WITH 1 INCREMENT BY 1;`,
        );
      } catch (err) {
        schemaReadyPromise = null;
        throw err;
      }
    })();
  }
  return schemaReadyPromise;
};

const userSelect = {
  id: true,
  first_name: true,
  last_name: true,
  email: true,
  role: true,
  employee_id: true,
};

export const RECEIPT_LIST_INCLUDE = {
  vendor: {
    select: {
      id: true,
      name: true,
      vendor_code: true,
      gst_number: true,
      email: true,
      phone: true,
      address: true,
    },
  },
  purchase_order: {
    select: {
      id: true,
      po_number: true,
      department: true,
      requester: true,
      buyer: true,
      order_date: true,
      expected_delivery_date: true,
      amount: true,
      currency: true,
      status: true,
    },
  },
  warehouse: {
    select: {
      id: true,
      code: true,
      name: true,
      address: true,
      city: true,
      state: true,
      status: true,
    },
  },
  created_by: { select: userSelect },
  assigned_approver: { select: userSelect },
  approved_by: { select: userSelect },
  items: {
    orderBy: { created_at: 'asc' },
  },
  attachments: {
    orderBy: { uploaded_at: 'desc' },
    select: {
      id: true,
      category: true,
      original_file_name: true,
      mime_type: true,
      file_size: true,
      uploaded_at: true,
    },
  },
};

export const RECEIPT_DETAIL_INCLUDE = {
  ...RECEIPT_LIST_INCLUDE,
  purchase_order: {
    select: {
      ...RECEIPT_LIST_INCLUDE.purchase_order.select,
      description: true,
      line_items: true,
    },
  },
  updated_by: { select: userSelect },
  submitted_by: { select: userSelect },
  reviewed_by: { select: userSelect },
  rejected_by: { select: userSelect },
  delivery_challan: {
    select: {
      id: true,
      delivery_challan_number: true,
      delivery_date: true,
      vehicle_details: true,
      status: true,
    },
  },
  items: {
    orderBy: { created_at: 'asc' },
    include: {
      inventory_item: {
        select: {
          id: true,
          item_code: true,
          item_name: true,
          uom: true,
          category: true,
        },
      },
    },
  },
  attachments: {
    orderBy: { uploaded_at: 'desc' },
    include: {
      uploaded_by: { select: userSelect },
    },
  },
  stock_inwards: {
    orderBy: { created_at: 'desc' },
    include: {
      warehouse: {
        select: { id: true, code: true, name: true },
      },
      created_by: { select: userSelect },
      items: {
        include: {
          item: {
            select: {
              id: true,
              item_code: true,
              item_name: true,
              uom: true,
            },
          },
        },
      },
    },
  },
};

class ReceiptDocumentRepository {
  async generateReceiptNumber(tx = prisma) {
    try {
      const res = await tx.$queryRawUnsafe(
        `SELECT nextval('receipt_document_number_seq')::text AS seq`,
      );
      const seq = String(res?.[0]?.seq || '1').padStart(5, '0');
      return `GRN-${new Date().getFullYear()}-${seq}`;
    } catch {
      try {
        await tx.$executeRawUnsafe(
          `CREATE SEQUENCE IF NOT EXISTS receipt_document_number_seq START WITH 1 INCREMENT BY 1;`,
        );
        const res = await tx.$queryRawUnsafe(
          `SELECT nextval('receipt_document_number_seq')::text AS seq`,
        );
        const seq = String(res?.[0]?.seq || '1').padStart(5, '0');
        return `GRN-${new Date().getFullYear()}-${seq}`;
      } catch {
        const rand = Math.floor(10000 + Math.random() * 90000);
        return `GRN-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}${rand}`.slice(0, 22);
      }
    }
  }

  buildWhereClause(filters = {}) {
    const where = { deleted_at: null };

    if (filters.vendorId) where.vendor_id = filters.vendorId;
    if (filters.warehouseId) where.warehouse_id = filters.warehouseId;
    if (filters.purchaseOrderId) where.purchase_order_id = filters.purchaseOrderId;

    if (filters.department) {
      where.OR = [
        { department: { equals: filters.department, mode: 'insensitive' } },
        { purchase_order: { department: { equals: filters.department, mode: 'insensitive' } } },
      ];
    }

    if (filters.status) {
      const upper = String(filters.status).trim().toUpperCase();
      if (upper === RECEIPT_STATUS.PENDING_VERIFICATION) {
        where.status = {
          in: [
            RECEIPT_STATUS.SUBMITTED,
            'submitted',
            RECEIPT_STATUS.PENDING_VERIFICATION,
            'pending_verification',
            RECEIPT_STATUS.UNDER_REVIEW,
            'under_review',
          ],
        };
      } else if (upper === RECEIPT_STATUS.DRAFT) {
        where.status = { in: [RECEIPT_STATUS.DRAFT, 'draft'] };
      } else if (upper === RECEIPT_STATUS.ACCEPTED) {
        where.status = { in: [RECEIPT_STATUS.ACCEPTED, 'accepted', 'APPROVED', 'approved', 'completed'] };
      } else {
        where.status = { in: [upper, upper.toLowerCase()] };
      }
    }

    if (filters.dateFrom || filters.dateTo) {
      const range = {};
      if (filters.dateFrom) range.gte = new Date(filters.dateFrom);
      if (filters.dateTo) {
        const end = new Date(filters.dateTo);
        end.setHours(23, 59, 59, 999);
        range.lte = end;
      }
      where.receipt_date = range;
    }

    if (filters.search) {
      const q = String(filters.search).trim();
      const searchClauses = [
        { grn_number: { contains: q, mode: 'insensitive' } },
        { vendor_name: { contains: q, mode: 'insensitive' } },
        { delivery_challan_no: { contains: q, mode: 'insensitive' } },
        { purchase_order: { po_number: { contains: q, mode: 'insensitive' } } },
        { vendor: { name: { contains: q, mode: 'insensitive' } } },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchClauses }];
        delete where.OR;
      } else {
        where.OR = searchClauses;
      }
    }

    return where;
  }

  async findMany(filters = {}) {
    await ensureReceiptDocumentSchema();
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(100, Math.max(1, Number(filters.limit || 10)));
    const skip = (page - 1) * limit;
    const where = this.buildWhereClause(filters);

    const [items, total] = await Promise.all([
      prisma.goodsReceiptNote.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ created_at: 'desc' }],
        include: RECEIPT_LIST_INCLUDE,
      }),
      prisma.goodsReceiptNote.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getDashboardSummary() {
    await ensureReceiptDocumentSchema();
    const base = { deleted_at: null };
    const [
      totalReceipts,
      draftCount,
      pendingVerificationCount,
      acceptedCount,
      partiallyAcceptedCount,
      rejectedCount,
      returnedCount,
      cancelledCount,
    ] = await Promise.all([
      prisma.goodsReceiptNote.count({ where: base }),
      prisma.goodsReceiptNote.count({
        where: { ...base, status: { in: [RECEIPT_STATUS.DRAFT, 'draft'] } },
      }),
      prisma.goodsReceiptNote.count({
        where: {
          ...base,
          status: {
            in: [
              RECEIPT_STATUS.SUBMITTED,
              'submitted',
              RECEIPT_STATUS.PENDING_VERIFICATION,
              'pending_verification',
              RECEIPT_STATUS.UNDER_REVIEW,
              'under_review',
            ],
          },
        },
      }),
      prisma.goodsReceiptNote.count({
        where: { ...base, status: { in: [RECEIPT_STATUS.ACCEPTED, 'accepted', 'completed'] } },
      }),
      prisma.goodsReceiptNote.count({
        where: { ...base, status: { in: [RECEIPT_STATUS.PARTIALLY_ACCEPTED, 'partially_accepted'] } },
      }),
      prisma.goodsReceiptNote.count({
        where: { ...base, status: { in: [RECEIPT_STATUS.REJECTED, 'rejected'] } },
      }),
      prisma.goodsReceiptNote.count({
        where: {
          ...base,
          status: { in: [RECEIPT_STATUS.RETURNED_FOR_CORRECTION, 'returned_for_correction'] },
        },
      }),
      prisma.goodsReceiptNote.count({
        where: { ...base, status: { in: [RECEIPT_STATUS.CANCELLED, 'cancelled'] } },
      }),
    ]);

    return {
      totalReceipts,
      draftCount,
      pendingVerificationCount,
      acceptedCount,
      partiallyAcceptedCount,
      rejectedCount,
      returnedCount,
      cancelledCount,
    };
  }

  async findById(id, tx = prisma) {
    await ensureReceiptDocumentSchema();
    return tx.goodsReceiptNote.findFirst({
      where: { id, deleted_at: null },
      include: RECEIPT_DETAIL_INCLUDE,
    });
  }

  async findPurchaseOrderReceipts(purchaseOrderId, excludeReceiptId = null, tx = prisma) {
    return tx.goodsReceiptNote.findMany({
      where: {
        purchase_order_id: purchaseOrderId,
        deleted_at: null,
        ...(excludeReceiptId ? { id: { not: excludeReceiptId } } : {}),
        status: {
          in: [...ACCEPTED_RECEIPT_STATUSES, ...OPEN_IN_PROGRESS_RECEIPT_STATUSES],
        },
      },
      include: {
        items: true,
      },
      orderBy: { created_at: 'asc' },
    });
  }

  async getVerificationHistory(receiptId) {
    return prisma.approvalLog.findMany({
      where: {
        entity_type: { in: ['receipt_document', 'goods_receipt_note', 'grn'] },
        entity_id: receiptId,
      },
      include: {
        performed_by: { select: userSelect },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getAuditHistory(receiptId) {
    return prisma.auditLog.findMany({
      where: {
        entity_type: { in: ['receipt_document', 'goods_receipt_note', 'grn'] },
        entity_id: receiptId,
      },
      include: {
        performed_by: { select: userSelect },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getStockMovementsForReceipt(receiptId, inwardIds = []) {
    const orClauses = [{ reference_id: receiptId }];
    if (inwardIds.length > 0) {
      orClauses.push({ reference_id: { in: inwardIds } });
    }
    return prisma.stockMovement.findMany({
      where: { OR: orClauses },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        item: { select: { id: true, item_code: true, item_name: true, uom: true } },
        performed_by: { select: userSelect },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async findAttachmentById(receiptId, attachmentId) {
    await ensureReceiptDocumentSchema();
    return prisma.receiptAttachment.findFirst({
      where: {
        id: attachmentId,
        goods_receipt_note_id: receiptId,
      },
      include: {
        uploaded_by: { select: userSelect },
      },
    });
  }
}

export default new ReceiptDocumentRepository();
