import prisma from '../../config/prisma.js';
import {
  APPROVED_COMPARISON_STATUSES,
  COMPARISON_STATUS,
  PENDING_COMPARISON_STATUSES,
} from './quotationComparison.constants.js';

let schemaEnsured = false;

export const ensureQuotationComparisonSchema = async () => {
  if (schemaEnsured) return;

  await prisma.$executeRawUnsafe(`
    CREATE SEQUENCE IF NOT EXISTS quotation_comparison_number_seq START WITH 1 INCREMENT BY 1;
  `);

  await prisma.$executeRawUnsafe(`
    CREATE SEQUENCE IF NOT EXISTS vendor_quotation_number_seq START WITH 1 INCREMENT BY 1;
  `);

  await prisma.$executeRawUnsafe(`
    DO $$
    DECLARE
      max_qtn_seq bigint;
      curr_qtn_seq bigint;
    BEGIN
      SELECT COALESCE(MAX((regexp_match(quotation_number, '^QTN-[0-9]{4}-([0-9]+)$'))[1]::bigint), 0)
      INTO max_qtn_seq
      FROM vendor_quotations
      WHERE quotation_number ~ '^QTN-[0-9]{4}-[0-9]+$';

      SELECT last_value INTO curr_qtn_seq FROM vendor_quotation_number_seq;
      IF max_qtn_seq > curr_qtn_seq THEN
        PERFORM setval('vendor_quotation_number_seq', max_qtn_seq, true);
      END IF;
    END $$;
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "quotation_comparisons" (
      "id" TEXT NOT NULL,
      "comparison_number" TEXT NOT NULL,
      "product_request_id" TEXT NOT NULL,
      "department" TEXT NOT NULL,
      "requester_name" TEXT,
      "currency" TEXT NOT NULL DEFAULT 'INR',
      "status" TEXT NOT NULL DEFAULT 'DRAFT',
      "recommended_vendor_id" TEXT,
      "recommended_quotation_id" TEXT,
      "recommended_amount" DECIMAL(14,2),
      "selection_reason" TEXT,
      "comparison_remarks" TEXT,
      "supporting_documents" JSONB,
      "recommended_by_id" TEXT,
      "recommended_at" TIMESTAMP(3),
      "required_approval_role" TEXT,
      "assigned_approver_id" TEXT,
      "submitted_by_id" TEXT,
      "submitted_at" TIMESTAMP(3),
      "reviewed_by_id" TEXT,
      "reviewed_at" TIMESTAMP(3),
      "approved_by_id" TEXT,
      "approved_at" TIMESTAMP(3),
      "rejected_by_id" TEXT,
      "rejected_at" TIMESTAMP(3),
      "approval_remarks" TEXT,
      "rejection_reason" TEXT,
      "return_reason" TEXT,
      "generated_po_id" TEXT,
      "po_generated_at" TIMESTAMP(3),
      "created_by_id" TEXT,
      "deleted_at" TIMESTAMP(3),
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "quotation_comparisons_pkey" PRIMARY KEY ("id")
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "quotation_comparisons_comparison_number_key" ON "quotation_comparisons"("comparison_number");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "quotation_comparisons_product_request_id_idx" ON "quotation_comparisons"("product_request_id");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "quotation_comparisons_status_idx" ON "quotation_comparisons"("status");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "quotation_comparisons_department_idx" ON "quotation_comparisons"("department");
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "vendor_quotations" (
      "id" TEXT NOT NULL,
      "comparison_id" TEXT NOT NULL,
      "vendor_id" TEXT NOT NULL,
      "quotation_number" TEXT NOT NULL,
      "quotation_date" TIMESTAMP(3) NOT NULL,
      "valid_until" TIMESTAMP(3) NOT NULL,
      "payment_terms" TEXT NOT NULL,
      "delivery_timeline" TEXT NOT NULL,
      "delivery_days" INTEGER,
      "warranty" TEXT,
      "warranty_months" INTEGER,
      "remarks" TEXT,
      "currency" TEXT NOT NULL DEFAULT 'INR',
      "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "discount_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "taxable_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "gst_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "delivery_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "other_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "grand_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "pdf_file_name" TEXT,
      "pdf_original_name" TEXT,
      "pdf_file_path" TEXT,
      "pdf_mime_type" TEXT,
      "pdf_file_size" INTEGER,
      "pdf_uploaded_at" TIMESTAMP(3),
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "vendor_quotations_pkey" PRIMARY KEY ("id")
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "vendor_quotations_comparison_id_vendor_id_key" ON "vendor_quotations"("comparison_id", "vendor_id");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "vendor_quotations_comparison_id_idx" ON "vendor_quotations"("comparison_id");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "vendor_quotations_vendor_id_idx" ON "vendor_quotations"("vendor_id");
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "quotation_line_items" (
      "id" TEXT NOT NULL,
      "quotation_id" TEXT NOT NULL,
      "line_number" INTEGER NOT NULL DEFAULT 1,
      "item_name" TEXT NOT NULL,
      "description" TEXT,
      "specifications" TEXT,
      "unit" TEXT,
      "quantity" DECIMAL(14,3) NOT NULL,
      "unit_price" DECIMAL(14,2) NOT NULL,
      "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "taxable_amount" DECIMAL(14,2) NOT NULL,
      "gst_rate" DECIMAL(6,2) NOT NULL DEFAULT 0,
      "gst_amount" DECIMAL(14,2) NOT NULL,
      "delivery_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "other_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
      "final_amount" DECIMAL(14,2) NOT NULL,
      "is_missing" BOOLEAN NOT NULL DEFAULT false,
      "spec_difference" TEXT,
      "is_incomplete" BOOLEAN NOT NULL DEFAULT false,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "quotation_line_items_pkey" PRIMARY KEY ("id")
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "quotation_line_items_quotation_id_idx" ON "quotation_line_items"("quotation_id");
  `);

  await prisma.$executeRawUnsafe(`
    ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "quotation_comparison_id" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "selected_quotation_id" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "purchase_orders_quotation_comparison_id_idx" ON "purchase_orders"("quotation_comparison_id");
  `);

  schemaEnsured = true;
};

