import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { ROLES } from '../src/zodSchema/index.js';
import { ROLE_PERMISSIONS as BACKEND_ROLE_PERMISSIONS } from '../src/modules/auth/role-permissions.js';
import { ROLE_PERMISSIONS as FRONTEND_ROLE_PERMISSIONS } from '../../frontend/src/config/permissions.js';
import approvalRepository from '../src/modules/approvals/approval.repository.js';
import notificationService from '../src/modules/notifications/notification.service.js';
import productRequestRepository from '../src/modules/product-requests/productRequest.repository.js';
import quotationComparisonRepository from '../src/modules/quotation-comparisons/quotationComparison.repository.js';
import receiptDocumentRepository from '../src/modules/receipt-documents/receiptDocument.repository.js';
import paymentApprovalRepository from '../src/modules/payment-approvals/payment-approval.repository.js';
import paymentRepository from '../src/modules/payments/payment.repository.js';
import { compareThreeWayDocuments } from '../src/modules/three-way-matching/matching.utils.js';

const invokeApp = ({ method = 'GET', url, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const chunks = [];

    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    const serialized =
      body !== null && body !== undefined
        ? typeof body === 'string'
          ? body
          : JSON.stringify(body)
        : null;

    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(serialized
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(serialized)),
          }
        : {}),
    };

    const res = new http.ServerResponse(req);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = raw ? JSON.parse(raw) : null;
      } catch {
        json = raw;
      }
      resolve({ status: res.statusCode, headers: res.getHeaders(), json });
      return origEnd(chunk, encoding, cb);
    };

    res.assignSocket(socket);
    if (serialized) req.push(serialized);
    req.push(null);

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

const UUIDS = {
  ADMIN: 'a1000000-0000-4000-8000-000000000001',
  CM: 'a1000000-0000-4000-8000-000000000002',
  TL: 'a1000000-0000-4000-8000-000000000003',
  MGR: 'a1000000-0000-4000-8000-000000000004',
  FH: 'a1000000-0000-4000-8000-000000000005',
  VENDOR_1: 'b1000000-0000-4000-8000-000000000001',
  VENDOR_2: 'b1000000-0000-4000-8000-000000000002',
  WAREHOUSE_1: 'c1000000-0000-4000-8000-000000000001',
  ITEM_1: 'd1000000-0000-4000-8000-000000000001',
  PR_1: 'e1000000-0000-4000-8000-000000000001',
  COMP_1: 'f1000000-0000-4000-8000-000000000001',
  Q_1: 'f2000000-0000-4000-8000-000000000001',
  Q_2: 'f2000000-0000-4000-8000-000000000002',
  PO_1: '11000000-0000-4000-8000-000000000001',
  PO_CANCELLED: '11000000-0000-4000-8000-000000000002',
  RECEIPT_1: '22000000-0000-4000-8000-000000000001',
  RECEIPT_2: '22000000-0000-4000-8000-000000000002',
  DC_1: '33000000-0000-4000-8000-000000000001',
  GRN_1: '44000000-0000-4000-8000-000000000001',
  INV_1: '55000000-0000-4000-8000-000000000001',
  MATCH_1: '66000000-0000-4000-8000-000000000001',
  PA_1: '77000000-0000-4000-8000-000000000001',
  PAY_1: '88000000-0000-4000-8000-000000000001',
};

const USERS = {
  [UUIDS.ADMIN]: { id: UUIDS.ADMIN, email: 'test.admin@vms.test', role: ROLES.SUPER_ADMIN, first_name: 'Test', last_name: 'Admin', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.CM]: { id: UUIDS.CM, email: 'test.cm@vms.test', role: ROLES.CASE_MANAGER, first_name: 'Test', last_name: 'CaseManager', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.TL]: { id: UUIDS.TL, email: 'test.tl@vms.test', role: ROLES.TEAM_LEAD, first_name: 'Test', last_name: 'TeamLead', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.MGR]: { id: UUIDS.MGR, email: 'test.mgr@vms.test', role: ROLES.MANAGER, first_name: 'Test', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.FH]: { id: UUIDS.FH, email: 'test.fh@vms.test', role: ROLES.FINANCE_HEAD, first_name: 'Test', last_name: 'FinanceHead', status: 'ACTIVE', deleted_at: null, must_change_password: false },
};

const tokenFor = (u) => generateAuthTokens(u.id, u.role).accessToken;

test('RBAC Parity - backend and frontend role permissions align across all 5 canonical roles', () => {
  for (const role of [ROLES.CASE_MANAGER, ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD]) {
    const bSet = new Set(BACKEND_ROLE_PERMISSIONS[role]);
    const fSet = new Set(FRONTEND_ROLE_PERMISSIONS[role]);
    assert.deepEqual([...bSet].sort(), [...fSet].sort(), `Permissions mismatch for ${role}`);
  }
  assert.equal(BACKEND_ROLE_PERMISSIONS[ROLES.SUPER_ADMIN].includes('VIEW_APPROVALS'), true);
  assert.equal(FRONTEND_ROLE_PERMISSIONS[ROLES.SUPER_ADMIN].includes('VIEW_APPROVALS'), true);
});

test('Security & Warehouse Auth - unauthenticated /api/v1/warehouse requests are rejected with 401 while explicit demo header succeeds', async () => {
  const origUserFindFirst = prisma.user.findFirst;
  const origWarehouseFindMany = prisma.warehouse.findMany;
  const origWarehouseCount = prisma.warehouse.count;

  prisma.user.findFirst = async () => USERS[UUIDS.ADMIN];
  prisma.warehouse.findMany = async () => [{ id: UUIDS.WAREHOUSE_1, code: 'WH-TEST-01', name: 'Test Main Warehouse', is_active: true }];
  prisma.warehouse.count = async () => 1;

  try {
    const unauth = await invokeApp({ method: 'GET', url: '/api/v1/warehouse/warehouses' });
    assert.equal(unauth.status, 401, 'Unauthenticated request without JWT or demo header must return 401');

    const demoRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/warehouse/warehouses',
      headers: { 'x-warehouse-demo': 'true' },
    });
    assert.equal(demoRes.status, 200, 'Explicit x-warehouse-demo header should authenticate Warehouse demo portal');
  } finally {
    prisma.user.findFirst = origUserFindFirst;
    prisma.warehouse.findMany = origWarehouseFindMany;
    prisma.warehouse.count = origWarehouseCount;
  }
});

