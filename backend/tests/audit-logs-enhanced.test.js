import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';

const { default: app } = await import('../src/app.js');
const { default: prisma } = await import('../src/config/prisma.js');
const { generateAuthTokens } = await import('../src/utils/jwt.js');
const { ROLES } = await import('../src/zodSchema/index.js');
const { sanitizeAuditPayload } = await import('../src/utils/audit-helper.js');
const { default: receiptDocumentService } = await import(
  '../src/modules/receipt-documents/receiptDocument.service.js'
);
const { default: warehouseService } = await import(
  '../src/modules/warehouse/warehouse.service.js'
);
const { default: vendorService } = await import('../src/modules/vendors/vendor.service.js');
const { default: purchaseOrderService } = await import(
  '../src/modules/purchase-orders/po.service.js'
);
const { default: paymentService } = await import('../src/modules/payments/payment.service.js');
const { default: auditService } = await import('../src/modules/audit-logs/audit.service.js');
const { backfillMissingReceiptAuditLogs } = await import(
  '../src/modules/audit-logs/audit-backfill.js'
);

const invokeApp = ({ method = 'GET', url, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    const payloadBuf = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(payloadBuf
        ? {
            'content-type': 'application/json',
            'content-length': String(payloadBuf.byteLength),
          }
        : {}),
    };

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const buf = Buffer.concat(chunks);
      const raw = buf.toString('utf8');
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: parsed });
      return origEnd(chunk, encoding, cb);
    };
    res.assignSocket(socket);
    if (payloadBuf) req.push(payloadBuf);
    req.complete = true;
    req.push(null);

    try {
      app(req, res);
    } catch (err) {
      reject(err);
    }
  });

const IDS = {
  ADMIN: 'a0000000-0000-4000-8000-000000000001',
  CM: 'a0000000-0000-4000-8000-000000000002',
  TL: 'a0000000-0000-4000-8000-000000000003',
  MGR: 'a0000000-0000-4000-8000-000000000004',
  FH: 'a0000000-0000-4000-8000-000000000005',
  VENDOR: 'b0000000-0000-4000-8000-000000000001',
  WH_CENTRAL: 'c0000000-0000-4000-8000-000000000001',
  WH_BRANCH: 'c0000000-0000-4000-8000-000000000002',
  ITEM_1: 'd0000000-0000-4000-8000-000000000001',
  PO_1: 'e0000000-0000-4000-8000-000000000001',
  PAY_1: 'f0000000-0000-4000-8000-000000000001',
};

