import prisma from '../../config/prisma.js';

const poInclude = {
  vendor: true,
  grns: {
    where: { deleted_at: null },
    include: {
      items: { orderBy: { created_at: 'asc' } },
      delivery_challan: {
        include: {
          items: { orderBy: { created_at: 'asc' } },
        },
      },
    },
    orderBy: { created_at: 'desc' },
    take: 5,
  },
  delivery_challans: {
    where: { deleted_at: null },
    include: {
      items: { orderBy: { created_at: 'asc' } },
    },
    orderBy: { created_at: 'desc' },
    take: 5,
  },
  invoices: { where: { deleted_at: null }, select: { id: true, invoice_number: true, amount: true, status: true } },
  installments: { orderBy: { installment_number: 'asc' } },
  created_by: {
    select: { id: true, email: true, first_name: true, last_name: true, role: true },
  },
  product_request: {
    select: {
      id: true,
      request_number: true,
      status: true,
      quantity: true,
      ordered_quantity: true,
      product_name: true,
      product_code: true,
      product_description: true,
      unit: true,
      department: true,
      requester_name: true,
      requester_email: true,
      required_date: true,
      business_justification: true,
      priority: true,
    },
  },
  quotation_comparison: {
    select: {
      id: true,
      comparison_number: true,
      status: true,
      recommended_amount: true,
      recommended_vendor_id: true,
      recommended_quotation_id: true,
      department: true,
      requester_name: true,
      approved_at: true,
      approved_by_id: true,
    },
  },
  selected_quotation: {
    select: {
      id: true,
      quotation_number: true,
      quotation_date: true,
      valid_until: true,
      payment_terms: true,
      delivery_timeline: true,
      delivery_days: true,
      warranty: true,
      warranty_months: true,
      subtotal: true,
      discount_total: true,
      taxable_total: true,
      gst_total: true,
      delivery_charges: true,
      other_charges: true,
      grand_total: true,
      pdf_original_name: true,
      items: { orderBy: { line_number: 'asc' } },
    },
  },
};

class PurchaseOrderRepository {
  async create(data) {
    return prisma.purchaseOrder.create({ data, include: poInclude });
  }

  async findAll({ where, skip, take }) {
    const [purchaseOrders, total, aggregate, availableCount] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
        include: poInclude,
      }),
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.aggregate({
        where,
        _sum: { amount: true },
      }),
      prisma.purchaseOrder.count({
        where: {
          ...where,
          status: { not: 'cancelled' },
        },
      }),
    ]);

    return {
      purchaseOrders,
      total,
      totalValue: Number(aggregate._sum.amount || 0),
      availableCount,
    };
  }

  async findById(id) {
    return prisma.purchaseOrder.findUnique({
      where: { id },
      include: poInclude,
    });
  }

  async update(id, data) {
    return prisma.purchaseOrder.update({
      where: { id },
      data,
      include: poInclude,
    });
  }

  async transaction(callback, options = {}) {
    return prisma.$transaction(callback, {
      maxWait: 10000,
      timeout: 30000,
      ...options,
    });
  }
}

export default new PurchaseOrderRepository();