const userSelect = {
  select: { id: true, first_name: true, last_name: true, email: true, role: true },
};

export const comparisonInclude = {
  product_request: {
    select: {
      id: true,
      request_number: true,
      requester_id: true,
      requester_name: true,
      requester_email: true,
      department: true,
      product_name: true,
      product_code: true,
      product_description: true,
      unit: true,
      quantity: true,
      ordered_quantity: true,
      estimated_unit_price: true,
      total_estimated_amount: true,
      currency: true,
      priority: true,
      required_date: true,
      request_date: true,
      business_justification: true,
      status: true,
    },
  },
  recommended_vendor: {
    select: {
      id: true,
      name: true,
      vendor_code: true,
      email: true,
      phone: true,
      contact_person: true,
      gst_number: true,
      tax_id: true,
      pan_number: true,
      category: true,
      tax_type: true,
      state: true,
      address: true,
      billing_address: true,
      delivery_address: true,
      address_line1: true,
      address_line2: true,
      city: true,
      district: true,
      zip_code: true,
      country: true,
      payment_terms: true,
      bank_name: true,
      account_holder: true,
      bank_account_no: true,
      ifsc_code: true,
      bank_branch: true,
    },
  },
  created_by: userSelect,
  recommended_by: userSelect,
  submitted_by: userSelect,
  assigned_approver: userSelect,
  reviewed_by: userSelect,
  approved_by: userSelect,
  rejected_by: userSelect,
  quotations: {
    include: {
      vendor: {
        select: {
          id: true,
          name: true,
          vendor_code: true,
          email: true,
          phone: true,
          contact_person: true,
          gst_number: true,
          tax_id: true,
          pan_number: true,
          category: true,
          tax_type: true,
          state: true,
          address: true,
          billing_address: true,
          delivery_address: true,
          address_line1: true,
          address_line2: true,
          city: true,
          district: true,
          zip_code: true,
          country: true,
          payment_terms: true,
          bank_name: true,
          account_holder: true,
          bank_account_no: true,
          ifsc_code: true,
          bank_branch: true,
          status: true,
          approval_status: true,
          is_active: true,
        },
      },
      items: {
        orderBy: { line_number: 'asc' },
      },
    },
    orderBy: { created_at: 'asc' },
  },
  purchase_orders: {
    where: { deleted_at: null },
    select: {
      id: true,
      po_number: true,
      vendor_id: true,
      amount: true,
      currency: true,
      status: true,
      order_date: true,
      created_at: true,
    },
    orderBy: { created_at: 'desc' },
  },
};