test('E2E Procurement Pipeline: Vendor -> Product Request -> Compare Quotation -> PO -> Receipt & Stock (+55 accepted only) -> Invoice -> 3-Way Match -> PaymentApproval -> Payment -> Reports & Audit', async () => {
  const state = {
    vendors: [],
    vendorDocs: [],
    warehouses: [{ id: UUIDS.WAREHOUSE_1, code: 'WH-TEST-01', name: 'TEST Central Warehouse', status: 'ACTIVE', is_default: true, is_active: true, deleted_at: null }],
    items: [{ id: UUIDS.ITEM_1, item_code: 'TEST_LAPTOP_001', item_name: 'TEST_LAPTOP_001 ThinkPad Pro', unit: 'PCS', unit_price: 1000, is_active: true, deleted_at: null }],
    stocks: [],
    stockInwards: [],
    stockMovements: [],
    productRequests: [],
    comparisons: [],
    quotations: [],
    pos: [],
    receipts: [],
    receiptItems: [],
    grns: [],
    dcs: [],
    invoices: [],
    matches: [],
    paymentApprovals: [],
    paymentApprovalHistory: [],
    payments: [],
    auditLogs: [],
    approvalLogs: [],
    notifications: [],
  };

  let idCounter = 100;
  let vendorSeq = 0;
  const nextUuid = () => `99000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`;

  // Save originals
  const originals = {
    tx: prisma.$transaction,
    queryRawTagged: prisma.$queryRaw,
    execRawTagged: prisma.$executeRaw,
    queryRaw: prisma.$queryRawUnsafe,
    execRaw: prisma.$executeRawUnsafe,
    userFindUnique: prisma.user.findUnique,
    userFindFirst: prisma.user.findFirst,
    userFindMany: prisma.user.findMany,
    userCount: prisma.user.count,
    vendorCreate: prisma.vendor.create,
    vendorFindFirst: prisma.vendor.findFirst,
    vendorFindUnique: prisma.vendor.findUnique,
    vendorFindMany: prisma.vendor.findMany,
    vendorUpdate: prisma.vendor.update,
    vendorCount: prisma.vendor.count,
    prCreate: productRequestRepository.create,
    prFindById: productRequestRepository.findById,
    prFindAll: productRequestRepository.findAll,
    prUpdate: productRequestRepository.update,
    prModelFindFirst: prisma.productRequest.findFirst,
    prModelFindUnique: prisma.productRequest.findUnique,
    prModelFindMany: prisma.productRequest.findMany,
    prModelCount: prisma.productRequest.count,
    prModelCreate: prisma.productRequest.create,
    prModelUpdate: prisma.productRequest.update,
    poCreate: prisma.purchaseOrder.create,
    poFindUnique: prisma.purchaseOrder.findUnique,
    poFindFirst: prisma.purchaseOrder.findFirst,
    poFindMany: prisma.purchaseOrder.findMany,
    poUpdate: prisma.purchaseOrder.update,
    poCount: prisma.purchaseOrder.count,
    poAggregate: prisma.purchaseOrder.aggregate,
    whFindFirst: prisma.warehouse.findFirst,
    whFindUnique: prisma.warehouse.findUnique,
    whFindMany: prisma.warehouse.findMany,
    itemFindFirst: prisma.inventoryItem.findFirst,
    itemFindUnique: prisma.inventoryItem.findUnique,
    itemCreate: prisma.inventoryItem.create,
    stockFindUnique: prisma.warehouseStock.findUnique,
    stockUpsert: prisma.warehouseStock.upsert,
    stockUpdate: prisma.warehouseStock.update,
    inwardCreate: prisma.stockInward.create,
    inwardFindFirst: prisma.stockInward.findFirst,
    inwardCount: prisma.stockInward.count,
    movementCreate: prisma.stockMovement.create,
    movementFindMany: prisma.stockMovement.findMany,
    grnFindFirst: prisma.goodsReceiptNote.findFirst,
    grnFindUnique: prisma.goodsReceiptNote.findUnique,
    grnFindMany: prisma.goodsReceiptNote.findMany,
    grnCount: prisma.goodsReceiptNote.count,
    grnCreate: prisma.goodsReceiptNote.create,
    grnUpdate: prisma.goodsReceiptNote.update,
    grnItemUpdate: prisma.goodsReceiptItem.update,
    grnItemDeleteMany: prisma.goodsReceiptItem.deleteMany,
    dcFindFirst: prisma.deliveryChallan.findFirst,
    dcFindMany: prisma.deliveryChallan.findMany,
    dcFindUnique: prisma.deliveryChallan.findUnique,
    dcCreate: prisma.deliveryChallan.create,
    invFindFirst: prisma.invoice.findFirst,
    invFindUnique: prisma.invoice.findUnique,
    invFindMany: prisma.invoice.findMany,
    invCreate: prisma.invoice.create,
    invUpdate: prisma.invoice.update,
    invCount: prisma.invoice.count,
    invAggregate: prisma.invoice.aggregate,
    matchFindFirst: prisma.threeWayMatch.findFirst,
    matchFindUnique: prisma.threeWayMatch.findUnique,
    matchFindMany: prisma.threeWayMatch.findMany,
    matchCount: prisma.threeWayMatch.count,
    matchCreate: prisma.threeWayMatch.create,
    matchUpdate: prisma.threeWayMatch.update,
    paFindFirst: prisma.paymentApproval.findFirst,
    paFindUnique: prisma.paymentApproval.findUnique,
    paFindMany: prisma.paymentApproval.findMany,
    paCount: prisma.paymentApproval.count,
    paCreate: prisma.paymentApproval.create,
    paUpdate: prisma.paymentApproval.update,
    paFindById: paymentApprovalRepository.findById,
    paFindPendingByInv: paymentApprovalRepository.findPendingByInvoiceId,
    paHistoryCreate: prisma.paymentApprovalHistory.create,
    paHistoryCreateMany: prisma.paymentApprovalHistory.createMany,
    paHistoryFindMany: prisma.paymentApprovalHistory.findMany,
    payFindFirst: prisma.payment.findFirst,
    payFindUnique: prisma.payment.findUnique,
    payFindMany: prisma.payment.findMany,
    payCreate: prisma.payment.create,
    payCount: prisma.payment.count,
    payAggregate: prisma.payment.aggregate,
    auditCreate: prisma.auditLog.create,
    auditFindMany: prisma.auditLog.findMany,
    auditCount: prisma.auditLog.count,
    approvalLogCreate: prisma.approvalLog.create,
    approvalLogFindMany: prisma.approvalLog.findMany,
    approvalLogCount: prisma.approvalLog.count,
    notifCreate: prisma.notification.create,
    notifCreateMany: prisma.notification.createMany,
    notifFindFirst: prisma.notification.findFirst,
    notifSend: notificationService.createNotification,
    notifSendRole: notificationService.createNotificationsForRole,
    qcFindMany: prisma.quotationComparison.findMany,
    qcCount: prisma.quotationComparison.count,
    qcFindUnique: prisma.quotationComparison.findUnique,
    qcFindFirst: prisma.quotationComparison.findFirst,
    qcCreate: prisma.quotationComparison.create,
    qcUpdate: prisma.quotationComparison.update,
    vqFindFirst: prisma.vendorQuotation.findFirst,
    vqFindUnique: prisma.vendorQuotation.findUnique,
    recRepoEnsure: receiptDocumentRepository.ensureSchema,
    payRepoTx: paymentRepository.transaction,
    payRepoFindById: paymentRepository.findById,
    paRepoTx: paymentApprovalRepository.transaction,
  };

  try {
    prisma.$queryRaw = async (strings) => {
      const sql = Array.isArray(strings) ? strings.join(' ') : String(strings || '');
      if (sql.includes('nextval')) {
        const val = ++vendorSeq;
        return [{ value: val, nextval: String(val) }];
      }
      return [{ ok: 1 }];
    };
    prisma.$executeRaw = async () => 1;
    prisma.$queryRawUnsafe = async () => [{ nextval: 1 }];
    prisma.$executeRawUnsafe = async () => 1;
    prisma.$transaction = async (fn) => fn(prisma);

    prisma.user.findUnique = async ({ where }) => USERS[where.id] || null;
    prisma.user.findFirst = async ({ where }) => {
      const all = Object.values(USERS);
      if (where?.role) return all.find((u) => u.role === where.role) || null;
      return all[0];
    };
    prisma.user.findMany = async ({ where } = {}) => {
      const all = Object.values(USERS);
      if (where?.role) return all.filter((u) => u.role === where.role);
      return all;
    };
    prisma.user.count = async () => Object.values(USERS).length;

    // Vendor stubs
    prisma.vendor.findFirst = async ({ where }) => {
      return state.vendors.find((v) => {
        if (where?.id?.not && v.id === where.id.not) return false;
        if (where?.OR) {
          return where.OR.some((cond) => {
            if (cond.email && v.email.toLowerCase() === String(cond.email.equals || cond.email).toLowerCase()) return true;
            if (cond.tax_id && v.tax_id === (cond.tax_id.equals || cond.tax_id)) return true;
            if (cond.gst_number && v.gst_number === (cond.gst_number.equals || cond.gst_number)) return true;
            if (cond.pan_number && v.pan_number === (cond.pan_number.equals || cond.pan_number)) return true;
            return false;
          });
        }
        return true;
      }) || null;
    };
    prisma.vendor.findUnique = async ({ where }) =>
      state.vendors.find((v) => v.id === where.id || (where.vendor_code && v.vendor_code === where.vendor_code)) || null;
    prisma.vendor.findMany = async ({ where } = {}) =>
      state.vendors.filter((v) => {
        if (v.deleted_at) return false;
        if (where?.id?.not && v.id === where.id.not) return false;
        if (where?.status && v.status !== where.status) return false;
        if (where?.approval_status && v.approval_status !== where.approval_status) return false;
        if (where?.is_active !== undefined && v.is_active !== where.is_active) return false;
        if (where?.OR) {
          return where.OR.some((cond) => {
            if (cond.name && v.name?.toLowerCase() === String(cond.name.equals || cond.name).toLowerCase()) return true;
            if (cond.email && v.email?.toLowerCase() === String(cond.email.equals || cond.email).toLowerCase()) return true;
            if (cond.tax_id && v.tax_id?.toUpperCase() === String(cond.tax_id.equals || cond.tax_id).toUpperCase()) return true;
            if (cond.gst_number && v.gst_number?.toUpperCase() === String(cond.gst_number.equals || cond.gst_number).toUpperCase()) return true;
            if (cond.pan_number && v.pan_number?.toUpperCase() === String(cond.pan_number.equals || cond.pan_number).toUpperCase()) return true;
            return false;
          });
        }
        return true;
      });
    prisma.vendor.count = async ({ where } = {}) => {
      return state.vendors.filter((v) => {
        if (where?.deleted_at === null && v.deleted_at) return false;
        if (where?.status && v.status !== where.status) return false;
        if (where?.approval_status && v.approval_status !== where.approval_status) return false;
        if (where?.is_active !== undefined && v.is_active !== where.is_active) return false;
        return true;
      }).length;
    };
    prisma.vendor.create = async ({ data }) => {
      const v = {
        id: data.id || nextUuid(),
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
        is_active: false,
        status: 'PENDING',
        approval_status: 'PENDING',
        documents: [],
        _count: { purchase_orders: 0, invoices: 0 },
        ...data,
      };
      state.vendors.push(v);
      return v;
    };
    prisma.vendor.update = async ({ where, data }) => {
      const v = state.vendors.find((x) => x.id === where.id);
      Object.assign(v, data, { updated_at: new Date() });
      return v;
    };

    // Audit / approval / notification stubs
    prisma.auditLog.create = async ({ data }) => {
      const row = { id: nextUuid(), created_at: new Date(), ...data };
      state.auditLogs.push(row);
      return row;
    };
    prisma.auditLog.findMany = async () => state.auditLogs;
    prisma.auditLog.count = async () => state.auditLogs.length;
    prisma.approvalLog.create = async ({ data }) => {
      const row = { id: nextUuid(), created_at: new Date(), ...data };
      state.approvalLogs.push(row);
      return row;
    };
    prisma.approvalLog.findMany = async () => state.approvalLogs;
    prisma.approvalLog.count = async () => state.approvalLogs.length;
    notificationService.createNotification = async (payload) => {
      const n = { id: nextUuid(), created_at: new Date(), ...payload };
      state.notifications.push(n);
      return n;
    };
    notificationService.createNotificationsForRole = async (role, payload) => {
      const n = { id: nextUuid(), role, created_at: new Date(), ...payload };
      state.notifications.push(n);
      return [n];
    };
    prisma.notification.create = async ({ data }) => {
      const n = { id: nextUuid(), created_at: new Date(), ...data };
      state.notifications.push(n);
      return n;
    };
    prisma.notification.createMany = async ({ data }) => {
      const rows = (data || []).map((d) => ({ id: nextUuid(), created_at: new Date(), ...d }));
      state.notifications.push(...rows);
      return { count: rows.length };
    };

    // PO stubs
    prisma.purchaseOrder.create = async ({ data }) => {
      const po = {
        id: data.id || UUIDS.PO_1,
        po_number: data.po_number || 'TEST_PO_001',
        deleted_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        ...data,
        vendor: state.vendors.find((v) => v.id === data.vendor_id) || null,
        created_by: USERS[data.created_by_id] || null,
        grns: [],
        delivery_challans: [],
        installments: [],
      };
      state.pos.push(po);
      return po;
    };
    prisma.purchaseOrder.findUnique = async ({ where }) => {
      const po = state.pos.find((p) => p.id === where.id || (where.po_number && p.po_number === where.po_number));
      if (!po) return null;
      return {
        ...po,
        vendor: state.vendors.find((v) => v.id === po.vendor_id) || po.vendor,
        grns: state.grns.filter((g) => g.purchase_order_id === po.id),
      };
    };
    prisma.purchaseOrder.findFirst = async ({ where } = {}) => {
      return state.pos.find((p) => (!where?.id || p.id === where.id)) || null;
    };
    prisma.purchaseOrder.findMany = async ({ where } = {}) => {
      return state.pos.filter((p) => {
        if (where?.deleted_at === null && p.deleted_at) return false;
        if (where?.status?.notIn && where.status.notIn.includes(p.status)) return false;
        return true;
      }).map((p) => ({
        ...p,
        vendor: state.vendors.find((v) => v.id === p.vendor_id) || p.vendor,
        grns: state.grns.filter((g) => g.purchase_order_id === p.id),
      }));
    };
    prisma.purchaseOrder.update = async ({ where, data }) => {
      const po = state.pos.find((p) => p.id === where.id);
      Object.assign(po, data, { updated_at: new Date() });
      return po;
    };
    prisma.purchaseOrder.count = async () => state.pos.length;
    prisma.purchaseOrder.aggregate = async () => ({
      _sum: { amount: state.pos.reduce((s, p) => s + Number(p.amount || 0), 0) },
      _count: { id: state.pos.length },
    });

    const hydrateGrn = (g) => {
      if (!g) return null;
      const items = state.receiptItems.filter((i) => i.goods_receipt_note_id === g.id);
      return {
        ...g,
        vendor: state.vendors.find((v) => v.id === g.vendor_id) || g.vendor || null,
        purchase_order: state.pos.find((p) => p.id === g.purchase_order_id) || g.purchase_order || null,
        warehouse: state.warehouses.find((w) => w.id === g.warehouse_id) || null,
        created_by: USERS[g.created_by_id] || null,
        updated_by: USERS[g.updated_by_id] || null,
        submitted_by: USERS[g.submitted_by_id] || null,
        reviewed_by: USERS[g.reviewed_by_id] || null,
        approved_by: USERS[g.approved_by_id] || null,
        rejected_by: USERS[g.rejected_by_id] || null,
        assigned_approver: USERS[g.assigned_approver_id] || null,
        items: items.length > 0 ? items : (g.items || []),
        attachments: [],
        stock_inwards: state.stockInwards.filter((s) => s.goods_receipt_note_id === g.id),
        delivery_challan: state.dcs.find((d) => d.id === g.delivery_challan_id) || null,
      };
    };

    const matchGrnWhere = (g, where = {}) => {
      if (where.deleted_at === null && g.deleted_at) return false;
      if (where.id && typeof where.id === 'string' && g.id !== where.id) return false;
      if (where.id?.not && g.id === where.id.not) return false;
      if (where.purchase_order_id && g.purchase_order_id !== where.purchase_order_id) return false;
      if (where.status) {
        if (typeof where.status === 'string' && g.status !== where.status) return false;
        if (where.status.in && !where.status.in.includes(g.status)) return false;
      }
      return true;
    };

    // Warehouse & Stock stubs
    prisma.warehouse.findFirst = async () => state.warehouses[0] || null;
    prisma.warehouse.findUnique = async ({ where }) => state.warehouses.find((w) => w.id === where.id) || null;
    prisma.warehouse.findMany = async () => state.warehouses;
    prisma.inventoryItem.findFirst = async ({ where } = {}) => {
      return state.items.find((it) => {
        if (where?.item_code) {
          const code = where.item_code.equals || where.item_code;
          if (typeof code === 'string' && it.item_code?.toLowerCase() === code.toLowerCase()) return true;
        }
        if (where?.item_name) {
          const nm = where.item_name.equals || where.item_name;
          if (typeof nm === 'string' && it.item_name?.toLowerCase() === nm.toLowerCase()) return true;
        }
        if (where?.OR) {
          return where.OR.some((c) => {
            if (c.item_code?.equals && it.item_code.toLowerCase() === c.item_code.equals.toLowerCase()) return true;
            if (c.item_name?.equals && it.item_name.toLowerCase() === c.item_name.equals.toLowerCase()) return true;
            return false;
          });
        }
        return false;
      }) || null;
    };
    prisma.inventoryItem.findUnique = async ({ where }) => state.items.find((i) => i.id === where.id) || null;
    prisma.inventoryItem.create = async ({ data }) => {
      const it = { id: nextUuid(), reorder_level: 5, ...data };
      state.items.push(it);
      return it;
    };
    prisma.warehouseStock.findUnique = async ({ where }) => {
      const key = where.warehouse_id_item_id;
      if (key) {
        return state.stocks.find((s) => s.warehouse_id === key.warehouse_id && s.item_id === key.item_id) || null;
      }
      return state.stocks.find((s) => s.id === where.id) || null;
    };
    prisma.warehouseStock.upsert = async ({ where, create, update }) => {
      const key = where.warehouse_id_item_id;
      let existing = state.stocks.find((s) => s.warehouse_id === key.warehouse_id && s.item_id === key.item_id);
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      existing = { id: nextUuid(), ...create };
      state.stocks.push(existing);
      return existing;
    };
    prisma.warehouseStock.update = async ({ where, data }) => {
      const s = state.stocks.find((x) => x.id === where.id);
      Object.assign(s, data);
      return s;
    };
    prisma.stockInward.findFirst = async ({ where } = {}) =>
      state.stockInwards.find((si) => !where?.goods_receipt_note_id || si.goods_receipt_note_id === where.goods_receipt_note_id) || null;
    prisma.stockInward.count = async () => state.stockInwards.length;
    prisma.stockInward.create = async ({ data }) => {
      const rec = { id: nextUuid(), created_at: new Date(), ...data };
      state.stockInwards.push(rec);
      return rec;
    };
    prisma.stockMovement.create = async ({ data }) => {
      const rec = { id: nextUuid(), created_at: new Date(), ...data };
      state.stockMovements.push(rec);
      return rec;
    };
    prisma.stockMovement.findMany = async ({ where } = {}) => {
      if (!where?.OR) return state.stockMovements;
      return state.stockMovements.filter((m) =>
        where.OR.some((c) => {
          if (typeof c.reference_id === 'string' && m.reference_id === c.reference_id) return true;
          if (c.reference_id?.in && c.reference_id.in.includes(m.reference_id)) return true;
          return false;
        }),
      );
    };
    prisma.goodsReceiptItem.update = async ({ where, data }) => {
      const it = state.receiptItems.find((i) => i.id === where.id);
      if (it) Object.assign(it, data);
      return it;
    };
    prisma.goodsReceiptItem.deleteMany = async ({ where }) => {
      state.receiptItems = state.receiptItems.filter((i) => i.goods_receipt_note_id !== where.goods_receipt_note_id);
      return { count: 1 };
    };

    // GRN, DC, Invoice, Matching stubs
    prisma.goodsReceiptNote.findFirst = async ({ where } = {}) =>
      hydrateGrn(state.grns.find((g) => matchGrnWhere(g, where)) || null);
    prisma.goodsReceiptNote.findUnique = async ({ where }) =>
      hydrateGrn(state.grns.find((g) => g.id === where.id || (where.grn_number && g.grn_number === where.grn_number)) || null);
    prisma.goodsReceiptNote.findMany = async ({ where } = {}) =>
      state.grns.filter((g) => matchGrnWhere(g, where)).map(hydrateGrn);
    prisma.goodsReceiptNote.count = async ({ where } = {}) =>
      state.grns.filter((g) => matchGrnWhere(g, where)).length;
    prisma.goodsReceiptNote.create = async ({ data }) => {
      const { items, ...rest } = data;
      const g = { id: data.id || nextUuid(), created_at: new Date(), updated_at: new Date(), deleted_at: null, ...rest };
      if (Array.isArray(items?.create)) {
        for (const it of items.create) {
          state.receiptItems.push({
            id: nextUuid(),
            goods_receipt_note_id: g.id,
            inventory_item: state.items.find((ii) => ii.id === it.inventory_item_id || ii.item_code === it.item_code) || null,
            ...it,
          });
        }
      }
      state.grns.push(g);
      return hydrateGrn(g);
    };
    prisma.goodsReceiptNote.update = async ({ where, data }) => {
      const g = state.grns.find((x) => x.id === where.id);
      const { items, ...rest } = data;
      Object.assign(g, rest, { updated_at: new Date() });
      if (Array.isArray(items?.create)) {
        for (const it of items.create) {
          state.receiptItems.push({
            id: nextUuid(),
            goods_receipt_note_id: g.id,
            inventory_item: state.items.find((ii) => ii.id === it.inventory_item_id || ii.item_code === it.item_code) || null,
            ...it,
          });
        }
      }
      return hydrateGrn(g);
    };
    prisma.deliveryChallan.findFirst = async ({ where } = {}) =>
      state.dcs.find((d) => (!where?.purchase_order_id || d.purchase_order_id === where.purchase_order_id) && (!where?.id || d.id === where.id)) || null;
    prisma.deliveryChallan.findUnique = async ({ where }) =>
      state.dcs.find((d) => d.id === where.id) || null;
    prisma.deliveryChallan.findMany = async ({ where } = {}) =>
      state.dcs.filter((d) => !where?.purchase_order_id || d.purchase_order_id === where.purchase_order_id);
    prisma.deliveryChallan.create = async ({ data }) => {
      const d = { id: nextUuid(), created_at: new Date(), ...data };
      state.dcs.push(d);
      return d;
    };

    prisma.invoice.findFirst = async ({ where } = {}) => {
      return state.invoices.find((inv) => {
        if (where?.deleted_at === null && inv.deleted_at) return false;
        if (where?.purchase_order_id && inv.purchase_order_id !== where.purchase_order_id) return false;
        if (where?.invoice_number?.equals && inv.invoice_number.toLowerCase() !== where.invoice_number.equals.toLowerCase()) return false;
        return true;
      }) || null;
    };
    prisma.invoice.findUnique = async ({ where }) => {
      const inv = state.invoices.find((x) => x.id === where.id);
      if (!inv) return null;
      return {
        ...inv,
        vendor: state.vendors.find((v) => v.id === inv.vendor_id) || null,
        purchase_order: state.pos.find((p) => p.id === inv.purchase_order_id) || null,
        payment_approvals: state.paymentApprovals.filter((pa) => pa.invoice_id === inv.id && pa.status === 'APPROVED'),
      };
    };
    prisma.invoice.findMany = async () => state.invoices;
    prisma.invoice.create = async ({ data }) => {
      const inv = { id: data.id || UUIDS.INV_1, deleted_at: null, paid_amount: 0, remaining_amount: data.invoice_total || data.amount, payment_status: 'UNPAID', created_at: new Date(), ...data };
      state.invoices.push(inv);
      return inv;
    };
    prisma.invoice.update = async ({ where, data }) => {
      const inv = state.invoices.find((x) => x.id === where.id);
      Object.assign(inv, data);
      return inv;
    };
    prisma.invoice.count = async () => state.invoices.length;
    prisma.invoice.aggregate = async () => ({
      _sum: { invoice_total: state.invoices.reduce((s, i) => s + Number(i.invoice_total || i.amount || 0), 0), amount: state.invoices.reduce((s, i) => s + Number(i.amount || 0), 0) },
      _count: { id: state.invoices.length },
    });

    const hydrateMatch = (m) => {
      if (!m) return null;
      return {
        ...m,
        invoice: state.invoices.find((i) => i.id === m.invoice_id) || null,
        purchase_order: state.pos.find((p) => p.id === m.purchase_order_id) || null,
        grn: state.grns.find((g) => g.id === m.grn_id) || null,
        delivery_challan: state.dcs.find((d) => d.id === m.delivery_challan_id) || null,
      };
    };
    prisma.threeWayMatch.findFirst = async ({ where } = {}) =>
      hydrateMatch(state.matches.find((m) => (!where?.purchase_order_id || m.purchase_order_id === where.purchase_order_id) && (!where?.invoice_id || m.invoice_id === where.invoice_id) && (!where?.id || m.id === where.id)) || null);
    prisma.threeWayMatch.findUnique = async ({ where }) =>
      hydrateMatch(state.matches.find((m) => m.id === where.id || (where.invoice_id && m.invoice_id === where.invoice_id)) || null);
    prisma.threeWayMatch.findMany = async () => state.matches;
    prisma.threeWayMatch.count = async () => state.matches.length;
    prisma.threeWayMatch.create = async ({ data }) => {
      const m = { id: data.id || UUIDS.MATCH_1, created_at: new Date(), ...data };
      state.matches.push(m);
      return m;
    };
    prisma.threeWayMatch.update = async ({ where, data }) => {
      const m = state.matches.find((x) => x.id === where.id);
      Object.assign(m, data);
      return m;
    };

    prisma.paymentApproval.findFirst = async ({ where } = {}) =>
      state.paymentApprovals.find((pa) => (!where?.invoice_id || pa.invoice_id === where.invoice_id) && (!where?.status || pa.status === where.status)) || null;
    prisma.paymentApproval.findUnique = async ({ where }) =>
      state.paymentApprovals.find((pa) => pa.id === where.id) || null;
    prisma.paymentApproval.findMany = async () => state.paymentApprovals;
    prisma.paymentApproval.count = async () => state.paymentApprovals.length;
    prisma.paymentApproval.create = async ({ data }) => {
      const pa = { id: data.id || UUIDS.PA_1, created_at: new Date(), ...data };
      state.paymentApprovals.push(pa);
      return pa;
    };
    prisma.paymentApproval.update = async ({ where, data }) => {
      const pa = state.paymentApprovals.find((x) => x.id === where.id);
      Object.assign(pa, data);
      return pa;
    };
    prisma.paymentApprovalHistory.create = async ({ data }) => {
      const h = { id: nextUuid(), created_at: new Date(), ...data };
      state.paymentApprovalHistory.push(h);
      return h;
    };
    prisma.paymentApprovalHistory.createMany = async ({ data }) => {
      const rows = (data || []).map((d) => ({ id: nextUuid(), created_at: new Date(), ...d }));
      state.paymentApprovalHistory.push(...rows);
      return { count: rows.length };
    };
    prisma.paymentApprovalHistory.findMany = async () => state.paymentApprovalHistory;
    prisma.notification.findFirst = async () => state.notifications[0] || null;
    prisma.quotationComparison.findMany = async () => state.comparisons;
    prisma.quotationComparison.count = async () => state.comparisons.length;
    prisma.quotationComparison.findUnique = async ({ where }) => state.comparisons.find((c) => c.id === where.id) || null;
    prisma.quotationComparison.findFirst = async ({ where } = {}) =>
      state.comparisons.find((c) => !where?.product_request_id || c.product_request_id === where.product_request_id) || null;
    prisma.quotationComparison.create = async ({ data }) => {
      const c = { id: data.id || UUIDS.COMP_1, created_at: new Date(), ...data };
      state.comparisons.push(c);
      return c;
    };
    prisma.quotationComparison.update = async ({ where, data }) => {
      const c = state.comparisons.find((x) => x.id === where.id);
      Object.assign(c, data);
      return c;
    };
    prisma.vendorQuotation.findFirst = async () => state.quotations[0] || null;
    prisma.vendorQuotation.findUnique = async ({ where }) => state.quotations.find((q) => q.id === where.id) || null;

    paymentApprovalRepository.transaction = async (fn) => fn(prisma);
    paymentApprovalRepository.findPendingByInvoiceId = async (invoiceId) =>
      state.paymentApprovals.find((pa) => pa.invoice_id === invoiceId && pa.status === 'PENDING') || null;
    paymentApprovalRepository.findById = async (id) => {
      const pa = state.paymentApprovals.find((x) => x.id === id);
      if (!pa) return null;
      return {
        ...pa,
        invoice: state.invoices.find((i) => i.id === pa.invoice_id) || null,
        vendor: state.vendors.find((v) => v.id === pa.vendor_id) || null,
        three_way_match: state.matches.find((m) => m.id === pa.three_way_match_id) || null,
        approver: USERS[pa.approver_id] || null,
        requested_by: USERS[pa.requested_by_id] || null,
      };
    };

    prisma.payment.findFirst = async ({ where } = {}) =>
      state.payments.find((p) => (!where?.purchase_order_id || p.purchase_order_id === where.purchase_order_id)) || null;
    prisma.payment.findUnique = async ({ where }) =>
      state.payments.find((p) => p.id === where.id) || null;
    prisma.payment.findMany = async () => state.payments;
    prisma.payment.create = async ({ data }) => {
      const p = { id: data.id || UUIDS.PAY_1, created_at: new Date(), ...data };
      state.payments.push(p);
      return p;
    };
    prisma.payment.count = async () => state.payments.length;
    prisma.payment.aggregate = async () => ({
      _sum: { amount: state.payments.reduce((s, p) => s + Number(p.amount || 0), 0) },
      _count: { id: state.payments.length },
    });
    paymentRepository.transaction = async (fn) => fn(prisma);
    paymentRepository.findById = async (id) => {
      const p = state.payments.find((x) => x.id === id);
      if (!p) return null;
      return {
        ...p,
        vendor: state.vendors.find((v) => v.id === p.vendor_id) || null,
        invoice: state.invoices.find((i) => i.id === p.invoice_id) || null,
        purchase_order: state.pos.find((po) => po.id === p.purchase_order_id) || null,
      };
    };

    // Product Request Prisma & repository stubs
    prisma.productRequest.findFirst = async () => state.productRequests[state.productRequests.length - 1] || null;
    prisma.productRequest.findUnique = async ({ where }) =>
      state.productRequests.find((p) => (where.id && p.id === where.id) || (where.request_number && p.request_number === where.request_number)) || null;
    prisma.productRequest.findMany = async () => state.productRequests;
    prisma.productRequest.count = async () => state.productRequests.length;
    prisma.productRequest.create = async ({ data }) => productRequestRepository.create(data);
    prisma.productRequest.update = async ({ where, data }) => productRequestRepository.update(where.id, data);

    productRequestRepository.create = async (data) => {
      const pr = {
        id: data.id || UUIDS.PR_1,
        request_number: data.request_number || 'TEST_PR_001',
        ordered_quantity: 0,
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
        ...data,
        requester: USERS[data.requester_id] || USERS[UUIDS.CM],
        created_by: USERS[data.created_by_id] || USERS[UUIDS.CM],
        purchase_orders: [],
      };
      state.productRequests.push(pr);
      return pr;
    };
    productRequestRepository.findById = async (id) => state.productRequests.find((p) => p.id === id) || null;
    productRequestRepository.findAll = async () => ({ records: state.productRequests, total: state.productRequests.length });
    productRequestRepository.update = async (id, data) => {
      const pr = state.productRequests.find((p) => p.id === id);
      Object.assign(pr, data, { updated_at: new Date() });
      return pr;
    };

    receiptDocumentRepository.ensureSchema = async () => {};

    // ─── STEP 1: Vendor Creation, Validation, Edit & Approval ──────────────────
    const invalidVendor = await invokeApp({
      method: 'POST',
      url: '/api/v1/vendors',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        name: 'Bad Vendor',
        email: 'bad@test.com',
        phone: '123', // Invalid 10-digit phone
        address: 'Addr',
        taxId: 'INVALIDGST',
        category: 'IT Hardware',
      },
    });
    assert.equal(invalidVendor.status, 400, 'Invalid GSTIN & phone must be rejected with 400');

    const v1Res = await invokeApp({
      method: 'POST',
      url: '/api/v1/vendors',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        name: 'TEST_VENDOR_001',
        email: 'test_vendor_001@vms.test',
        phone: '9876543210',
        address: 'Plot 10, Tech Park',
        addressLine1: 'Plot 10, Tech Park',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        zipCode: '560001',
        taxId: '29TESTA0001A1Z5',
        gstNumber: '29TESTA0001A1Z5',
        panNumber: 'TESTA0001A',
        category: 'Supplier',
        vendorType: 'Domestic',
        contactPerson: 'Arjun Vendor',
        contactDesignation: 'Sales Director',
        bankName: 'HDFC Bank',
        accountHolder: 'TEST_VENDOR_001 Pvt Ltd',
        bankAccountNo: '123456789012',
        ifscCode: 'HDFC0001234',
        bankBranch: 'MG Road',
        paymentTerms: 'Net 30',
      },
    });
    assert.equal(v1Res.status, 201);
    const vendor1Id = v1Res.json.data.id;

    // Duplicate GSTIN/email prevention
    const dupVendor = await invokeApp({
      method: 'POST',
      url: '/api/v1/vendors',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        name: 'TEST_VENDOR_DUP',
        email: 'test_vendor_001@vms.test',
        phone: '9876543211',
        addressLine1: 'Plot 20, Tech Park',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        zipCode: '560001',
        taxId: '29TESTA0001A1Z5',
        gstNumber: '29TESTA0001A1Z5',
        panNumber: 'TESTA0002B',
        category: 'Supplier',
        vendorType: 'Domestic',
        contactPerson: 'Dup Vendor',
        contactDesignation: 'Director',
        bankName: 'HDFC Bank',
        accountHolder: 'DUP Pvt Ltd',
        bankAccountNo: '123456789099',
        ifscCode: 'HDFC0001234',
        bankBranch: 'MG Road',
        paymentTerms: 'Net 30',
      },
    });
    assert.equal(dupVendor.status, 409, 'Duplicate vendor email/GSTIN must return 409');

    // Case Manager cannot approve own vendor -> 403
    const cmApproveVendor = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/vendors/${vendor1Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { remarks: 'Self approve' },
    });
    assert.equal(cmApproveVendor.status, 403);

    // Finance Head cannot approve vendor missing required KYC docs -> 400
    const missingDocsApprove = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/vendors/${vendor1Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: { remarks: 'Missing KYC check' },
    });
    assert.equal(missingDocsApprove.status, 400, 'Approval must fail when mandatory KYC docs are missing');

    // Attach required active KYC documents to TEST_VENDOR_001
    state.vendors[0].documents = [
      { id: nextUuid(), vendor_id: vendor1Id, document_type: 'GST_CERTIFICATE', status: 'ACTIVE', deleted_at: null, file_name: 'gst.pdf' },
      { id: nextUuid(), vendor_id: vendor1Id, document_type: 'PAN_CARD', status: 'ACTIVE', deleted_at: null, file_name: 'pan.pdf' },
      { id: nextUuid(), vendor_id: vendor1Id, document_type: 'VENDOR_AGREEMENT', status: 'ACTIVE', deleted_at: null, file_name: 'agreement.pdf' },
    ];

    // Finance Head approves TEST_VENDOR_001
    const fhApproveVendor = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/vendors/${vendor1Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: { remarks: 'KYC verified' },
    });
    assert.equal(fhApproveVendor.status, 200);
    assert.equal(fhApproveVendor.json.data.status, 'ACTIVE');

    // Case Manager edits approved vendor -> creates pending_changes, Finance Head approves change
    const cmEditVendor = await invokeApp({
      method: 'PUT',
      url: `/api/v1/vendors/${vendor1Id}`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { contactPerson: 'Updated Arjun Contact' },
    });
    assert.equal(cmEditVendor.status, 200);
    assert.equal(cmEditVendor.json.data.pending_change_status, 'PENDING_APPROVAL');

    // ─── STEP 2: Product Request Creation -> Approval -> Unauthorized check ────
    const prCreate = await invokeApp({
      method: 'POST',
      url: '/api/v1/product-requests',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        requesterName: 'Test CaseManager',
        requesterEmail: 'test.cm@vms.test',
        department: 'Engineering',
        productName: 'TEST_LAPTOP_001',
        productDescription: 'Isolated E2E test laptops',
        quantity: 100,
        unit: 'PCS',
        estimatedUnitPrice: 1000,
        priority: 'HIGH',
        requiredDate: '2026-12-30',
        businessJustification: 'E2E Audit dataset',
      },
    });
    assert.equal(prCreate.status, 201);
    const prId = prCreate.json.data.id;

    // Unauthorized CM approve PR -> 403
    const cmApprovePr = await invokeApp({
      method: 'POST',
      url: `/api/v1/product-requests/${prId}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { remarks: 'Invalid self approve' },
    });
    assert.equal(cmApprovePr.status, 403);

    // Team Lead -> Manager -> Finance Head approval transition
    const tlApprovePr = await invokeApp({
      method: 'POST',
      url: `/api/v1/product-requests/${prId}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.TL])}` },
      body: { remarks: 'TL approved' },
    });
    assert.equal(tlApprovePr.status, 200);

    // Finish approval to APPROVED directly if amount <= threshold or escalate through Manager/FH
    if (tlApprovePr.json.data.status === 'PENDING_MANAGER') {
      const mgrApprovePr = await invokeApp({
        method: 'POST',
        url: `/api/v1/product-requests/${prId}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.MGR])}` },
        body: { remarks: 'Manager approved' },
      });
      assert.equal(mgrApprovePr.status, 200);
      if (mgrApprovePr.json.data.status === 'PENDING_FINANCE_HEAD') {
        const fhApprovePr = await invokeApp({
          method: 'POST',
          url: `/api/v1/product-requests/${prId}/approve`,
          headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
          body: { remarks: 'FH approved' },
        });
        assert.equal(fhApprovePr.status, 200);
        assert.equal(fhApprovePr.json.data.status, 'APPROVED');
      }
    }

    // ─── STEP 3: Purchase Order Creation + Cancelled PO Guard ──────────────────
    const poCreateRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/purchase-orders',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        vendorId: vendor1Id,
        productRequestId: prId,
        currency: 'INR',
        orderDate: '2026-12-03',
        deliveryAddress: 'Bengaluru Warehouse',
        billingAddress: 'Bengaluru HQ',
        paymentTerms: 'Net 30',
        items: [
          {
            itemCode: 'TEST_LAPTOP_001',
            itemName: 'TEST_LAPTOP_001 ThinkPad Pro',
            hsnCode: '8471',
            unit: 'PCS',
            quantity: 100,
            unitPrice: 1000,
            gstRate: 18,
          },
        ],
      },
    });
    assert.equal(poCreateRes.status, 201);
    const poId = poCreateRes.json.data.id;

    // Seed cancelled PO to confirm it is blocked from Receipt & Invoice
    state.pos.push({
      id: UUIDS.PO_CANCELLED,
      po_number: 'TEST_PO_CANCELLED',
      vendor_id: vendor1Id,
      status: 'CANCELLED', // Uppercase variant tested explicitly!
      amount: 11800,
      deleted_at: null,
      line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, unitPrice: 1000 }],
    });

    const cancelledPoReceipt = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: UUIDS.PO_CANCELLED,
        warehouseId: UUIDS.WAREHOUSE_1,
        items: [{ item_code: 'TEST_LAPTOP_001', item_name: 'TEST_LAPTOP_001 ThinkPad Pro', ordered_quantity: 10, received_quantity: 5, accepted_quantity: 5, rejected_quantity: 0, unit_price: 1000 }],
      },
    });
    assert.equal(cancelledPoReceipt.status, 400, 'Cancelled PO (even uppercase) must be rejected in Receipt Documents');

    const cancelledPoInvoice = await invokeApp({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: UUIDS.PO_CANCELLED,
        vendorId: vendor1Id,
        invoiceNumber: 'TEST_INV_CANC',
        invoiceDate: '2026-12-03',
        dueDate: '2026-12-30',
        amount: 11800,
        lineItems: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, unitPrice: 1000, lineTotal: 11800 }],
      },
    });
    assert.equal(cancelledPoInvoice.status, 400, 'Cancelled PO (even uppercase) must be rejected in Invoice Creation');

    // ─── STEP 4: Receipt Document & Warehouse Inventory (+0 Draft, +55 Approved, No Duplicate) ───
    const draftReceiptRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: poId,
        warehouseId: UUIDS.WAREHOUSE_1,
        deliveryChallanNo: 'TEST_DC_001',
        receiptDate: '2026-12-03',
        items: [
          {
            item_code: 'TEST_LAPTOP_001',
            item_name: 'TEST_LAPTOP_001 ThinkPad Pro',
            ordered_quantity: 100,
            received_quantity: 60,
            accepted_quantity: 55,
            rejected_quantity: 5,
            unit_price: 1000,
            gst_amount: 9900,
          },
        ],
      },
    });
    assert.equal(draftReceiptRes.status, 201);
    const receipt1Id = draftReceiptRes.json.data.id;
    assert.equal(state.stocks.length, 0, 'Inventory MUST remain 0 before receipt approval');

    // Verify Case Manager cannot approve receipt -> 403
    const cmApproveReceipt = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receipt1Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { remarks: 'Self approve' },
    });
    assert.equal(cmApproveReceipt.status, 403);

    // Submit & Approve Receipt 1
    const submitRec1 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receipt1Id}/submit`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {},
    });
    assert.equal(submitRec1.status, 200);

    // Wrong verifier (TEAM_LEAD when MANAGER required) must receive 403
    if (submitRec1.json.data.required_approval_role === 'MANAGER') {
      const wrongVerifier = await invokeApp({
        method: 'POST',
        url: `/api/v1/receipt-documents/${receipt1Id}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.TL])}` },
        body: { remarks: 'Wrong tier' },
      });
      assert.equal(wrongVerifier.status, 403);
    }

    const verifier1 =
      submitRec1.json.data.required_approval_role === 'FINANCE_HEAD'
        ? USERS[UUIDS.FH]
        : submitRec1.json.data.required_approval_role === 'TEAM_LEAD'
          ? USERS[UUIDS.TL]
          : USERS[UUIDS.MGR];

    const approveRec1 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receipt1Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(verifier1)}` },
      body: { remarks: '55 accepted, 5 damaged/rejected' },
    });
    assert.equal(approveRec1.status, 200);
    assert.equal(state.stocks[0]?.total_quantity, 55, 'Warehouse inventory must increase strictly by 55 accepted units');
    assert.equal(state.stocks[0]?.available_quantity, 55);

    // Duplicate inventory posting prevented
    const retryPost = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receipt1Id}/retry-inventory`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` },
      body: {},
    });
    assert.equal(state.stocks[0]?.total_quantity, 55, 'Duplicate inventory posting must not inflate stock beyond 55');
    void retryPost;

    // Second partial receipt (40 accepted) increases stock from 55 -> 95
    const rec2Res = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: poId,
        warehouseId: UUIDS.WAREHOUSE_1,
        deliveryChallanNo: 'TEST_DC_002',
        receiptDate: '2026-12-03',
        submitImmediately: true,
        items: [
          {
            item_code: 'TEST_LAPTOP_001',
            item_name: 'TEST_LAPTOP_001 ThinkPad Pro',
            ordered_quantity: 100,
            received_quantity: 40,
            accepted_quantity: 40,
            rejected_quantity: 0,
            unit_price: 1000,
            gst_amount: 7200,
          },
        ],
      },
    });
    assert.equal(rec2Res.status, 201);
    const receipt2Id = rec2Res.json.data.id;
    const verifier2 =
      rec2Res.json.data.required_approval_role === 'FINANCE_HEAD'
        ? USERS[UUIDS.FH]
        : rec2Res.json.data.required_approval_role === 'TEAM_LEAD'
          ? USERS[UUIDS.TL]
          : USERS[UUIDS.MGR];
    const approveRec2 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receipt2Id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(verifier2)}` },
      body: { remarks: 'Second partial batch 40 accepted' },
    });
    assert.equal(approveRec2.status, 200);
    assert.equal(state.stocks[0]?.total_quantity, 95, 'Second approved receipt must increase stock from 55 -> 95');
    assert.equal(state.stocks[0]?.available_quantity, 95);

    // Over-receipt beyond remaining available qty (100 - 95 = 5 remaining) must fail with 400
    const overRecRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: poId,
        warehouseId: UUIDS.WAREHOUSE_1,
        items: [
          {
            item_code: 'TEST_LAPTOP_001',
            item_name: 'TEST_LAPTOP_001 ThinkPad Pro',
            ordered_quantity: 100,
            received_quantity: 10,
            accepted_quantity: 10,
            rejected_quantity: 0,
            unit_price: 1000,
            gst_amount: 1800,
          },
        ],
      },
    });
    assert.equal(overRecRes.status, 400, 'Over-receipt beyond PO remaining quantity must be blocked');

    // ─── STEP 5: Invoice Creation + Auto 3-Way Match + Approval + Payment ─────
    // Seed matching DC & GRN linked to receipt1 for Invoice & Matching
    state.dcs.push({
      id: UUIDS.DC_1,
      delivery_challan_number: 'TEST_DC_001',
      purchase_order_id: poId,
      vendor_id: vendor1Id,
      total_amount: 64900,
      deleted_at: null,
      items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 55, deliveredQuantity: 55, delivered_quantity: 55, unitPrice: 1000, unit_price: 1000, taxableAmount: 55000, cgst: 4950, sgst: 4950, igst: 0, gstAmount: 9900, gst_amount: 9900, lineTotal: 64900, line_total: 64900 }],
      line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 55, deliveredQuantity: 55, unitPrice: 1000, taxableAmount: 55000, cgst: 4950, sgst: 4950, igst: 0, gstAmount: 9900, lineTotal: 64900 }],
    });
    state.grns.push({
      id: UUIDS.GRN_1,
      grn_number: 'TEST_GRN_001',
      purchase_order_id: poId,
      vendor_id: vendor1Id,
      delivery_challan_id: UUIDS.DC_1,
      total_amount: 64900,
      status: 'ACCEPTED',
      deleted_at: null,
      items: [{ id: nextUuid(), item_code: 'TEST_LAPTOP_001', itemCode: 'TEST_LAPTOP_001', item_name: 'TEST_LAPTOP_001 ThinkPad Pro', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', ordered_quantity: 55, received_quantity: 55, accepted_quantity: 55, rejected_quantity: 0, unit_price: 1000, gst_amount: 9900, line_total: 64900 }],
      line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', orderedQuantity: 55, receivedQuantity: 55, acceptedQuantity: 55, rejectedQuantity: 0, quantity: 55, unitPrice: 1000, taxableAmount: 55000, cgst: 4950, sgst: 4950, igst: 0, gstAmount: 9900, lineTotal: 64900 }],
    });

    // Update PO line item qty to 55 or test invoice matched against 55 accepted
    state.pos[0].amount = 64900;
    state.pos[0].line_items = [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 55, unitPrice: 1000, taxableAmount: 55000, cgst: 4950, sgst: 4950, igst: 0, gstAmount: 9900, lineTotal: 64900 }];
    state.pos[0].tax_summary = { subtotal: 55000, gstAmount: 9900, cgst: 4950, sgst: 4950, igst: 0 };

    const invCreateRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: poId,
        vendorId: vendor1Id,
        grnId: UUIDS.GRN_1,
        deliveryChallanId: UUIDS.DC_1,
        invoiceNumber: 'TEST_INV_001',
        invoiceDate: '2026-12-03',
        dueDate: '2026-12-30',
        amount: 64900,
        taxAmount: 9900,
        subtotal: 55000,
        taxSummary: {
          subtotal: 55000,
          taxableAmount: 55000,
          cgst: 4950,
          sgst: 4950,
          igst: 0,
          cgstTotal: 4950,
          sgstTotal: 4950,
          igstTotal: 0,
          gstAmount: 9900,
          totalGst: 9900,
          totalTax: 9900,
          grandTotal: 64900,
        },
        lineItems: [
          {
            itemCode: 'TEST_LAPTOP_001',
            itemName: 'TEST_LAPTOP_001 ThinkPad Pro',
            quantity: 55,
            unitPrice: 1000,
            taxableAmount: 55000,
            gstRate: 18,
            taxRate: 18,
            cgst: 4950,
            sgst: 4950,
            igst: 0,
            taxAmount: 9900,
            gstAmount: 9900,
            lineTotal: 64900,
          },
        ],
      },
    });
    assert.equal(invCreateRes.status, 201);
    const invId = invCreateRes.json.data.id;

    // Duplicate invoice number prevented -> 409
    const dupInvRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/invoices',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: {
        purchaseOrderId: poId,
        vendorId: vendor1Id,
        grnId: UUIDS.GRN_1,
        deliveryChallanId: UUIDS.DC_1,
        invoiceNumber: 'TEST_INV_001',
        invoiceDate: '2026-12-03',
        dueDate: '2026-12-30',
        amount: 64900,
        taxSummary: { subtotal: 55000, totalGst: 9900, totalTax: 9900, grandTotal: 64900 },
        lineItems: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 55, unitPrice: 1000, gstRate: 18, gstAmount: 9900, lineTotal: 64900 }],
      },
    });
    assert.ok([400, 409].includes(dupInvRes.status), 'Duplicate PO/invoice number must be blocked');

    // Verify 3-Way Match auto-created and review -> approve invoice -> PaymentApproval -> Payment
    const matchRec = state.matches.find((m) => m.invoice_id === invId);
    assert.ok(matchRec, 'ThreeWayMatch record must be auto-created on invoice creation');
    assert.equal(matchRec.status, 'MATCHED', `Unmatched fields: ${JSON.stringify(matchRec.unmatched_fields)}`);

    // Case Manager cannot approve 3-Way Match -> 403
    const cmApproveMatch = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/three-way-matching/${matchRec.id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { remarks: 'Self approve match' },
    });
    assert.equal(cmApproveMatch.status, 403);

    // Payment blocked BEFORE matching review & invoice approval!
    const preApprovalPay = await invokeApp({
      method: 'POST',
      url: '/api/v1/payments',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: {
        invoiceId: invId,
        vendorId: vendor1Id,
        amount: 64900,
        paymentDate: '2026-12-03',
        paymentMethod: 'NEFT',
        referenceNumber: 'TEST_UTR_BLOCKED',
      },
    });
    assert.ok([400, 403, 409].includes(preApprovalPay.status), 'Payment before invoice approval must be blocked');

    // Finance Head approves 3-Way Match (transitions invoice to approval stage)
    const fhApproveMatch = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/three-way-matching/${matchRec.id}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: { remarks: 'All 3 documents matched cleanly' },
    });
    assert.equal(fhApproveMatch.status, 200);

    // Approve Invoice across tiers (Case Manager 403 -> TL -> Manager -> Finance Head)
    const cmApproveInv = await invokeApp({
      method: 'PATCH',
      url: `/api/v1/invoices/${invId}/approve`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { remarks: 'Invalid self approve' },
    });
    assert.equal(cmApproveInv.status, 403);

    let invStatus = fhApproveMatch.json.data?.invoice?.status || state.invoices.find((i) => i.id === invId)?.status;
    if (invStatus === 'PENDING_TEAM_LEAD') {
      const tlInv = await invokeApp({
        method: 'PATCH',
        url: `/api/v1/invoices/${invId}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.TL])}` },
        body: { remarks: 'TL approved' },
      });
      if (tlInv.status === 200) invStatus = tlInv.json.data.status;
    }
    if (invStatus === 'PENDING_MANAGER') {
      const mgrInv = await invokeApp({
        method: 'PATCH',
        url: `/api/v1/invoices/${invId}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.MGR])}` },
        body: { remarks: 'Manager approved' },
      });
      assert.equal(mgrInv.status, 200);
      invStatus = mgrInv.json.data.status;
    }
    if (invStatus === 'PENDING_FINANCE_HEAD') {
      const fhInv = await invokeApp({
        method: 'PATCH',
        url: `/api/v1/invoices/${invId}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
        body: { remarks: 'FH approved' },
      });
      assert.equal(fhInv.status, 200);
      invStatus = fhInv.json.data.status;
    }
    assert.equal(invStatus, 'APPROVED', 'Invoice must reach APPROVED after multi-tier approval');

    // Approve PaymentApproval created on final invoice approval
    const pa = state.paymentApprovals.find((p) => p.invoice_id === invId);
    if (pa && pa.status === 'PENDING') {
      const cmApprovePa = await invokeApp({
        method: 'POST',
        url: `/api/v1/payment-approvals/${pa.id}/approve`,
        headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
        body: { remarks: 'Unauthorized CM' },
      });
      assert.equal(cmApprovePa.status, 403);

      const paApprover = USERS[pa.approver_id] || USERS[UUIDS.FH];
      const approvePaRes = await invokeApp({
        method: 'POST',
        url: `/api/v1/payment-approvals/${pa.id}/approve`,
        headers: { authorization: `Bearer ${tokenFor(paApprover)}` },
        body: { remarks: 'Payment release authorized' },
      });
      assert.equal(approvePaRes.status, 200);
    }

    // Create Payment -> Verify PAID + duplicate payment blocked
    const payRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/payments',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: {
        invoiceId: invId,
        vendorId: vendor1Id,
        amount: 64900,
        paymentDate: '2026-12-03',
        paymentMethod: 'NEFT',
        referenceNumber: 'TEST_UTR_001',
      },
    });
    assert.equal(payRes.status, 201);

    const dupPayRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/payments',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.FH])}` },
      body: {
        invoiceId: invId,
        vendorId: vendor1Id,
        amount: 64900,
        paymentDate: '2026-12-03',
        paymentMethod: 'NEFT',
        referenceNumber: 'TEST_UTR_002',
      },
    });
    assert.ok([400, 409].includes(dupPayRes.status), 'Duplicate/over-payment on PAID invoice must be blocked');

    // PO update must be blocked now that ThreeWayMatch exists!
    const poEditAfterMatch = await invokeApp({
      method: 'PUT',
      url: `/api/v1/purchase-orders/${poId}`,
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
      body: { vendorId: vendor1Id, items: state.pos[0].line_items },
    });
    assert.equal(poEditAfterMatch.status, 409, 'PO cannot be modified after Three-Way Matching');

    // Reports & Audit endpoint checks
    const repVendor = await invokeApp({
      method: 'GET',
      url: '/api/v1/reports/vendors',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` },
    });
    assert.equal(repVendor.status, 200);
    assert.equal(repVendor.json.vendors.length, 1);
    assert.equal(repVendor.json.vendors[0].name, 'TEST_VENDOR_001');

    const auditLogsRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` },
    });
    assert.equal(auditLogsRes.status, 200);
    assert.ok(state.auditLogs.length >= 3, 'Audit logs must capture workflow actions');
    assert.ok(state.notifications.length >= 2, 'Workflow notifications must be emitted');

    const [repPo, repInv, repPay] = await Promise.all([
      invokeApp({ method: 'GET', url: '/api/v1/reports/purchase-orders', headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` } }),
      invokeApp({ method: 'GET', url: '/api/v1/reports/invoices', headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` } }),
      invokeApp({ method: 'GET', url: '/api/v1/reports/payments', headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.ADMIN])}` } }),
    ]);
    assert.equal(repPo.status, 200);
    assert.equal(repInv.status, 200);
    assert.equal(repPay.status, 200);

    // 5-Role RBAC checks across sensitive modules
    // CM, TL, MGR cannot manage users -> 403; SUPER_ADMIN & FINANCE_HEAD hold MANAGE_USERS per RBAC config
    for (const nonUserMgrId of [UUIDS.CM, UUIDS.TL, UUIDS.MGR]) {
      const usersDenied = await invokeApp({
        method: 'GET',
        url: '/api/v1/users',
        headers: { authorization: `Bearer ${tokenFor(USERS[nonUserMgrId])}` },
      });
      assert.equal(usersDenied.status, 403, `Role ${USERS[nonUserMgrId].role} must not access User Management`);
    }
    for (const userMgrId of [UUIDS.ADMIN, UUIDS.FH]) {
      const usersAllowed = await invokeApp({
        method: 'GET',
        url: '/api/v1/users',
        headers: { authorization: `Bearer ${tokenFor(USERS[userMgrId])}` },
      });
      assert.equal(usersAllowed.status, 200, `${USERS[userMgrId].role} is permitted for User Management per RBAC config`);
    }

    // Admin-only routes reject ALL 4 non-admin roles (CM, TL, MGR, FH)
    for (const nonAdminId of [UUIDS.CM, UUIDS.TL, UUIDS.MGR, UUIDS.FH]) {
      const whCreateDenied = await invokeApp({
        method: 'POST',
        url: '/api/v1/warehouse/warehouses',
        headers: { authorization: `Bearer ${tokenFor(USERS[nonAdminId])}` },
        body: { code: 'WH-DENIED', name: 'Denied WH', type: 'MAIN', city: 'Pune', state: 'Maharashtra', address: 'X' },
      });
      assert.equal(whCreateDenied.status, 403, `Role ${USERS[nonAdminId].role} must be blocked from Admin-only Warehouse creation`);
    }

    // Fine-grained Vendor Reports restricted to SUPER_ADMIN (VIEW_VENDOR_REPORTS); CM/TL/MGR/FH get 403
    for (const nonAdminId of [UUIDS.CM, UUIDS.TL, UUIDS.MGR, UUIDS.FH]) {
      const repDenied = await invokeApp({
        method: 'GET',
        url: '/api/v1/reports/vendors',
        headers: { authorization: `Bearer ${tokenFor(USERS[nonAdminId])}` },
      });
      assert.equal(repDenied.status, 403, `${USERS[nonAdminId].role} lacks VIEW_VENDOR_REPORTS`);
    }

    // Approvals history accessible to TL, MGR, FH, ADMIN; CM gets 403
    const cmApprDenied = await invokeApp({
      method: 'GET',
      url: '/api/v1/approvals',
      headers: { authorization: `Bearer ${tokenFor(USERS[UUIDS.CM])}` },
    });
    assert.equal(cmApprDenied.status, 403, 'CASE_MANAGER must not access Approval History');

    for (const approverId of [UUIDS.ADMIN, UUIDS.TL, UUIDS.MGR, UUIDS.FH]) {
      const apprAllowed = await invokeApp({
        method: 'GET',
        url: '/api/v1/approvals',
        headers: { authorization: `Bearer ${tokenFor(USERS[approverId])}` },
      });
      assert.equal(apprAllowed.status, 200, `${USERS[approverId].role} can view approval history`);
    }

    // Three-Way Matching discrepancy checks (Price, Quantity, GST/CGST/SGST/IGST, Rejected Receipt)
    const basePo = {
      id: UUIDS.PO_1,
      po_number: 'TEST_PO_001',
      vendor_id: vendor1Id,
      vendor: { id: vendor1Id, vendor_code: 'VND-000001', name: 'TEST_VENDOR_001', gst_number: '29TESTA0001A1Z5' },
      amount: 11800,
      tax_summary: { subtotal: 10000, gstAmount: 1800, cgst: 900, sgst: 900, igst: 0 },
      line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, unitPrice: 1000, taxableAmount: 10000, cgst: 900, sgst: 900, igst: 0, gstAmount: 1800, lineTotal: 11800 }],
    };
    const baseGrn = {
      id: UUIDS.GRN_1,
      grn_number: 'TEST_GRN_001',
      purchase_order_id: UUIDS.PO_1,
      status: 'ACCEPTED',
      total_amount: 11800,
      items: [{ item_code: 'TEST_LAPTOP_001', item_name: 'TEST_LAPTOP_001 ThinkPad Pro', received_quantity: 10, accepted_quantity: 10, rejected_quantity: 0, unit_price: 1000, gst_amount: 1800, line_total: 11800 }],
    };
    const baseDc = {
      id: UUIDS.DC_1,
      delivery_challan_number: 'TEST_DC_001',
      purchase_order_id: UUIDS.PO_1,
      total_amount: 11800,
      items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, delivered_quantity: 10, unitPrice: 1000, taxableAmount: 10000, cgst: 900, sgst: 900, igst: 0, gstAmount: 1800, lineTotal: 11800 }],
    };
    const mismatchPrice = compareThreeWayDocuments({
      purchaseOrder: basePo,
      grn: baseGrn,
      grns: [baseGrn],
      deliveryChallan: baseDc,
      invoice: {
        id: UUIDS.INV_1,
        invoice_number: 'TEST_INV_PRICE_ERR',
        purchase_order_id: UUIDS.PO_1,
        vendor_id: vendor1Id,
        vendor: basePo.vendor,
        amount: 12980,
        invoice_total: 12980,
        tax_summary: { subtotal: 11000, gstAmount: 1980, cgst: 990, sgst: 990, igst: 0 },
        line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, unitPrice: 1100, taxableAmount: 11000, cgst: 990, sgst: 990, igst: 0, gstAmount: 1980, lineTotal: 12980 }],
      },
    });
    assert.notEqual(mismatchPrice.status, 'MATCHED', 'Unit price mismatch must prevent MATCHED status');
    assert.ok(mismatchPrice.unmatched_fields.some((f) => f.field === 'unit_price'));

    const mismatchGst = compareThreeWayDocuments({
      purchaseOrder: basePo,
      grn: baseGrn,
      grns: [baseGrn],
      deliveryChallan: baseDc,
      invoice: {
        id: UUIDS.INV_1,
        invoice_number: 'TEST_INV_IGST_ERR',
        purchase_order_id: UUIDS.PO_1,
        vendor_id: vendor1Id,
        vendor: basePo.vendor,
        amount: 11800,
        invoice_total: 11800,
        tax_summary: { subtotal: 10000, gstAmount: 1800, cgst: 0, sgst: 0, igst: 1800 },
        line_items: [{ itemCode: 'TEST_LAPTOP_001', itemName: 'TEST_LAPTOP_001 ThinkPad Pro', quantity: 10, unitPrice: 1000, taxableAmount: 10000, cgst: 0, sgst: 0, igst: 1800, gstAmount: 1800, lineTotal: 11800 }],
      },
    });
    assert.notEqual(mismatchGst.status, 'MATCHED', 'CGST/SGST vs IGST mismatch must be flagged');
    assert.ok(mismatchGst.unmatched_fields.some((f) => f.field === 'cgst' || f.field === 'igst'));

    const rejectedReceiptMatch = compareThreeWayDocuments({
      purchaseOrder: basePo,
      grn: { ...baseGrn, status: 'REJECTED' },
      grns: [{ ...baseGrn, status: 'REJECTED' }],
      deliveryChallan: baseDc,
      invoice: {
        id: UUIDS.INV_1,
        invoice_number: 'TEST_INV_REJ_REC',
        purchase_order_id: UUIDS.PO_1,
        vendor_id: vendor1Id,
        vendor: basePo.vendor,
        amount: 11800,
        invoice_total: 11800,
        tax_summary: basePo.tax_summary,
        line_items: basePo.line_items,
      },
    });
    assert.ok(rejectedReceiptMatch.warnings.length > 0 || rejectedReceiptMatch.status !== 'MATCHED', 'Rejected Receipt must warn/prevent clean approval');
    void invId;
  } finally {
    prisma.$transaction = originals.tx;
    prisma.$queryRaw = originals.queryRawTagged;
    prisma.$executeRaw = originals.execRawTagged;
    prisma.$queryRawUnsafe = originals.queryRaw;
    prisma.$executeRawUnsafe = originals.execRaw;
    prisma.user.findUnique = originals.userFindUnique;
    prisma.user.findFirst = originals.userFindFirst;
    prisma.user.findMany = originals.userFindMany;
    prisma.user.count = originals.userCount;
    prisma.vendor.create = originals.vendorCreate;
    prisma.vendor.findFirst = originals.vendorFindFirst;
    prisma.vendor.findUnique = originals.vendorFindUnique;
    prisma.vendor.findMany = originals.vendorFindMany;
    prisma.vendor.update = originals.vendorUpdate;
    prisma.vendor.count = originals.vendorCount;
    productRequestRepository.create = originals.prCreate;
    productRequestRepository.findById = originals.prFindById;
    productRequestRepository.findAll = originals.prFindAll;
    productRequestRepository.update = originals.prUpdate;
    prisma.productRequest.findFirst = originals.prModelFindFirst;
    prisma.productRequest.findUnique = originals.prModelFindUnique;
    prisma.productRequest.findMany = originals.prModelFindMany;
    prisma.productRequest.count = originals.prModelCount;
    prisma.productRequest.create = originals.prModelCreate;
    prisma.productRequest.update = originals.prModelUpdate;
    prisma.purchaseOrder.create = originals.poCreate;
    prisma.purchaseOrder.findUnique = originals.poFindUnique;
    prisma.purchaseOrder.findFirst = originals.poFindFirst;
    prisma.purchaseOrder.findMany = originals.poFindMany;
    prisma.purchaseOrder.update = originals.poUpdate;
    prisma.purchaseOrder.count = originals.poCount;
    prisma.purchaseOrder.aggregate = originals.poAggregate;
    prisma.warehouse.findFirst = originals.whFindFirst;
    prisma.warehouse.findUnique = originals.whFindUnique;
    prisma.warehouse.findMany = originals.whFindMany;
    prisma.inventoryItem.findFirst = originals.itemFindFirst;
    prisma.inventoryItem.findUnique = originals.itemFindUnique;
    prisma.inventoryItem.create = originals.itemCreate;
    prisma.warehouseStock.findUnique = originals.stockFindUnique;
    prisma.warehouseStock.upsert = originals.stockUpsert;
    prisma.warehouseStock.update = originals.stockUpdate;
    prisma.stockInward.create = originals.inwardCreate;
    prisma.stockInward.findFirst = originals.inwardFindFirst;
    prisma.stockInward.count = originals.inwardCount;
    prisma.stockMovement.create = originals.movementCreate;
    prisma.stockMovement.findMany = originals.movementFindMany;
    prisma.goodsReceiptNote.findFirst = originals.grnFindFirst;
    prisma.goodsReceiptNote.findUnique = originals.grnFindUnique;
    prisma.goodsReceiptNote.findMany = originals.grnFindMany;
    prisma.goodsReceiptNote.count = originals.grnCount;
    prisma.goodsReceiptNote.create = originals.grnCreate;
    prisma.goodsReceiptNote.update = originals.grnUpdate;
    prisma.goodsReceiptItem.update = originals.grnItemUpdate;
    prisma.goodsReceiptItem.deleteMany = originals.grnItemDeleteMany;
    prisma.deliveryChallan.findFirst = originals.dcFindFirst;
    prisma.deliveryChallan.findMany = originals.dcFindMany;
    prisma.deliveryChallan.findUnique = originals.dcFindUnique;
    prisma.deliveryChallan.create = originals.dcCreate;
    prisma.invoice.findFirst = originals.invFindFirst;
    prisma.invoice.findUnique = originals.invFindUnique;
    prisma.invoice.findMany = originals.invFindMany;
    prisma.invoice.create = originals.invCreate;
    prisma.invoice.update = originals.invUpdate;
    prisma.invoice.count = originals.invCount;
    prisma.invoice.aggregate = originals.invAggregate;
    prisma.threeWayMatch.findFirst = originals.matchFindFirst;
    prisma.threeWayMatch.findUnique = originals.matchFindUnique;
    prisma.threeWayMatch.findMany = originals.matchFindMany;
    prisma.threeWayMatch.count = originals.matchCount;
    prisma.threeWayMatch.create = originals.matchCreate;
    prisma.threeWayMatch.update = originals.matchUpdate;
    prisma.paymentApproval.findFirst = originals.paFindFirst;
    prisma.paymentApproval.findUnique = originals.paFindUnique;
    prisma.paymentApproval.findMany = originals.paFindMany;
    prisma.paymentApproval.count = originals.paCount;
    prisma.paymentApproval.create = originals.paCreate;
    prisma.paymentApproval.update = originals.paUpdate;
    paymentApprovalRepository.findById = originals.paFindById;
    paymentApprovalRepository.findPendingByInvoiceId = originals.paFindPendingByInv;
    prisma.paymentApprovalHistory.create = originals.paHistoryCreate;
    prisma.paymentApprovalHistory.createMany = originals.paHistoryCreateMany;
    prisma.paymentApprovalHistory.findMany = originals.paHistoryFindMany;
    prisma.payment.findFirst = originals.payFindFirst;
    prisma.payment.findUnique = originals.payFindUnique;
    prisma.payment.findMany = originals.payFindMany;
    prisma.payment.create = originals.payCreate;
    prisma.payment.count = originals.payCount;
    prisma.payment.aggregate = originals.payAggregate;
    prisma.auditLog.create = originals.auditCreate;
    prisma.auditLog.findMany = originals.auditFindMany;
    prisma.auditLog.count = originals.auditCount;
    prisma.approvalLog.create = originals.approvalLogCreate;
    prisma.approvalLog.findMany = originals.approvalLogFindMany;
    prisma.approvalLog.count = originals.approvalLogCount;
    prisma.notification.create = originals.notifCreate;
    prisma.notification.createMany = originals.notifCreateMany;
    prisma.notification.findFirst = originals.notifFindFirst;
    notificationService.createNotification = originals.notifSend;
    notificationService.createNotificationsForRole = originals.notifSendRole;
    prisma.quotationComparison.findMany = originals.qcFindMany;
    prisma.quotationComparison.count = originals.qcCount;
    prisma.quotationComparison.findUnique = originals.qcFindUnique;
    prisma.quotationComparison.findFirst = originals.qcFindFirst;
    prisma.quotationComparison.create = originals.qcCreate;
    prisma.quotationComparison.update = originals.qcUpdate;
    prisma.vendorQuotation.findFirst = originals.vqFindFirst;
    prisma.vendorQuotation.findUnique = originals.vqFindUnique;
    receiptDocumentRepository.ensureSchema = originals.recRepoEnsure;
    paymentRepository.transaction = originals.payRepoTx;
    paymentRepository.findById = originals.payRepoFindById;
    paymentApprovalRepository.transaction = originals.paRepoTx;
  }
});
