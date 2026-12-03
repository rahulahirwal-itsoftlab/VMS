import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import prisma from '../src/config/prisma.js';
import dashboardRepository from '../src/modules/dashboard/dashboard.repository.js';
import dashboardService from '../src/modules/dashboard/dashboard.service.js';

const root = path.resolve(process.cwd(), '..');

test('CaseManagerDashboard repository - computes module-aligned cards, procurement statistics, and sorted recent activities', async () => {
  const original = {
    vendorCount: prisma.vendor.count,
    vendorGroupBy: prisma.vendor.groupBy,
    vendorFindMany: prisma.vendor.findMany,
    poCount: prisma.purchaseOrder.count,
    poFindMany: prisma.purchaseOrder.findMany,
    grnCount: prisma.goodsReceiptNote.count,
    grnFindMany: prisma.goodsReceiptNote.findMany,
    dcCount: prisma.deliveryChallan.count,
    dcFindMany: prisma.deliveryChallan.findMany,
    invoiceCount: prisma.invoice.count,
    invoiceGroupBy: prisma.invoice.groupBy,
    invoiceFindMany: prisma.invoice.findMany,
    matchFindMany: prisma.threeWayMatch.findMany,
    paymentCount: prisma.payment.count,
    paymentGroupBy: prisma.payment.groupBy,
    paymentFindMany: prisma.payment.findMany,
    notificationFindMany: prisma.notification.findMany,
    queryRawUnsafe: prisma.$queryRawUnsafe,
  };

  let vendorCountCall = 0;
  let poCountCall = 0;
  let invoiceCountCall = 0;
  let paymentCountCall = 0;
  const capturedVendorWhere = [];
  const capturedPoWhere = [];
  const capturedGrnWhere = [];

  prisma.vendor.count = async ({ where }) => {
    capturedVendorWhere.push(where);
    vendorCountCall += 1;
    return [12, 9, 1, 2][vendorCountCall - 1] ?? 0;
  };
  prisma.vendor.groupBy = async () => [
    { status: 'active', _count: { id: 9 } },
    { status: 'pending', _count: { id: 2 } },
    { status: 'blocked', _count: { id: 1 } },
  ];
  prisma.vendor.findMany = async () => [
    { id: 'v1', name: 'Acme Corp', vendor_code: 'VND-0001', status: 'active', created_at: new Date('2026-12-01T10:00:00Z') },
  ];

  prisma.purchaseOrder.count = async ({ where }) => {
    capturedPoWhere.push(where);
    poCountCall += 1;
    return [15, 4, 9, 2][poCountCall - 1] ?? 0;
  };
  prisma.purchaseOrder.findMany = async () => [
    { id: 'po1', po_number: 'PO-2026-0001', status: 'created', created_at: new Date('2026-12-02T09:00:00Z'), vendor: { name: 'Acme Corp', vendor_code: 'VND-0001' } },
  ];

  prisma.goodsReceiptNote.count = async ({ where }) => {
    capturedGrnWhere.push(where);
    return 7;
  };
  prisma.goodsReceiptNote.findMany = async () => [
    { id: 'grn1', grn_number: 'GRN-2026-0007', vendor_name: 'Acme Corp', status: 'created', created_at: new Date('2026-12-02T11:00:00Z'), vendor: { name: 'Acme Corp' } },
  ];

  prisma.deliveryChallan.count = async () => 5;
  prisma.deliveryChallan.findMany = async () => [
    { id: 'dc1', delivery_challan_number: 'DC-2026-0005', vendor_name: 'Acme Corp', status: 'created', delivery_status: 'CREATED', created_at: new Date('2026-12-02T08:00:00Z'), vendor: { name: 'Acme Corp' } },
  ];

  prisma.invoice.count = async () => {
    invoiceCountCall += 1;
    return [20, 1, 5, 6, 11, 2, 1][invoiceCountCall - 1] ?? 0;
  };
  prisma.invoice.groupBy = async () => [
    { status: 'APPROVED', _count: { id: 11 } },
    { status: 'PENDING_TEAM_LEAD', _count: { id: 6 } },
    { status: 'REJECTED', _count: { id: 2 } },
  ];
  prisma.invoice.findMany = async () => [
    { id: 'inv1', invoice_number: 'INV-2026-0010', status: 'PENDING_TEAM_LEAD', created_at: new Date('2026-12-02T12:00:00Z'), vendor: { name: 'Acme Corp' } },
  ];

  prisma.threeWayMatch.findMany = async () => [
    { id: 'm1', status: 'MATCHED', completed_at: new Date('2026-12-02T12:30:00Z'), created_at: new Date('2026-12-02T12:00:00Z'), updated_at: new Date('2026-12-02T12:30:00Z'), invoice: { invoice_number: 'INV-2026-0010', vendor: { name: 'Acme Corp' } }, purchase_order: { po_number: 'PO-2026-0001' } },
  ];

  prisma.payment.count = async () => {
    paymentCountCall += 1;
    return [14, 3, 2, 8, 1][paymentCountCall - 1] ?? 0;
  };
  prisma.payment.groupBy = async () => [
    { status: 'SUCCESS', _count: { id: 8 } },
    { status: 'PENDING', _count: { id: 3 } },
    { status: 'PROCESSING', _count: { id: 2 } },
    { status: 'FAILED', _count: { id: 1 } },
  ];
  prisma.payment.findMany = async () => [
    { id: 'pay1', payment_number: 'PAY-2026-0014', status: 'SUCCESS', payment_date: new Date('2026-12-02T13:00:00Z'), created_at: new Date('2026-12-02T12:45:00Z'), updated_at: new Date('2026-12-02T13:00:00Z'), vendor: { name: 'Acme Corp' }, invoice: { invoice_number: 'INV-2026-0010' } },
  ];

  prisma.notification.findMany = async () => [];
  prisma.$queryRawUnsafe = async () => [];

  try {
    const result = await dashboardService.getRoleDashboard(
      { id: 'cm-user-1', role: 'CASE_MANAGER' },
      { preset: 'last30', groupBy: 'day' },
    );

    assert.equal(result.cards.totalVendors, 12);
    assert.equal(result.cards.totalPurchaseOrders, 15);
    assert.equal(result.cards.pendingInvoices, 6);
    assert.equal(result.cards.totalReceivedGoods, 7);
    assert.equal(result.cards.totalDeliveryChallans, 5);
    assert.equal(result.cards.pendingPayments, 3);

    // Vendor scope aligns with vendor.service.js (includes active/approved + created_by_id)
    assert.ok(Array.isArray(capturedVendorWhere[0].OR));
    assert.equal(capturedVendorWhere[0].deleted_at, null);

    // PO scope aligns with po.service.js (deleted_at: null + created_by_id)
    assert.equal(capturedPoWhere[0].deleted_at, null);
    assert.equal(capturedPoWhere[0].created_by_id, 'cm-user-1');

    // GRN scope aligns with Case Manager receipt documents
    assert.equal(capturedGrnWhere[0].deleted_at, null);

    // Statistics match cards
    assert.deepEqual(result.statistics.purchaseOrders, {
      total: 15,
      approved: 9,
      pending: 4,
      cancelled: 2,
    });
    assert.deepEqual(result.statistics.invoices, {
      total: 20,
      pending: 6,
      approved: 11,
      rejected: 2,
      cancelled: 1,
      draft: 1,
    });
    assert.deepEqual(result.statistics.payments, {
      total: 14,
      pending: 3,
      completed: 8,
      failed: 1,
      processing: 2,
    });

    // Recent activity sorted newest-first and covers all procurement types
    assert.equal(result.recentActivity.length, 7);
    assert.equal(result.recentActivity[0].entity_type, 'payment');
    assert.equal(result.recentActivity[0].description, 'Payment processed');
    assert.equal(result.recentActivity[1].entity_type, 'three_way_match');
    assert.equal(result.recentActivity[2].entity_type, 'invoice');
    assert.equal(result.recentActivity[3].entity_type, 'grn');
    assert.equal(result.recentActivity[4].entity_type, 'purchase_order');
    assert.equal(result.recentActivity[5].entity_type, 'delivery_challan');
    assert.equal(result.recentActivity[6].entity_type, 'vendor');
  } finally {
    prisma.vendor.count = original.vendorCount;
    prisma.vendor.groupBy = original.vendorGroupBy;
    prisma.vendor.findMany = original.vendorFindMany;
    prisma.purchaseOrder.count = original.poCount;
    prisma.purchaseOrder.findMany = original.poFindMany;
    prisma.goodsReceiptNote.count = original.grnCount;
    prisma.goodsReceiptNote.findMany = original.grnFindMany;
    prisma.deliveryChallan.count = original.dcCount;
    prisma.deliveryChallan.findMany = original.dcFindMany;
    prisma.invoice.count = original.invoiceCount;
    prisma.invoice.groupBy = original.invoiceGroupBy;
    prisma.invoice.findMany = original.invoiceFindMany;
    prisma.threeWayMatch.findMany = original.matchFindMany;
    prisma.payment.count = original.paymentCount;
    prisma.payment.groupBy = original.paymentGroupBy;
    prisma.payment.findMany = original.paymentFindMany;
    prisma.notification.findMany = original.notificationFindMany;
    prisma.$queryRawUnsafe = original.queryRawUnsafe;
  }
});