class QuotationComparisonRepository {
  async findAll({ where, skip, take }) {
    await ensureQuotationComparisonSchema();
    const [records, total] = await Promise.all([
      prisma.quotationComparison.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
        include: comparisonInclude,
      }),
      prisma.quotationComparison.count({ where }),
    ]);
    return { records, total };
  }

  async getSummary(baseWhere = { deleted_at: null }) {
    await ensureQuotationComparisonSchema();
    const [total, draft, pendingApproval, onHold, returnedForCorrection, approved, rejected, deptRows] = await Promise.all([
      prisma.quotationComparison.count({ where: baseWhere }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: COMPARISON_STATUS.DRAFT },
      }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: { in: PENDING_COMPARISON_STATUSES } },
      }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: COMPARISON_STATUS.ON_HOLD },
      }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: COMPARISON_STATUS.RETURNED_FOR_CORRECTION },
      }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: { in: APPROVED_COMPARISON_STATUSES } },
      }),
      prisma.quotationComparison.count({
        where: { ...baseWhere, status: COMPARISON_STATUS.REJECTED },
      }),
      prisma.quotationComparison.findMany({
        where: baseWhere,
        distinct: ['department'],
        select: { department: true },
        orderBy: { department: 'asc' },
      }),
    ]);

    return {
      total,
      draft,
      pendingApproval,
      onHold,
      returnedForCorrection,
      approved,
      rejected,
      departments: deptRows.map((row) => row.department).filter(Boolean),
    };
  }

  async findById(id) {
    await ensureQuotationComparisonSchema();
    return prisma.quotationComparison.findUnique({
      where: { id },
      include: comparisonInclude,
    });
  }

  async create(data) {
    await ensureQuotationComparisonSchema();
    return prisma.quotationComparison.create({
      data,
      include: comparisonInclude,
    });
  }

  async update(id, data) {
    await ensureQuotationComparisonSchema();
    return prisma.quotationComparison.update({
      where: { id },
      data,
      include: comparisonInclude,
    });
  }

  async updateIfStatus(id, allowedStatuses, data) {
    await ensureQuotationComparisonSchema();
    const result = await prisma.quotationComparison.updateMany({
      where: {
        id,
        deleted_at: null,
        status: { in: allowedStatuses },
      },
      data,
    });
    if (!result || result.count === 0) {
      return null;
    }
    return this.findById(id);
  }

  async findQuotationById(quotationId) {
    await ensureQuotationComparisonSchema();
    return prisma.vendorQuotation.findUnique({
      where: { id: quotationId },
      include: {
        vendor: true,
        items: { orderBy: { line_number: 'asc' } },
        comparison: {
          include: { product_request: true },
        },
      },
    });
  }

  async findQuotationByNumber(quotationNumber, excludeQuotationId = null) {
    await ensureQuotationComparisonSchema();
    if (!quotationNumber || !String(quotationNumber).trim()) return null;
    return prisma.vendorQuotation.findFirst({
      where: {
        quotation_number: { equals: String(quotationNumber).trim(), mode: 'insensitive' },
        ...(excludeQuotationId && { id: { not: excludeQuotationId } }),
        comparison: {
          deleted_at: null,
          status: { not: COMPARISON_STATUS.CANCELLED },
        },
      },
      include: {
        comparison: {
          select: { id: true, comparison_number: true },
        },
      },
    });
  }

  async findDuplicateQuotationNumber({ vendorId, quotationNumber, excludeQuotationId = null }) {
    await ensureQuotationComparisonSchema();
    return prisma.vendorQuotation.findFirst({
      where: {
        vendor_id: vendorId,
        quotation_number: { equals: quotationNumber.trim(), mode: 'insensitive' },
        ...(excludeQuotationId && { id: { not: excludeQuotationId } }),
        comparison: {
          deleted_at: null,
          status: { not: COMPARISON_STATUS.CANCELLED },
        },
      },
      include: {
        comparison: {
          select: { id: true, comparison_number: true },
        },
      },
    });
  }

  async findActiveByProductRequestId(productRequestId, excludeComparisonId = null) {
    await ensureQuotationComparisonSchema();
    return prisma.quotationComparison.findFirst({
      where: {
        product_request_id: productRequestId,
        deleted_at: null,
        status: {
          notIn: [COMPARISON_STATUS.CANCELLED, COMPARISON_STATUS.REJECTED],
        },
        ...(excludeComparisonId && { id: { not: excludeComparisonId } }),
      },
      select: {
        id: true,
        comparison_number: true,
        status: true,
      },
    });
  }

  async transaction(fn) {
    return prisma.$transaction(fn);
  }
}

export default new QuotationComparisonRepository();