describe('Enhanced Operational Audit Logs — Comprehensive Verification', () => {
  const users = [
    { id: IDS.ADMIN, email: 'admin@vms.test', first_name: 'Super', last_name: 'Admin', role: ROLES.SUPER_ADMIN, employee_id: 'EMP-01', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    { id: IDS.CM, email: 'cm@vms.test', first_name: 'Riya', last_name: 'Case', role: ROLES.CASE_MANAGER, employee_id: 'EMP-02', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    { id: IDS.TL, email: 'tl@vms.test', first_name: 'Arjun', last_name: 'Lead', role: ROLES.TEAM_LEAD, employee_id: 'EMP-03', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    { id: IDS.MGR, email: 'mgr@vms.test', first_name: 'Neha', last_name: 'Manager', role: ROLES.MANAGER, employee_id: 'EMP-04', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    { id: IDS.FH, email: 'fh@vms.test', first_name: 'Vikram', last_name: 'Finance', role: ROLES.FINANCE_HEAD, employee_id: 'EMP-05', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  ];

  let state;
  const originals = {};
  let tokens = {};

  const matchesCondition = (row, cond) => {
    if (!cond || typeof cond !== 'object') return true;
    for (const [k, v] of Object.entries(cond)) {
      if (v === undefined) continue;
      if (k === 'AND') {
        const list = Array.isArray(v) ? v : [v];
        if (!list.every((sub) => matchesCondition(row, sub))) return false;
      } else if (k === 'NOT') {
        const list = Array.isArray(v) ? v : [v];
        if (list.some((sub) => matchesCondition(row, sub))) return false;
      } else if (k === 'OR') {
        const list = Array.isArray(v) ? v : [v];
        if (!list.some((sub) => matchesCondition(row, sub))) return false;
      } else if (k === 'new_value' || k === 'old_value') {
        const target = row[k];
        if (!v?.path?.length) continue;
        const val = v.path.reduce((acc, p) => (acc && typeof acc === 'object' ? acc[p] : undefined), target);
        if (v.equals !== undefined && val !== v.equals) return false;
        if (v.string_contains !== undefined) {
          if (val === undefined || val === null) return false;
          if (!String(val).toLowerCase().includes(String(v.string_contains).toLowerCase())) return false;
        }
      } else if (k === 'performed_by' && typeof v === 'object') {
        if (!row.performed_by) return false;
        if (!matchesCondition(row.performed_by, v)) return false;
      } else if (k === 'created_at' && typeof v === 'object') {
        const ts = new Date(row.created_at).getTime();
        if (v.gte && ts < new Date(v.gte).getTime()) return false;
        if (v.lte && ts > new Date(v.lte).getTime()) return false;
      } else if (v === null) {
        if (row[k] !== null && row[k] !== undefined) return false;
      } else if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if (v.in && !v.in.includes(row[k])) return false;
        if (v.notIn && v.notIn.includes(row[k])) return false;
        if (v.not !== undefined && row[k] === v.not) return false;
        if (v.contains !== undefined) {
          if (!String(row[k] || '').toLowerCase().includes(String(v.contains).toLowerCase())) return false;
        }
        if (v.equals !== undefined) {
          const cmpA = row[k];
          const cmpB = v.equals;
          if (v.mode === 'insensitive') {
            if (String(cmpA || '').toLowerCase() !== String(cmpB || '').toLowerCase()) return false;
          } else if (cmpA !== cmpB) {
            return false;
          }
        }
      } else if (row[k] !== v) {
        return false;
      }
    }
    return true;
  };

  before(() => {
    originals.transaction = prisma.$transaction;
    originals.executeRaw = prisma.$executeRaw;
    originals.queryRaw = prisma.$queryRaw;
    originals.executeRawUnsafe = prisma.$executeRawUnsafe;
    originals.queryRawUnsafe = prisma.$queryRawUnsafe;
    originals.userFindUnique = prisma.user.findUnique;
    originals.userFindFirst = prisma.user.findFirst;
    originals.userFindMany = prisma.user.findMany;
    originals.auditCreate = prisma.auditLog.create;
    originals.auditCreateMany = prisma.auditLog.createMany;
    originals.auditFindMany = prisma.auditLog.findMany;
    originals.auditCount = prisma.auditLog.count;
    originals.auditFindUnique = prisma.auditLog.findUnique;
    originals.auditFindFirst = prisma.auditLog.findFirst;
    originals.approvalCreate = prisma.approvalLog.create;
    originals.approvalFindMany = prisma.approvalLog.findMany;
    originals.notifCreateMany = prisma.notification.createMany;
    originals.notifCreate = prisma.notification.create;
    originals.notifUpdateMany = prisma.notification.updateMany;
    originals.notifFindFirst = prisma.notification.findFirst;
    originals.notifFindMany = prisma.notification.findMany;
    originals.vendorCreate = prisma.vendor.create;
    originals.vendorFindFirst = prisma.vendor.findFirst;
    originals.vendorFindUnique = prisma.vendor.findUnique;
    originals.vendorFindMany = prisma.vendor.findMany;
    originals.poCreate = prisma.purchaseOrder.create;
    originals.poFindFirst = prisma.purchaseOrder.findFirst;
    originals.poFindUnique = prisma.purchaseOrder.findUnique;
    originals.poFindMany = prisma.purchaseOrder.findMany;
    originals.whFindUnique = prisma.warehouse.findUnique;
    originals.whFindFirst = prisma.warehouse.findFirst;
    originals.whFindMany = prisma.warehouse.findMany;
    originals.itemFindFirst = prisma.inventoryItem.findFirst;
    originals.itemFindUnique = prisma.inventoryItem.findUnique;
    originals.itemCreate = prisma.inventoryItem.create;
    originals.stockFindUnique = prisma.warehouseStock.findUnique;
    originals.stockUpsert = prisma.warehouseStock.upsert;
    originals.stockUpdate = prisma.warehouseStock.update;
    originals.stockCreate = prisma.warehouseStock.create;
    originals.stockFindMany = prisma.warehouseStock.findMany;
    originals.inwardCreate = prisma.stockInward.create;
    originals.inwardFindFirst = prisma.stockInward.findFirst;
    originals.inwardFindUnique = prisma.stockInward.findUnique;
    originals.inwardFindMany = prisma.stockInward.findMany;
    originals.inwardCount = prisma.stockInward.count;
    originals.outwardCreate = prisma.stockOutward.create;
    originals.outwardFindUnique = prisma.stockOutward.findUnique;
    originals.outwardFindMany = prisma.stockOutward.findMany;
    originals.transferCreate = prisma.stockTransfer.create;
    originals.transferFindUnique = prisma.stockTransfer.findUnique;
    originals.transferUpdate = prisma.stockTransfer.update;
    originals.transferFindMany = prisma.stockTransfer.findMany;
    originals.transferHistCreate = prisma.stockTransferHistory.create;
    originals.transferItemUpdate = prisma.stockTransferItem.update;
    originals.adjCreate = prisma.stockAdjustment.create;
    originals.adjFindUnique = prisma.stockAdjustment.findUnique;
    originals.adjUpdate = prisma.stockAdjustment.update;
    originals.adjFindMany = prisma.stockAdjustment.findMany;
    originals.movementCreate = prisma.stockMovement.create;
    originals.movementFindMany = prisma.stockMovement.findMany;
    originals.grnCreate = prisma.goodsReceiptNote.create;
    originals.grnFindFirst = prisma.goodsReceiptNote.findFirst;
    originals.grnFindUnique = prisma.goodsReceiptNote.findUnique;
    originals.grnFindMany = prisma.goodsReceiptNote.findMany;
    originals.grnCount = prisma.goodsReceiptNote.count;
    originals.grnUpdate = prisma.goodsReceiptNote.update;
    originals.grnUpdateMany = prisma.goodsReceiptNote.updateMany;
    originals.grnItemUpdate = prisma.goodsReceiptItem.update;
    originals.paymentUpdate = prisma.payment.update;
    originals.prFindMany = prisma.productRequest.findMany;
    originals.compFindMany = prisma.quotationComparison.findMany;
    originals.invFindMany = prisma.invoice.findMany;
    originals.payFindMany = prisma.payment.findMany;

    tokens = {
      ADMIN: generateAuthTokens(IDS.ADMIN, ROLES.SUPER_ADMIN).accessToken,
      CM: generateAuthTokens(IDS.CM, ROLES.CASE_MANAGER).accessToken,
      TL: generateAuthTokens(IDS.TL, ROLES.TEAM_LEAD).accessToken,
      MGR: generateAuthTokens(IDS.MGR, ROLES.MANAGER).accessToken,
      FH: generateAuthTokens(IDS.FH, ROLES.FINANCE_HEAD).accessToken,
    };
  });

  after(() => {
    prisma.$transaction = originals.transaction;
    prisma.$executeRaw = originals.executeRaw;
    prisma.$queryRaw = originals.queryRaw;
    prisma.$executeRawUnsafe = originals.executeRawUnsafe;
    prisma.$queryRawUnsafe = originals.queryRawUnsafe;
    prisma.user.findUnique = originals.userFindUnique;
    prisma.user.findFirst = originals.userFindFirst;
    prisma.user.findMany = originals.userFindMany;
    prisma.auditLog.create = originals.auditCreate;
    prisma.auditLog.createMany = originals.auditCreateMany;
    prisma.auditLog.findMany = originals.auditFindMany;
    prisma.auditLog.count = originals.auditCount;
    prisma.auditLog.findUnique = originals.auditFindUnique;
    prisma.auditLog.findFirst = originals.auditFindFirst;
    prisma.approvalLog.create = originals.approvalCreate;
    prisma.approvalLog.findMany = originals.approvalFindMany;
    prisma.notification.createMany = originals.notifCreateMany;
    prisma.notification.create = originals.notifCreate;
    prisma.notification.updateMany = originals.notifUpdateMany;
    prisma.notification.findFirst = originals.notifFindFirst;
    prisma.notification.findMany = originals.notifFindMany;
    prisma.vendor.create = originals.vendorCreate;
    prisma.vendor.findFirst = originals.vendorFindFirst;
    prisma.vendor.findUnique = originals.vendorFindUnique;
    prisma.vendor.findMany = originals.vendorFindMany;
    prisma.purchaseOrder.create = originals.poCreate;
    prisma.purchaseOrder.findFirst = originals.poFindFirst;
    prisma.purchaseOrder.findUnique = originals.poFindUnique;
    prisma.purchaseOrder.findMany = originals.poFindMany;
    prisma.warehouse.findUnique = originals.whFindUnique;
    prisma.warehouse.findFirst = originals.whFindFirst;
    prisma.warehouse.findMany = originals.whFindMany;
    prisma.inventoryItem.findFirst = originals.itemFindFirst;
    prisma.inventoryItem.findUnique = originals.itemFindUnique;
    prisma.inventoryItem.create = originals.itemCreate;
    prisma.warehouseStock.findUnique = originals.stockFindUnique;
    prisma.warehouseStock.upsert = originals.stockUpsert;
    prisma.warehouseStock.update = originals.stockUpdate;
    prisma.warehouseStock.create = originals.stockCreate;
    prisma.warehouseStock.findMany = originals.stockFindMany;
    prisma.stockInward.create = originals.inwardCreate;
    prisma.stockInward.findFirst = originals.inwardFindFirst;
    prisma.stockInward.findUnique = originals.inwardFindUnique;
    prisma.stockInward.findMany = originals.inwardFindMany;
    prisma.stockInward.count = originals.inwardCount;
    prisma.stockOutward.create = originals.outwardCreate;
    prisma.stockOutward.findUnique = originals.outwardFindUnique;
    prisma.stockOutward.findMany = originals.outwardFindMany;
    prisma.stockTransfer.create = originals.transferCreate;
    prisma.stockTransfer.findUnique = originals.transferFindUnique;
    prisma.stockTransfer.update = originals.transferUpdate;
    prisma.stockTransfer.findMany = originals.transferFindMany;
    prisma.stockTransferHistory.create = originals.transferHistCreate;
    prisma.stockTransferItem.update = originals.transferItemUpdate;
    prisma.stockAdjustment.create = originals.adjCreate;
    prisma.stockAdjustment.findUnique = originals.adjFindUnique;
    prisma.stockAdjustment.update = originals.adjUpdate;
    prisma.stockAdjustment.findMany = originals.adjFindMany;
    prisma.stockMovement.create = originals.movementCreate;
    prisma.stockMovement.findMany = originals.movementFindMany;
    prisma.goodsReceiptNote.create = originals.grnCreate;
    prisma.goodsReceiptNote.findFirst = originals.grnFindFirst;
    prisma.goodsReceiptNote.findUnique = originals.grnFindUnique;
    prisma.goodsReceiptNote.findMany = originals.grnFindMany;
    prisma.goodsReceiptNote.count = originals.grnCount;
    prisma.goodsReceiptNote.update = originals.grnUpdate;
    prisma.goodsReceiptNote.updateMany = originals.grnUpdateMany;
    prisma.goodsReceiptItem.update = originals.grnItemUpdate;
    prisma.payment.update = originals.paymentUpdate;
    prisma.productRequest.findMany = originals.prFindMany;
    prisma.quotationComparison.findMany = originals.compFindMany;
    prisma.invoice.findMany = originals.invFindMany;
    prisma.payment.findMany = originals.payFindMany;
  });

  beforeEach(() => {
    let seq = 1;
    const nextUuid = (prefix = '90000000') =>
      `${prefix}-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

    state = {
      auditLogs: [],
      approvalLogs: [],
      notifications: [],
      vendors: [
        {
          id: IDS.VENDOR,
          vendor_code: 'VND-2026-0001',
          name: 'Apex Tech Supplies',
          email: 'apex@vendor.test',
          phone: '9876543210',
          gst_number: '27AABCU9603R1ZM',
          tax_id: '27AABCU9603R1ZM',
          pan_number: 'AABCU9603R',
          address_line1: '123 Tech Park',
          city: 'Mumbai',
          state: 'Maharashtra',
          country: 'India',
          zip_code: '400001',
          status: 'ACTIVE',
          approval_status: 'APPROVED',
          is_active: true,
          deleted_at: null,
        },
      ],
      warehouses: [
        { id: IDS.WH_CENTRAL, code: 'WH-CEN', name: 'Central Warehouse', status: 'ACTIVE', deleted_at: null },
        { id: IDS.WH_BRANCH, code: 'WH-IND', name: 'Indore Warehouse', status: 'ACTIVE', deleted_at: null },
      ],
      items: [
        {
          id: IDS.ITEM_1,
          item_code: 'SKU-LAP-01',
          item_name: 'Enterprise Laptop',
          category: 'IT Hardware',
          uom: 'PCS',
          reorder_level: 2,
          unit_price: 500,
          status: 'ACTIVE',
          deleted_at: null,
        },
      ],
      stocks: [
        {
          id: 'stk-cen-1',
          warehouse_id: IDS.WH_CENTRAL,
          item_id: IDS.ITEM_1,
          total_quantity: 10,
          available_quantity: 10,
          reserved_quantity: 0,
          in_transit_quantity: 0,
          damaged_quantity: 0,
          status: 'IN_STOCK',
        },
      ],
      pos: [
        {
          id: IDS.PO_1,
          po_number: 'PO-2026-0099',
          vendor_id: IDS.VENDOR,
          vendor: { id: IDS.VENDOR, name: 'Apex Tech Supplies', vendor_code: 'VND-2026-0001' },
          status: 'created',
          amount: 5000,
          currency: 'INR',
          department: 'IT',
          order_date: new Date('2026-12-01'),
          line_items: [
            { item_code: 'SKU-LAP-01', item_name: 'Enterprise Laptop', quantity: 10, unit_price: 500 },
          ],
          deleted_at: null,
        },
      ],
      receipts: [],
      inwards: [],
      outwards: [],
      transfers: [],
      adjustments: [],
      movements: [],
    };

    prisma.$executeRaw = async () => 1;
    prisma.$queryRaw = async () => [{ code: 'VND-2026-0099', nextval: BigInt(101) }];
    prisma.$executeRawUnsafe = async () => 1;
    prisma.$queryRawUnsafe = async () => [{ nextval: BigInt(101) }];
    prisma.$transaction = async (fnOrArray) => {
      if (typeof fnOrArray === 'function') return fnOrArray(prisma);
      return Promise.all(fnOrArray);
    };

    prisma.user.findUnique = async ({ where }) =>
      users.find((u) => (where.id ? u.id === where.id : where.email ? u.email === where.email : false)) || null;
    prisma.user.findFirst = async ({ where = {} }) =>
      users.find((u) => matchesCondition(u, where)) || null;
    prisma.user.findMany = async ({ where = {} } = {}) =>
      users.filter((u) => matchesCondition(u, where));

    prisma.auditLog.create = async ({ data }) => {
      const entry = {
        id: nextUuid('88000000'),
        created_at: data.created_at || new Date(),
        from_status: null,
        to_status: null,
        performed_by_id: null,
        remarks: null,
        old_value: null,
        new_value: null,
        ip_address: null,
        user_agent: null,
        ...data,
        performed_by: users.find((u) => u.id === data.performed_by_id) || null,
      };
      state.auditLogs.push(entry);
      return entry;
    };

    prisma.auditLog.createMany = async ({ data = [] }) => {
      for (const row of data) {
        await prisma.auditLog.create({ data: row });
      }
      return { count: data.length };
    };

    prisma.auditLog.findMany = async ({ where = {}, skip = 0, take = 50, orderBy, distinct } = {}) => {
      let filtered = state.auditLogs.filter((row) => matchesCondition(row, where));
      if (distinct?.length) {
        const seen = new Set();
        const key = distinct[0];
        filtered = filtered.filter((r) => {
          if (seen.has(r[key])) return false;
          seen.add(r[key]);
          return true;
        });
      }
      if (orderBy?.created_at === 'asc') {
        filtered.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      } else {
        filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      }
      return filtered.slice(skip, skip + take);
    };

    prisma.auditLog.count = async ({ where = {} } = {}) =>
      state.auditLogs.filter((row) => matchesCondition(row, where)).length;

    prisma.auditLog.findUnique = async ({ where }) =>
      state.auditLogs.find((r) => r.id === where.id) || null;

    prisma.auditLog.findFirst = async ({ where = {} }) =>
      state.auditLogs.find((r) => matchesCondition(r, where)) || null;

    prisma.approvalLog.create = async ({ data }) => {
      const entry = {
        id: nextUuid('77000000'),
        created_at: new Date(),
        ...data,
        performed_by: users.find((u) => u.id === data.performed_by_id) || null,
      };
      state.approvalLogs.push(entry);
      return entry;
    };
    prisma.approvalLog.findMany = async ({ where = {} } = {}) =>
      state.approvalLogs.filter((r) => matchesCondition(r, where));

    prisma.notification.createMany = async () => ({ count: 1 });
    prisma.notification.create = async ({ data }) => ({ id: nextUuid(), ...data });
    prisma.notification.updateMany = async () => ({ count: 0 });
    prisma.notification.findFirst = async () => null;
    prisma.notification.findMany = async () => [];

    prisma.warehouse.findUnique = async ({ where }) =>
      state.warehouses.find((w) => (where.id ? w.id === where.id : where.code ? w.code === where.code : false)) || null;
    prisma.warehouse.findFirst = async ({ where = {} }) =>
      state.warehouses.find((w) => matchesCondition(w, where)) || null;
    prisma.warehouse.findMany = async () => state.warehouses;

    prisma.inventoryItem.findFirst = async ({ where = {} }) =>
      state.items.find((i) => matchesCondition(i, where)) || null;
    prisma.inventoryItem.findUnique = async ({ where }) =>
      state.items.find((i) => (where.id ? i.id === where.id : where.item_code ? i.item_code === where.item_code : false)) || null;
    prisma.inventoryItem.create = async ({ data }) => {
      const item = { id: nextUuid('dd000000'), ...data };
      state.items.push(item);
      return item;
    };

    prisma.warehouseStock.findUnique = async ({ where }) => {
      const key = where.warehouse_id_item_id;
      const found = state.stocks.find((s) =>
        key ? s.warehouse_id === key.warehouse_id && s.item_id === key.item_id : s.id === where.id
      );
      if (!found) return null;
      return {
        ...found,
        item: state.items.find((i) => i.id === found.item_id) || null,
        warehouse: state.warehouses.find((w) => w.id === found.warehouse_id) || null,
      };
    };

    prisma.warehouseStock.create = async ({ data }) => {
      const created = { id: nextUuid('st000000'), ...data };
      state.stocks.push(created);
      return created;
    };

    prisma.warehouseStock.upsert = async ({ where, create, update }) => {
      const key = where.warehouse_id_item_id;
      const idx = state.stocks.findIndex(
        (s) => s.warehouse_id === key.warehouse_id && s.item_id === key.item_id
      );
      if (idx >= 0) {
        state.stocks[idx] = { ...state.stocks[idx], ...update };
        return state.stocks[idx];
      }
      const created = { id: nextUuid('st000000'), ...create };
      state.stocks.push(created);
      return created;
    };

    prisma.warehouseStock.update = async ({ where, data }) => {
      const idx = state.stocks.findIndex((s) => s.id === where.id);
      state.stocks[idx] = { ...state.stocks[idx], ...data };
      return state.stocks[idx];
    };
    prisma.warehouseStock.findMany = async ({ where = {} } = {}) =>
      state.stocks.filter((s) => matchesCondition(s, where));

    prisma.purchaseOrder.findUnique = async ({ where }) =>
      state.pos.find((p) => (where.id ? p.id === where.id : where.po_number ? p.po_number === where.po_number : false)) || null;
    prisma.purchaseOrder.findFirst = async ({ where = {} }) =>
      state.pos.find((p) => matchesCondition(p, where)) || null;
    prisma.purchaseOrder.findMany = async ({ where = {} } = {}) =>
      state.pos.filter((p) => matchesCondition(p, where));
    prisma.purchaseOrder.create = async ({ data }) => {
      const po = {
        id: nextUuid('e0000000'),
        ...data,
        vendor: state.vendors.find((v) => v.id === data.vendor_id) || null,
      };
      state.pos.push(po);
      return po;
    };

    prisma.vendor.findFirst = async ({ where = {} } = {}) =>
      state.vendors.find((v) => matchesCondition(v, where)) || null;
    prisma.vendor.findUnique = async ({ where }) =>
      state.vendors.find((v) => v.id === where.id) || null;
    prisma.vendor.findMany = async ({ where = {} } = {}) =>
      state.vendors.filter((v) => matchesCondition(v, where));
    prisma.vendor.create = async ({ data }) => {
      const v = { id: nextUuid('b0000000'), status: 'PENDING', approval_status: 'PENDING', ...data };
      state.vendors.push(v);
      return v;
    };

    prisma.stockInward.count = async () => state.inwards.length;
    prisma.stockInward.findFirst = async ({ where = {} }) =>
      state.inwards.find((r) => matchesCondition(r, where)) || null;
    prisma.stockInward.findUnique = async ({ where }) =>
      state.inwards.find((r) => r.id === where.id) || null;
    prisma.stockInward.findMany = async ({ where = {} } = {}) =>
      state.inwards.filter((r) => matchesCondition(r, where));
    prisma.stockInward.create = async ({ data }) => {
      const warehouse = state.warehouses.find((w) => w.id === data.warehouse_id) || null;
      const items = (data.items?.create || []).map((it) => ({
        id: nextUuid('sii00000'),
        ...it,
        item: state.items.find((i) => i.id === it.item_id) || null,
      }));
      const rec = {
        id: nextUuid('si000000'),
        ...data,
        warehouse,
        items,
      };
      state.inwards.push(rec);
      return rec;
    };

    prisma.stockOutward.findUnique = async ({ where }) =>
      state.outwards.find((r) => r.id === where.id) || null;
    prisma.stockOutward.findMany = async ({ where = {} } = {}) =>
      state.outwards.filter((r) => matchesCondition(r, where));
    prisma.stockOutward.create = async ({ data }) => {
      const warehouse = state.warehouses.find((w) => w.id === data.warehouse_id) || null;
      const items = (data.items?.create || []).map((it) => ({
        id: nextUuid('soi00000'),
        ...it,
        item: state.items.find((i) => i.id === it.item_id) || null,
      }));
      const rec = { id: nextUuid('so000000'), ...data, warehouse, items };
      state.outwards.push(rec);
      return rec;
    };

    prisma.stockTransfer.create = async ({ data }) => {
      const source_warehouse = state.warehouses.find((w) => w.id === data.source_warehouse_id) || null;
      const destination_warehouse = state.warehouses.find((w) => w.id === data.destination_warehouse_id) || null;
      const items = (data.items?.create || []).map((it) => ({
        id: nextUuid('sti00000'),
        ...it,
        item: state.items.find((i) => i.id === it.item_id) || null,
      }));
      const tr = {
        id: nextUuid('stf00000'),
        ...data,
        source_warehouse,
        destination_warehouse,
        items,
        history: [],
      };
      state.transfers.push(tr);
      return tr;
    };
    prisma.stockTransfer.findUnique = async ({ where }) =>
      state.transfers.find((t) => t.id === where.id) || null;
    prisma.stockTransfer.findMany = async ({ where = {} } = {}) =>
      state.transfers.filter((t) => matchesCondition(t, where));
    prisma.stockTransfer.update = async ({ where, data }) => {
      const idx = state.transfers.findIndex((t) => t.id === where.id);
      state.transfers[idx] = { ...state.transfers[idx], ...data };
      return state.transfers[idx];
    };
    prisma.stockTransferItem.update = async ({ where, data }) => {
      for (const tr of state.transfers) {
        const it = tr.items.find((x) => x.id === where.id);
        if (it) Object.assign(it, data);
      }
    };
    prisma.stockTransferHistory.create = async ({ data }) => ({ id: nextUuid(), ...data });

    prisma.stockAdjustment.create = async ({ data }) => {
      const warehouse = state.warehouses.find((w) => w.id === data.warehouse_id) || null;
      const items = (data.items?.create || []).map((it) => ({
        id: nextUuid('saji0000'),
        ...it,
        item: state.items.find((i) => i.id === it.item_id) || null,
      }));
      const adj = { id: nextUuid('saj00000'), ...data, warehouse, items };
      state.adjustments.push(adj);
      return adj;
    };
    prisma.stockAdjustment.findUnique = async ({ where }) =>
      state.adjustments.find((a) => a.id === where.id) || null;
    prisma.stockAdjustment.findMany = async ({ where = {} } = {}) =>
      state.adjustments.filter((a) => matchesCondition(a, where));
    prisma.stockAdjustment.update = async ({ where, data }) => {
      const idx = state.adjustments.findIndex((a) => a.id === where.id);
      state.adjustments[idx] = { ...state.adjustments[idx], ...data };
      return state.adjustments[idx];
    };

    prisma.stockMovement.create = async ({ data }) => {
      const mv = { id: nextUuid('mv000000'), ...data };
      state.movements.push(mv);
      return mv;
    };
    prisma.stockMovement.findMany = async ({ where = {} } = {}) =>
      state.movements
        .filter((m) => matchesCondition(m, where))
        .map((m) => ({ ...m, item: m.item || state.items.find((i) => i.id === m.item_id) || null }));

    prisma.goodsReceiptNote.count = async () => state.receipts.length;
    prisma.goodsReceiptNote.create = async ({ data }) => {
      const id = nextUuid('91000000');
      const items = (data.items?.create || []).map((it) => ({
        id: nextUuid('92000000'),
        ...it,
        created_at: new Date(),
      }));
      const rec = {
        id,
        ...data,
        deleted_at: null,
        items,
        attachments: [],
        purchase_order: state.pos.find((p) => p.id === data.purchase_order_id) || null,
        vendor: state.vendors.find((v) => v.id === data.vendor_id) || null,
        warehouse: state.warehouses.find((w) => w.id === data.warehouse_id) || null,
        approved_by: null,
        created_at: new Date(),
      };
      state.receipts.push(rec);
      return rec;
    };
    prisma.goodsReceiptNote.findFirst = async ({ where = {} }) =>
      state.receipts.find((r) => matchesCondition(r, where)) || null;
    prisma.goodsReceiptNote.findUnique = async ({ where }) =>
      state.receipts.find((r) => (where.id ? r.id === where.id : r.grn_number === where.grn_number)) || null;
    prisma.goodsReceiptNote.findMany = async ({ where = {} } = {}) =>
      state.receipts.filter((r) => matchesCondition(r, where));
    prisma.goodsReceiptNote.update = async ({ where, data }) => {
      const idx = state.receipts.findIndex((r) => r.id === where.id);
      const updated = { ...state.receipts[idx], ...data };
      if (data.approved_by_id) {
        updated.approved_by = users.find((u) => u.id === data.approved_by_id) || null;
      }
      state.receipts[idx] = updated;
      return updated;
    };
    prisma.goodsReceiptNote.updateMany = async ({ where, data }) => {
      let count = 0;
      for (let i = 0; i < state.receipts.length; i++) {
        if (matchesCondition(state.receipts[i], where)) {
          state.receipts[i] = { ...state.receipts[i], ...data };
          count++;
        }
      }
      return { count };
    };
    prisma.goodsReceiptItem.update = async ({ where, data }) => {
      for (const r of state.receipts) {
        const it = r.items.find((x) => x.id === where.id);
        if (it) Object.assign(it, data);
      }
    };

    prisma.productRequest.findMany = async () => [];
    prisma.quotationComparison.findMany = async () => [];
    prisma.invoice.findMany = async () => [];
    prisma.payment.findMany = async () => [];
    prisma.payment.update = async ({ where, data }) => ({ id: where.id, ...data });
  });

  it('captures complete GRN lifecycle (create, submit, inspection accepted/rejected/damaged without double-counting, approve, atomic inventory_posted + stock_inward_created)', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const tlUser = users.find((u) => u.id === IDS.TL);

    // 1. Create Draft GRN with damaged items (subset of rejected -> 5 accepted + 3 rejected including 2 damaged = 8 received)
    const created = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        deliveryChallanNo: 'DC-AUD-01',
        vendorInvoiceRef: 'VINV-AUD-01',
        receivedBy: 'Riya Case',
        goodsCondition: 'PARTIAL_DAMAGE',
        inspectionRemarks: 'Screen bezel cracked on 2 units',
        items: [
          {
            item_code: 'SKU-LAP-01',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 10,
            received_quantity: 8,
            accepted_quantity: 5,
            rejected_quantity: 3,
            damaged_quantity: 2,
            goods_condition: 'PARTIAL_DAMAGE',
            unit_price: 500,
            remarks: '2 screen damage + 1 wrong spec',
          },
        ],
      },
      cmUser
    );

    assert.equal(created.grn_number.startsWith('GRN-'), true);
    const createActions = state.auditLogs.map((l) => l.action);
    assert.ok(createActions.includes('receipt_created'));
    assert.ok(createActions.includes('goods_received'));
    assert.ok(createActions.includes('goods_damaged'));

    // Damaged quantity stored cleanly in line_items JSON without double counting
    assert.equal(created.line_items[0].damaged_quantity, 2);
    assert.equal(created.line_items[0].rejected_quantity, 3);
    assert.equal(created.line_items[0].accepted_quantity, 5);

    // 2. Submit for verification (PO amount is ₹5000 <= ₹10,000 -> TEAM_LEAD)
    await receiptDocumentService.submitReceipt(created.id, cmUser);
    assert.ok(state.auditLogs.some((l) => l.action === 'receipt_submitted'));

    // Stock unchanged before approval
    assert.equal(state.stocks[0].total_quantity, 10);

    // 3. Approve -> runs inspection audit events + receipt_approved + atomic inventory posting (10 -> +5 -> 15)
    await receiptDocumentService.approveReceipt(
      created.id,
      { remarks: 'Approved 5 undamaged units' },
      tlUser
    );

    const actions = state.auditLogs.map((l) => l.action);
    for (const expectedAction of [
      'receipt_created',
      'goods_received',
      'goods_short_supplied',
      'receipt_submitted',
      'goods_inspected',
      'goods_accepted',
      'goods_rejected',
      'goods_damaged',
      'receipt_approved',
      'inventory_posted',
      'stock_inward_created',
    ]) {
      assert.ok(actions.includes(expectedAction), `Expected audit action ${expectedAction}`);
    }

    // Verify ALL 12 per-item quantities & stock deltas
    const postedLog = state.auditLogs.find((l) => l.action === 'inventory_posted');
    assert.equal(postedLog.new_value.warehouseId, IDS.WH_CENTRAL);
    assert.equal(postedLog.new_value.warehouseName, 'Central Warehouse');
    assert.equal(postedLog.new_value.grnNumber, created.grn_number);
    assert.equal(postedLog.new_value.poNumber, 'PO-2026-0099');
    const itemLog = postedLog.new_value.items[0];
    assert.equal(itemLog.orderedQuantity, 10);
    assert.equal(itemLog.previouslyReceivedQuantity, 0);
    assert.equal(itemLog.currentReceivedQuantity, 8);
    assert.equal(itemLog.totalReceivedQuantity, 8);
    assert.equal(itemLog.acceptedQuantity, 5);
    assert.equal(itemLog.rejectedQuantity, 3);
    assert.equal(itemLog.damagedQuantity, 2);
    assert.equal(itemLog.shortQuantity, 2);
    assert.equal(itemLog.remainingPoQuantity, 2);
    assert.equal(itemLog.inventoryPostedQuantity, 5);
    assert.equal(state.stocks[0].total_quantity, 15);
    assert.deepEqual(
      {
        prev: postedLog.new_value.stockChanges[0].previousStock,
        chg: postedLog.new_value.stockChanges[0].changeQuantity,
        upd: postedLog.new_value.stockChanges[0].updatedStock,
      },
      { prev: 10, chg: 5, upd: 15 }
    );

    // 4. Repeat/idempotency check: re-executing inventory posting does NOT duplicate audit or increment stock
    const logCountBefore = state.auditLogs.length;
    const retryRes = await receiptDocumentService.executeInventoryPosting(created.id, tlUser);
    assert.equal(retryRes.alreadyPosted, true);
    assert.equal(state.stocks[0].total_quantity, 15);
    assert.equal(state.auditLogs.length, logCountBefore);
  });

  it('logs inventory_posting_failed and leaves stock untouched when inventory posting fails', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const tlUser = users.find((u) => u.id === IDS.TL);

    const created = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        items: [
          {
            item_code: 'SKU-LAP-01',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 10,
            received_quantity: 4,
            accepted_quantity: 4,
            rejected_quantity: 0,
            unit_price: 500,
          },
        ],
      },
      cmUser
    );
    await receiptDocumentService.submitReceipt(created.id, cmUser);

    await prisma.goodsReceiptNote.update({
      where: { id: created.id },
      data: { status: 'ACCEPTED', approved_by_id: tlUser.id },
    });

    const failRes = await receiptDocumentService.executeInventoryPosting(created.id, tlUser, null, {
      simulateFailure: true,
    });
    assert.equal(failRes.success, false);

    const failedLog = state.auditLogs.find((l) => l.action === 'inventory_posting_failed');
    assert.ok(failedLog);
    assert.equal(failedLog.to_status, 'FAILED');
    assert.equal(state.stocks[0].total_quantity, 10);
  });

  it('records atomic warehouse Stock Outward, Stock Transfer lifecycle, and Stock Adjustment deltas', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const mgrUser = users.find((u) => u.id === IDS.MGR);

    // Stock Outward: 10 -> -3 -> 7
    const outward = await warehouseService.createStockOutward(
      {
        warehouse_id: IDS.WH_CENTRAL,
        receiving_department: 'Engineering',
        receiving_person: 'Dev Team',
        purpose: 'INTERNAL_USE',
        remarks: 'Issued laptops',
        items: [{ item_id: IDS.ITEM_1, quantity: 3 }],
      },
      cmUser
    );
    const outwardLog = state.auditLogs.find((l) => l.action === 'stock_outward_created');
    assert.ok(outwardLog);
    assert.equal(outwardLog.new_value.outwardNumber, outward.outward_number);
    assert.equal(outwardLog.new_value.stockChanges[0].previousStock, 10);
    assert.equal(outwardLog.new_value.stockChanges[0].changeQuantity, -3);
    assert.equal(outwardLog.new_value.stockChanges[0].updatedStock, 7);

    // Stock Adjustment: 7 -> -2 (DAMAGED) -> 5
    const adj = await warehouseService.requestStockAdjustment(
      {
        warehouse_id: IDS.WH_CENTRAL,
        reason: 'DAMAGED',
        remarks: 'Water damage in storage',
        items: [{ item_id: IDS.ITEM_1, adjustment_quantity: -2 }],
      },
      cmUser
    );
    assert.ok(state.auditLogs.some((l) => l.action === 'stock_adjustment_requested'));

    await warehouseService.approveStockAdjustment(adj.id, { remarks: 'Verified damage' }, mgrUser);
    const adjAppLog = state.auditLogs.find((l) => l.action === 'stock_adjustment_approved');
    assert.ok(adjAppLog);
    assert.equal(adjAppLog.new_value.adjustmentType, 'DAMAGED');
    assert.equal(adjAppLog.new_value.stockChanges[0].previousStock, 7);
    assert.equal(adjAppLog.new_value.stockChanges[0].changeQuantity, -2);
    assert.equal(adjAppLog.new_value.stockChanges[0].updatedStock, 5);

    // Stock Transfer: Central (5) -> Indore (0)
    const tr = await warehouseService.createStockTransfer(
      {
        source_warehouse_id: IDS.WH_CENTRAL,
        destination_warehouse_id: IDS.WH_BRANCH,
        reason: 'Branch restock',
        items: [{ item_id: IDS.ITEM_1, requested_quantity: 2 }],
      },
      cmUser
    );
    await warehouseService.approveStockTransfer(tr.id, { remarks: 'Approved transfer' }, mgrUser);
    await warehouseService.dispatchStockTransfer(tr.id, { remarks: 'Dispatched' }, mgrUser);
    await warehouseService.receiveStockTransfer(tr.id, { remarks: 'Received at Indore' }, cmUser);

    for (const expectedTrAction of [
      'stock_transfer_requested',
      'stock_transfer_approved',
      'stock_transfer_dispatched',
      'stock_transfer_received',
    ]) {
      assert.ok(state.auditLogs.some((l) => l.action === expectedTrAction), expectedTrAction);
    }
    const recvLog = state.auditLogs.find((l) => l.action === 'stock_transfer_received');
    assert.equal(recvLog.new_value.stockChanges[0].previousStock, 0);
    assert.equal(recvLog.new_value.stockChanges[0].changeQuantity, 2);
    assert.equal(recvLog.new_value.stockChanges[0].updatedStock, 2);
  });

  it('captures previously missing procurement audit events (vendor_created, po_created, payment_failed) & strips sensitive fields', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);

    const v = await vendorService.createVendor(
      {
        name: 'Gamma Logistics',
        email: 'gamma@vendor.test',
        phone: '9876543210',
        addressLine1: '12 Main St',
        city: 'Indore',
        state: 'Madhya Pradesh',
        country: 'India',
        zipCode: '452001',
        taxId: '23AABCU9603R1ZM',
        category: 'Supplier',
        vendorType: 'Domestic',
      },
      cmUser
    );
    assert.ok(v.id);
    assert.ok(state.auditLogs.some((l) => l.action === 'vendor_created' && l.entity_id === v.id));

    const po = await purchaseOrderService.createPurchaseOrder(
      {
        vendorId: IDS.VENDOR,
        currency: 'INR',
        amount: 500,
        items: [{ itemCode: 'SKU-LAP-01', itemName: 'Enterprise Laptop', quantity: 1, unitPrice: 500 }],
      },
      cmUser
    );
    assert.ok(
      state.auditLogs.some(
        (l) => l.entity_type === 'purchase_order' && l.entity_id === po.id && l.action === 'po_created'
      )
    );

    await paymentService.processGatewayPayment(IDS.PAY_1, {
      id: IDS.PAY_1,
      status: 'INITIATED',
      payment_provider: 'NON_EXISTENT_PROVIDER_FOR_AUDIT_TEST',
      amount: 500,
      currency: 'INR',
      payment_number: 'PAY-E2E-FAIL',
      invoice_id: null,
    });
    assert.ok(state.auditLogs.some((l) => l.action === 'payment_failed' && l.entity_id === IDS.PAY_1));

    const sanitized = sanitizeAuditPayload({
      password: 'secret',
      token: 'jwt-abc',
      bank_account_no: '123456789012',
      account_number: '99887766',
      ifsc: 'HDFC0001234',
      otp: '123456',
      secret: 'top-secret',
      vendorName: 'Gamma Logistics',
    });
    assert.deepEqual(sanitized, { vendorName: 'Gamma Logistics' });
  });

  it('supports Admin API /filters, warehouseId/role/GRN/PO search, detail timeline, and enforces read-only HTTP endpoints', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const tlUser = users.find((u) => u.id === IDS.TL);

    const grn = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        items: [
          {
            item_code: 'SKU-LAP-01',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 10,
            received_quantity: 3,
            accepted_quantity: 3,
            rejected_quantity: 0,
            unit_price: 500,
          },
        ],
      },
      cmUser
    );
    await receiptDocumentService.submitReceipt(grn.id, cmUser);
    await receiptDocumentService.approveReceipt(grn.id, { remarks: 'Verified OK' }, tlUser);

    // 1. Filter options endpoint
    const filtersRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs/filters',
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(filtersRes.status, 200);
    assert.equal(filtersRes.body.data.warehouses.length, 2);
    assert.ok(filtersRes.body.data.actors.some((a) => a.id === IDS.CM));
    assert.ok(filtersRes.body.data.roles.includes(ROLES.CASE_MANAGER));

    // 2. Search by GRN number & filter by warehouseId
    const byGrn = await invokeApp({
      method: 'GET',
      url: `/api/v1/audit-logs?search=${encodeURIComponent(grn.grn_number)}&warehouseId=${IDS.WH_CENTRAL}`,
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(byGrn.status, 200);
    assert.ok(byGrn.body.logs.length >= 4);
    assert.ok(byGrn.body.logs.every((l) => l.grnNumber === grn.grn_number));

    // 3. Role filter works for SUPER_ADMIN
    const byRole = await invokeApp({
      method: 'GET',
      url: `/api/v1/audit-logs?role=${ROLES.TEAM_LEAD}`,
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(byRole.status, 200);
    assert.ok(byRole.body.logs.length > 0);
    assert.ok(byRole.body.logs.every((l) => l.performed_by?.role === ROLES.TEAM_LEAD));

    // 4. Detail endpoint includes Sections A-F + transactionDetails + relatedEvents chronological timeline
    const postedLog = state.auditLogs.find((l) => l.action === 'inventory_posted');
    const detailRes = await invokeApp({
      method: 'GET',
      url: `/api/v1/audit-logs/${postedLog.id}`,
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.transactionDetails.grnNumber, grn.grn_number);
    assert.equal(detailRes.body.data.transactionDetails.poNumber, 'PO-2026-0099');
    assert.equal(detailRes.body.data.transactionDetails.warehouseName, 'Central Warehouse');
    assert.equal(detailRes.body.data.transactionDetails.items[0].previousStock, 10);
    assert.equal(detailRes.body.data.transactionDetails.items[0].changeQuantity, 3);
    assert.equal(detailRes.body.data.transactionDetails.items[0].updatedStock, 13);
    assert.equal(detailRes.body.data.sections.sectionA_purchaseOrder.poNumber, 'PO-2026-0099');
    assert.equal(detailRes.body.data.sections.sectionB_goodsReceiving.grnNumber, grn.grn_number);
    assert.equal(detailRes.body.data.sections.sectionC_qualityInspection.items[0].shortQuantity, 7);
    assert.equal(detailRes.body.data.sections.sectionD_inventoryPosting.acceptedQuantityPosted, 3);
    assert.equal(detailRes.body.data.sections.sectionE_approvalHistory.approvedBy, 'Arjun Lead');
    assert.ok(detailRes.body.data.relatedEvents.length >= 4);

    // 4b. Test goodsOutcome filter & excludeLogin filter
    await prisma.auditLog.create({
      data: {
        entity_type: 'user',
        entity_id: IDS.ADMIN,
        action: 'login_success',
        performed_by_id: IDS.ADMIN,
        remarks: 'User logged in',
      },
    });
    const noLoginRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs?excludeLogin=true',
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(noLoginRes.status, 200);
    assert.equal(noLoginRes.body.logs.some((l) => l.action === 'login_success'), false);
    assert.equal(noLoginRes.body.logs.find((l) => l.action === 'inventory_posted').shortQuantity, 7);

    const shortOutcomeRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs?goodsOutcome=SHORT',
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(shortOutcomeRes.status, 200);
    assert.ok(shortOutcomeRes.body.logs.length > 0);
    assert.ok(shortOutcomeRes.body.logs.every((l) => l.grnNumber === grn.grn_number));

    // 5. Read-only guarantee: no POST / PATCH / DELETE on /api/v1/audit-logs
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const mutRes = await invokeApp({
        method: m,
        url: `/api/v1/audit-logs/${postedLog.id}`,
        headers: { Authorization: `Bearer ${tokens.ADMIN}` },
        body: { remarks: 'tamper' },
      });
      assert.equal([404, 405].includes(mutRes.status), true, `${m} should not be allowed`);
    }

    // 6. Unauthorized role check: Case Manager cannot read system-wide audit logs
    const unauthRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { Authorization: `Bearer ${tokens.CM}` },
    });
    assert.equal(unauthRes.status, 403);
    void auditService;
  });

  it('tracks partial + second delivery across multiple GRNs for one PO (Ordered 15 -> 10 rec/7 acc/3 rej/2 dmg/5 short -> 8 remaining rec)', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const tlUser = users.find((u) => u.id === IDS.TL);

    state.pos[0].line_items = [
      { item_code: 'SKU-LAP-01', item_name: 'Enterprise Laptop', quantity: 15, unit_price: 500 },
    ];
    state.pos[0].amount = 7500;

    // Partial Delivery #1: Ordered 15, Received 10, Accepted 7, Rejected 3, Damaged 2 -> Short 5, Inventory Posted 7
    const grn1 = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        submitImmediately: true,
        goodsCondition: 'DAMAGED',
        inspectionRemarks: '2 damaged hinges, 1 wrong color',
        items: [
          {
            item_code: 'SKU-LAP-01',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 15,
            received_quantity: 10,
            accepted_quantity: 7,
            rejected_quantity: 3,
            damaged_quantity: 2,
            item_condition: 'DAMAGED',
            inspection_remarks: '2 hinges crushed',
            unit_price: 500,
          },
        ],
      },
      cmUser
    );
    await receiptDocumentService.approveReceipt(grn1.id, { remarks: 'Partial approved 7' }, tlUser);

    const post1 = state.auditLogs.find(
      (l) => l.entity_id === grn1.id && l.action === 'inventory_posted'
    );
    assert.ok(post1);
    const q1 = post1.new_value.items[0];
    assert.equal(q1.orderedQuantity, 15);
    assert.equal(q1.previouslyReceivedQuantity, 0);
    assert.equal(q1.currentReceivedQuantity, 10);
    assert.equal(q1.totalReceivedQuantity, 10);
    assert.equal(q1.acceptedQuantity, 7);
    assert.equal(q1.rejectedQuantity, 3);
    assert.equal(q1.damagedQuantity, 2);
    assert.equal(q1.shortQuantity, 5);
    assert.equal(q1.inventoryPostedQuantity, 7);
    assert.equal(q1.remainingPoQuantity, 5);
    assert.equal(state.stocks[0].total_quantity, 17);

    // Partial Delivery #2 completing remaining 8 good units (15 - 7 accepted = 8 remaining)
    const grn2 = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        submitImmediately: true,
        items: [
          {
            item_code: 'SKU-LAP-01',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 15,
            received_quantity: 8,
            accepted_quantity: 8,
            rejected_quantity: 0,
            damaged_quantity: 0,
            unit_price: 500,
          },
        ],
      },
      cmUser
    );
    await receiptDocumentService.approveReceipt(grn2.id, { remarks: 'Final batch accepted' }, tlUser);

    const post2 = state.auditLogs.find(
      (l) => l.entity_id === grn2.id && l.action === 'inventory_posted'
    );
    const q2 = post2.new_value.items[0];
    assert.equal(q2.orderedQuantity, 15);
    assert.equal(q2.previouslyReceivedQuantity, 7);
    assert.equal(q2.currentReceivedQuantity, 8);
    assert.equal(q2.totalReceivedQuantity, 15);
    assert.equal(q2.acceptedQuantity, 8);
    assert.equal(q2.shortQuantity, 0);
    assert.equal(q2.inventoryPostedQuantity, 8);
    assert.equal(state.stocks[0].total_quantity, 25);
  });

  it('idempotently backfills missing GRN & StockInward audit events preserving original timestamps & actors', async () => {
    const legacyCreatedAt = new Date('2026-12-07T09:53:14.913Z');
    const legacyApprovedAt = new Date('2026-12-07T10:05:50.187Z');
    const legacyPostedAt = new Date('2026-12-07T10:05:52.652Z');

    const legacyGrnId = '91000000-0000-4000-8000-000000000017';
    const legacyInwId = '24bac767-f4f7-45bd-914e-a9c10273c026';

    state.inwards.push({
      id: legacyInwId,
      inward_number: 'INW-20261207-LEGACY',
      warehouse_id: IDS.WH_CENTRAL,
      goods_receipt_note_id: legacyGrnId,
      status: 'CONFIRMED',
      warehouse: state.warehouses[0],
      created_by: users.find((u) => u.id === IDS.TL),
      created_at: legacyPostedAt,
      items: [{ item_id: IDS.ITEM_1, quantity: 1, item: state.items[0] }],
    });

    state.movements.push({
      id: 'mv-legacy-1',
      movement_number: 'MOV-20261207-LEGACY',
      item_id: IDS.ITEM_1,
      item: state.items[0],
      warehouse_id: IDS.WH_CENTRAL,
      movement_type: 'STOCK_INWARD',
      opening_stock: 0,
      quantity_in: 1,
      quantity_out: 0,
      closing_stock: 1,
      reference_id: legacyGrnId,
      reference_number: 'INW-20261207-LEGACY',
      created_at: legacyPostedAt,
    });

    state.receipts.push({
      id: legacyGrnId,
      grn_number: 'GRN-2026-LEGACY',
      purchase_order_id: IDS.PO_1,
      purchase_order: state.pos[0],
      vendor_id: IDS.VENDOR,
      vendor: state.vendors[0],
      vendor_name: state.vendors[0].name,
      warehouse_id: IDS.WH_CENTRAL,
      warehouse: state.warehouses[0],
      status: 'ACCEPTED',
      inventory_posting_status: 'POSTED',
      goods_condition: 'GOOD_CONDITION',
      stock_inward_id: legacyInwId,
      stock_inwards: [state.inwards[state.inwards.length - 1]],
      attachments: [],
      created_by_id: IDS.CM,
      created_by: users.find((u) => u.id === IDS.CM),
      approved_by_id: IDS.TL,
      approved_by: users.find((u) => u.id === IDS.TL),
      created_at: legacyCreatedAt,
      approved_at: legacyApprovedAt,
      inventory_posted_at: legacyPostedAt,
      deleted_at: null,
      items: [
        {
          id: 'leg-it-1',
          item_code: 'SKU-LAP-01',
          item_name: 'Enterprise Laptop',
          ordered_quantity: 1,
          previously_received_quantity: 0,
          received_quantity: 1,
          accepted_quantity: 1,
          rejected_quantity: 0,
          item_condition: 'GOOD_CONDITION',
        },
      ],
    });

    // Existing sparse legacy rows
    await prisma.auditLog.create({
      data: {
        entity_type: 'receipt_document',
        entity_id: legacyGrnId,
        action: 'receipt_created',
        performed_by_id: IDS.CM,
        created_at: legacyCreatedAt,
      },
    });

    const pass1 = await backfillMissingReceiptAuditLogs(prisma);
    assert.ok(pass1.insertedCount >= 5);
    const backfilledPosted = state.auditLogs.find(
      (l) => l.entity_id === legacyGrnId && l.action === 'inventory_posted'
    );
    assert.ok(backfilledPosted);
    assert.equal(new Date(backfilledPosted.created_at).toISOString(), legacyPostedAt.toISOString());
    assert.equal(backfilledPosted.performed_by_id, IDS.TL);

    // Second pass must insert ZERO duplicates
    const pass2 = await backfillMissingReceiptAuditLogs(prisma);
    assert.equal(pass2.insertedCount, 0);
  });

  it('tracks damaged and defective quantities separately without double-counting, emits goods_defective, and filters out automated test artifacts in production view', async () => {
    const cmUser = users.find((u) => u.id === IDS.CM);
    const tlUser = users.find((u) => u.id === IDS.TL);

    const grn = await receiptDocumentService.createReceipt(
      {
        purchaseOrderId: IDS.PO_1,
        warehouseId: IDS.WH_CENTRAL,
        receiptDate: '2026-12-08',
        submitImmediately: true,
        items: [
          {
            item_name: 'Enterprise Laptop',
            item_code: 'SKU-LAP-01',
            ordered_quantity: 10,
            received_quantity: 8,
            accepted_quantity: 5,
            rejected_quantity: 3,
            damaged_quantity: 2,
            defective_quantity: 1,
            unit_price: 500,
            gst_amount: 0,
            item_condition: 'DEFECTIVE',
            inspection_remarks: '2 dented bezels, 1 defective motherboard',
          },
        ],
      },
      cmUser,
      {},
    );

    await receiptDocumentService.approveReceipt(
      grn.id,
      { remarks: 'Accepted 5 good units; rejected 2 damaged + 1 defective' },
      tlUser,
      {},
    );

    const actions = state.auditLogs.filter((l) => l.entity_id === grn.id).map((l) => l.action);
    assert.ok(actions.includes('goods_damaged'), 'Expected goods_damaged audit event');
    assert.ok(actions.includes('goods_defective'), 'Expected goods_defective audit event');

    const inspected = state.auditLogs.find((l) => l.entity_id === grn.id && l.action === 'goods_inspected');
    assert.equal(inspected.new_value.totalAcceptedQuantity, 5);
    assert.equal(inspected.new_value.totalRejectedQuantity, 3);
    assert.equal(inspected.new_value.totalDamagedQuantity, 2);
    assert.equal(inspected.new_value.totalDefectiveQuantity, 1);
    assert.equal(inspected.new_value.totalShortQuantity, 2);
    assert.equal(inspected.new_value.items[0].inventoryPostedQuantity, 0);
    const posted = state.auditLogs.find((l) => l.entity_id === grn.id && l.action === 'inventory_posted');
    assert.equal(posted.new_value.items[0].inventoryPostedQuantity, 5);

    // Seed synthetic automated test noise and confirm production view hides it by default
    await prisma.auditLog.create({
      data: {
        entity_type: 'three_way_match',
        entity_id: '00000000-0000-4000-8000-999999999999',
        action: 'mismatch_detected',
        remarks: 'Automated node test noise',
        performed_by_id: IDS.CM,
        user_agent: 'node',
        created_at: new Date(),
      },
    });
    await prisma.auditLog.create({
      data: {
        entity_type: 'product_request',
        entity_id: '00000000-0000-4000-8000-999999999998',
        action: 'po_created',
        remarks: 'Linked Purchase Order PO-2026-9999 created from PR-E2E-A-123456.',
        performed_by_id: IDS.CM,
        created_at: new Date(),
      },
    });

    const listRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/audit-logs?excludeLogin=true',
      headers: { Authorization: `Bearer ${tokens.ADMIN}` },
    });
    assert.equal(listRes.status, 200);
    assert.ok(
      !listRes.body.logs.some((l) => l.user_agent === 'node' || String(l.remarks || '').includes('PR-E2E-')),
      'Production audit log API must exclude confirmed automated test-runner noise',
    );
  });
});