test('CaseManagerDashboard repository - returns clean empty datasets without null errors', async () => {
  const original = {
    vendorFindMany: prisma.vendor.findMany,
    poFindMany: prisma.purchaseOrder.findMany,
    grnFindMany: prisma.goodsReceiptNote.findMany,
    dcFindMany: prisma.deliveryChallan.findMany,
    invoiceFindMany: prisma.invoice.findMany,
    matchFindMany: prisma.threeWayMatch.findMany,
    paymentFindMany: prisma.payment.findMany,
  };

  prisma.vendor.findMany = async () => [];
  prisma.purchaseOrder.findMany = async () => [];
  prisma.goodsReceiptNote.findMany = async () => [];
  prisma.deliveryChallan.findMany = async () => [];
  prisma.invoice.findMany = async () => [];
  prisma.threeWayMatch.findMany = async () => [];
  prisma.payment.findMany = async () => [];

  try {
    const emptyActivity = await dashboardRepository.getCaseManagerRecentActivity('cm-empty', 10);
    assert.deepEqual(emptyActivity, []);
  } finally {
    prisma.vendor.findMany = original.vendorFindMany;
    prisma.purchaseOrder.findMany = original.poFindMany;
    prisma.goodsReceiptNote.findMany = original.grnFindMany;
    prisma.deliveryChallan.findMany = original.dcFindMany;
    prisma.invoice.findMany = original.invoiceFindMany;
    prisma.threeWayMatch.findMany = original.matchFindMany;
    prisma.payment.findMany = original.paymentFindMany;
  }
});

test('CaseManagerDashboard UI - renders required cards, navigation, activities, charts, and no fake data', () => {
  const source = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'components', 'dashboard', 'roleDashboards', 'CaseManagerDashboard.jsx'),
    'utf8',
  );

  for (const label of [
    'Total Vendors',
    'Total Purchase Orders',
    'Pending Invoices',
    'Received Goods',
    'Pending Payments',
    'Recent Activities',
    'Procurement Statistics',
    'Purchase Order Statistics',
    'Invoice Statistics',
    'Payment Statistics',
  ]) {
    assert.ok(source.includes(label), `Expected UI text: ${label}`);
  }

  for (const route of ['/vendors', '/purchase-orders', '/invoices', '/receipt-documents', '/payments']) {
    assert.ok(source.includes(`navigate("${route}")`), `Expected card navigation to ${route}`);
  }

  assert.doesNotMatch(source, /mock|fake|dummy|sample|placeholder|Math\.random|staticData|fallbackData/i);
});
