import prisma from '../../config/prisma.js';
import {
  APPROVED_PRODUCT_REQUEST_STATUSES,
  PENDING_PRODUCT_REQUEST_STATUSES,
  PRODUCT_REQUEST_STATUS,
} from './productRequest.constants.js';

let schemaEnsured = false;

export const ensureProductRequestSchema = async () => {
  if (schemaEnsured) return;

  await prisma.$executeRawUnsafe(`
    CREATE SEQUENCE IF NOT EXISTS product_request_number_seq START WITH 1 INCREMENT BY 1;
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "product_requests" (
      "id" TEXT NOT NULL,
      "request_number" TEXT NOT NULL,
      "requester_id" TEXT,
      "requester_name" TEXT NOT NULL,
      "requester_email" TEXT,
      "department" TEXT NOT NULL,
      "product_name" TEXT NOT NULL,
      "product_code" TEXT,
      "product_description" TEXT,
      "unit" TEXT,
      "quantity" DECIMAL(14,3) NOT NULL,
      "ordered_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
      "estimated_unit_price" DECIMAL(14,2) NOT NULL,
      "total_estimated_amount" DECIMAL(14,2) NOT NULL,
      "currency" TEXT NOT NULL DEFAULT 'INR',
      "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
      "required_date" TIMESTAMP(3) NOT NULL,
      "request_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "business_justification" TEXT NOT NULL,
      "attachments" JSONB,
      "status" TEXT NOT NULL DEFAULT 'PENDING_TEAM_LEAD',
      "current_approval_level" TEXT DEFAULT 'TEAM_LEAD',
      "required_approval_role" TEXT NOT NULL DEFAULT 'TEAM_LEAD',
      "clarification_remarks" TEXT,
      "rejection_reason" TEXT,
      "approved_by_id" TEXT,
      "approved_at" TIMESTAMP(3),
      "rejected_by_id" TEXT,
      "rejected_at" TIMESTAMP(3),
      "created_by_id" TEXT,
      "deleted_at" TIMESTAMP(3),
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "product_requests_pkey" PRIMARY KEY ("id")
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "product_requests_request_number_key" ON "product_requests"("request_number");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "product_requests_status_idx" ON "product_requests"("status");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "product_requests_priority_idx" ON "product_requests"("priority");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "product_requests_department_idx" ON "product_requests"("department");
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "product_request_id" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "purchase_orders_product_request_id_idx" ON "purchase_orders"("product_request_id");
  `);

  schemaEnsured = true;
};

const productRequestInclude = {
  requester: {
    select: { id: true, first_name: true, last_name: true, email: true, role: true },
  },
  created_by: {
    select: { id: true, first_name: true, last_name: true, email: true, role: true },
  },
  approved_by: {
    select: { id: true, first_name: true, last_name: true, email: true, role: true },
  },
  rejected_by: {
    select: { id: true, first_name: true, last_name: true, email: true, role: true },
  },
  purchase_orders: {
    where: { deleted_at: null },
    select: {
      id: true,
      po_number: true,
      amount: true,
      currency: true,
      status: true,
      order_date: true,
      created_at: true,
      line_items: true,
      vendor: { select: { id: true, name: true, vendor_code: true } },
    },
    orderBy: { created_at: 'desc' },
  },
};

class ProductRequestRepository {
  async findAll({ where, skip, take }) {
    await ensureProductRequestSchema();
    const [records, total] = await Promise.all([
      prisma.productRequest.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
        include: productRequestInclude,
      }),
      prisma.productRequest.count({ where }),
    ]);

    return { records, total };
  }

  async getSummary(baseWhere = { deleted_at: null }) {
    await ensureProductRequestSchema();
    const [total, pending, approved, rejected, deptRows] = await Promise.all([
      prisma.productRequest.count({ where: baseWhere }),
      prisma.productRequest.count({
        where: { ...baseWhere, status: { in: PENDING_PRODUCT_REQUEST_STATUSES } },
      }),
      prisma.productRequest.count({
        where: { ...baseWhere, status: { in: APPROVED_PRODUCT_REQUEST_STATUSES } },
      }),
      prisma.productRequest.count({
        where: { ...baseWhere, status: PRODUCT_REQUEST_STATUS.REJECTED },
      }),
      prisma.productRequest.findMany({
        where: baseWhere,
        distinct: ['department'],
        select: { department: true },
        orderBy: { department: 'asc' },
      }),
    ]);

    return {
      total,
      pending,
      approved,
      rejected,
      departments: deptRows.map((d) => d.department).filter(Boolean),
    };
  }

  async findById(id) {
    await ensureProductRequestSchema();
    return prisma.productRequest.findUnique({
      where: { id },
      include: productRequestInclude,
    });
  }

  async create(data) {
    await ensureProductRequestSchema();
    return prisma.productRequest.create({
      data,
      include: productRequestInclude,
    });
  }

  async update(id, data) {
    await ensureProductRequestSchema();
    return prisma.productRequest.update({
      where: { id },
      data,
      include: productRequestInclude,
    });
  }
}

export default new ProductRequestRepository();
