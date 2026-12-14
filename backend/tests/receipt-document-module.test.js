import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const { default: app } = await import('../src/app.js');
const { default: prisma } = await import('../src/config/prisma.js');
const { generateAuthTokens } = await import('../src/utils/jwt.js');
const { default: receiptDocumentService } = await import(
  '../src/modules/receipt-documents/receiptDocument.service.js'
);
const { compareThreeWayDocuments } = await import(
  '../src/modules/three-way-matching/matching.utils.js'
);
const { ROLES } = await import('../src/zodSchema/index.js');
const { PERMISSION_KEYS, getPermissionsForRole } = await import(
  '../src/modules/auth/role-permissions.js'
);

const root = path.resolve(process.cwd(), '..');

const invokeApp = ({ method = 'GET', url, headers = {}, body = null, rawBuffer = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    const payloadBuf = rawBuffer || (body ? Buffer.from(JSON.stringify(body), 'utf8') : null);
    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(payloadBuf
        ? {
            ...(!rawBuffer ? { 'content-type': 'application/json' } : {}),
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
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: parsed,
        rawBuffer: buf,
      });
      return origEnd(chunk, encoding, cb);
    };
    res.assignSocket(socket);
    if (rawBuffer) {
      setTimeout(() => {
        req.push(payloadBuf);
        req.complete = true;
        req.push(null);
      }, 10);
    } else {
      if (payloadBuf) req.push(payloadBuf);
      req.complete = true;
      req.push(null);
    }

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

const buildMultipartBody = ({ fields = {}, files = [] }) => {
  const boundary = `----VmsTestBoundary${Date.now()}`;
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        'utf8',
      ),
    );
  }
  for (const f of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field || 'files'}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    parts.push(f.buffer);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    rawBuffer: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
};

const UUIDS = {
  ADMIN: '10000000-0000-4000-8000-000000000001',
  CM: '10000000-0000-4000-8000-000000000002',
  TL: '10000000-0000-4000-8000-000000000003',
  MGR: '10000000-0000-4000-8000-000000000004',
  FH: '10000000-0000-4000-8000-000000000005',
  WH: '10000000-0000-4000-8000-000000000006',
  VENDOR: '20000000-0000-4000-8000-000000000001',
  PO_SMALL: '30000000-0000-4000-8000-000000000001',
  PO_MEDIUM: '30000000-0000-4000-8000-000000000002',
  PO_CANCELLED: '30000000-0000-4000-8000-000000000003',
  PO_HIGH: '30000000-0000-4000-8000-000000000004',
  WH_MAIN: '40000000-0000-4000-8000-000000000001',
  WH_INACTIVE: '40000000-0000-4000-8000-000000000002',
  INV_ITEM_1: '50000000-0000-4000-8000-000000000001',
  INVOICE_1: '60000000-0000-4000-8000-000000000001',
};

const signToken = (user) => generateAuthTokens(user.id, user.role).accessToken;

const USERS = {
  [UUIDS.ADMIN]: { id: UUIDS.ADMIN, email: 'admin@vms.test', role: ROLES.SUPER_ADMIN, first_name: 'Admin', last_name: 'User', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP001' },
  [UUIDS.CM]: { id: UUIDS.CM, email: 'cm@vms.test', role: ROLES.CASE_MANAGER, first_name: 'Case', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP002' },
  [UUIDS.TL]: { id: UUIDS.TL, email: 'tl@vms.test', role: ROLES.TEAM_LEAD, first_name: 'Team', last_name: 'Lead', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP003' },
  [UUIDS.MGR]: { id: UUIDS.MGR, email: 'mgr@vms.test', role: ROLES.MANAGER, first_name: 'Ops', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP004' },
  [UUIDS.FH]: { id: UUIDS.FH, email: 'fh@vms.test', role: ROLES.FINANCE_HEAD, first_name: 'Finance', last_name: 'Head', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP005' },
  [UUIDS.WH]: { id: UUIDS.WH, email: 'wh@vms.test', role: ROLES.WAREHOUSE, first_name: 'Warehouse', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false, employee_id: 'EMP006' },
};

let seqCounter = 100;
const nextUuid = () => `90000000-0000-4000-8000-${String(++seqCounter).padStart(12, '0')}`;

const state = {
  receipts: [],
  receiptItems: [],
  attachments: [],
  stockInwards: [],
  stockInwardItems: [],
  warehouseStocks: [],
  stockMovements: [],
  inventoryItems: [],
  approvalLogs: [],
  auditLogs: [],
  notifications: [],
  invoices: [],
  createdFiles: [],
};

const resetState = () => {
  state.receipts = [];
  state.receiptItems = [];
  state.attachments = [];
  state.stockInwards = [];
  state.stockInwardItems = [];
  state.warehouseStocks = [];
  state.stockMovements = [];
  state.inventoryItems = [
    {
      id: UUIDS.INV_ITEM_1,
      item_code: 'LAP-PRO-14',
      item_name: 'Enterprise Laptop',
      category: 'IT',
      uom: 'PCS',
      reorder_level: 2,
      unit_price: 4000,
      status: 'ACTIVE',
    },
  ];
  state.approvalLogs = [];
  state.auditLogs = [];
  state.notifications = [];
  state.invoices = [
    {
      id: UUIDS.INVOICE_1,
      invoice_number: 'INV-TEST-001',
      purchase_order_id: UUIDS.PO_SMALL,
      amount: 8000,
      invoice_total: 8000,
      status: 'PENDING_THREE_WAY_MATCH',
      three_way_match_status: 'PENDING',
      invoice_date: new Date('2026-12-01'),
      deleted_at: null,
      created_at: new Date(),
      line_items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', quantity: 2, unit_price: 4000 }],
    },
  ];
};

const VENDOR = {
  id: UUIDS.VENDOR,
  name: 'Apex Tech Supplies',
  vendor_code: 'VEND-001',
  gst_number: '27AAAAA0000A1Z5',
  email: 'vendor@apex.test',
  phone: '9876543210',
  address: 'Mumbai, MH',
  payment_terms: 'Net 30',
  deleted_at: null,
};

const POS = [
  {
    id: UUIDS.PO_SMALL,
    po_number: 'PO-2026-0001',
    vendor_id: UUIDS.VENDOR,
    vendor: VENDOR,
    status: 'created',
    amount: 8000,
    currency: 'INR',
    department: 'IT',
    requester: 'Alice IT',
    buyer: 'Case Manager',
    order_date: new Date('2026-11-20'),
    expected_delivery_date: new Date('2026-12-05'),
    delivery_address: 'WH Mumbai',
    billing_address: 'HQ Mumbai',
    delivery_terms: 'DDP',
    payment_terms: 'Net 30',
    deleted_at: null,
    created_at: new Date(),
    line_items: [
      { item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', unit: 'PCS', quantity: 10, unit_price: 800 },
    ],
  },
  {
    id: UUIDS.PO_MEDIUM,
    po_number: 'PO-2026-0002',
    vendor_id: UUIDS.VENDOR,
    vendor: VENDOR,
    status: 'created',
    amount: 50000,
    currency: 'INR',
    department: 'Operations',
    requester: 'Bob Ops',
    buyer: 'Case Manager',
    order_date: new Date('2026-11-21'),
    expected_delivery_date: new Date('2026-12-06'),
    deleted_at: null,
    created_at: new Date(),
    line_items: [
      { item_code: 'MOD-NEW-99', item_name: 'Industrial Barcode Scanner', unit: 'UNIT', quantity: 5, unit_price: 10000 },
    ],
  },
  {
    id: UUIDS.PO_HIGH,
    po_number: 'PO-2026-0003',
    vendor_id: UUIDS.VENDOR,
    vendor: VENDOR,
    status: 'created',
    amount: 150000,
    currency: 'INR',
    department: 'Infrastructure',
    requester: 'Carol Infra',
    buyer: 'Case Manager',
    order_date: new Date('2026-11-22'),
    expected_delivery_date: new Date('2026-12-07'),
    deleted_at: null,
    created_at: new Date(),
    line_items: [
      { item_code: 'SRV-RACK-01', item_name: 'Rack Server Node', unit: 'NOS', quantity: 3, unit_price: 50000 },
    ],
  },
  {
    id: UUIDS.PO_CANCELLED,
    po_number: 'PO-2026-9999',
    vendor_id: UUIDS.VENDOR,
    vendor: VENDOR,
    status: 'cancelled',
    amount: 1000,
    currency: 'INR',
    deleted_at: null,
    created_at: new Date(),
    line_items: [],
  },
];

const WAREHOUSES = [
  { id: UUIDS.WH_MAIN, code: 'WH-01', name: 'Central Warehouse', address: 'Plot 5, MIDC', city: 'Mumbai', state: 'MH', status: 'ACTIVE' },
  { id: UUIDS.WH_INACTIVE, code: 'WH-99', name: 'Closed Warehouse', address: 'Old Plot', city: 'Pune', state: 'MH', status: 'INACTIVE' },
];

const hydrateReceipt = (r) => {
  if (!r) return null;
  const items = state.receiptItems
    .filter((i) => i.goods_receipt_note_id === r.id)
    .map((i) => ({
      ...i,
      inventory_item: state.inventoryItems.find((ii) => ii.id === i.inventory_item_id) || null,
    }));
  const attachments = state.attachments
    .filter((a) => a.goods_receipt_note_id === r.id)
    .map((a) => ({ ...a, uploaded_by: USERS[a.uploaded_by_id] || null }));
  const inwards = state.stockInwards
    .filter((s) => s.goods_receipt_note_id === r.id)
    .map((s) => ({
      ...s,
      warehouse: WAREHOUSES.find((w) => w.id === s.warehouse_id) || null,
      created_by: USERS[s.created_by_id] || null,
      items: state.stockInwardItems
        .filter((si) => si.stock_inward_id === s.id)
        .map((si) => ({
          ...si,
          item: state.inventoryItems.find((ii) => ii.id === si.item_id) || null,
        })),
    }));

  return {
    ...r,
    purchase_order: POS.find((p) => p.id === r.purchase_order_id) || null,
    vendor: VENDOR,
    warehouse: WAREHOUSES.find((w) => w.id === r.warehouse_id) || null,
    created_by: USERS[r.created_by_id] || null,
    assigned_approver: USERS[r.assigned_approver_id] || null,
    approved_by: USERS[r.approved_by_id] || null,
    submitted_by: USERS[r.submitted_by_id] || null,
    reviewed_by: USERS[r.reviewed_by_id] || null,
    rejected_by: USERS[r.rejected_by_id] || null,
    updated_by: USERS[r.updated_by_id] || null,
    delivery_challan: null,
    items,
    attachments,
    stock_inwards: inwards,
  };
};

const matchWhere = (item, where = {}) => {
  for (const [key, val] of Object.entries(where)) {
    if (key === 'OR' && Array.isArray(val)) {
      if (!val.some((clause) => matchWhere(item, clause))) return false;
      continue;
    }
    if (key === 'AND' && Array.isArray(val)) {
      if (!val.every((clause) => matchWhere(item, clause))) return false;
      continue;
    }
    if (val === null) {
      if (item[key] !== null && item[key] !== undefined) return false;
      continue;
    }
    if (typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      if ('notIn' in val && val.notIn.includes(item[key])) return false;
      if ('in' in val && !val.in.includes(item[key])) return false;
      if ('not' in val && item[key] === val.not) return false;
      if ('equals' in val) {
        const a = String(item[key] || '');
        const b = String(val.equals || '');
        if (val.mode === 'insensitive' ? a.toLowerCase() !== b.toLowerCase() : a !== b) return false;
      }
      if ('contains' in val) {
        const a = String(item[key] || '');
        const b = String(val.contains || '');
        if (val.mode === 'insensitive' ? !a.toLowerCase().includes(b.toLowerCase()) : !a.includes(b)) return false;
      }
      if ('gte' in val && new Date(item[key]) < new Date(val.gte)) return false;
      if ('lte' in val && new Date(item[key]) > new Date(val.lte)) return false;
      continue;
    }
    if (item[key] !== val) return false;
  }
  return true;
};

const originals = [];
const stub = (obj, method, fn) => {
  originals.push({ obj, method, orig: obj[method] });
  obj[method] = fn;
};

describe('Receipt Document Module — End-to-End Integration Suite', () => {
  before(() => {
    const txClient = prisma;
    stub(prisma, '$executeRawUnsafe', async () => 1);
    stub(prisma, '$queryRawUnsafe', async () => [{ seq: String(++seqCounter) }]);
    stub(prisma, '$transaction', async (fn) => fn(txClient));

    stub(prisma.user, 'findUnique', async ({ where }) => USERS[where.id] || Object.values(USERS).find((u) => u.email === where.email) || null);
    stub(prisma.user, 'findFirst', async ({ where }) => Object.values(USERS).find((u) => matchWhere(u, where)) || null);
    stub(prisma.user, 'findMany', async ({ where = {} }) => Object.values(USERS).filter((u) => matchWhere(u, where)));

    stub(prisma.vendor, 'findMany', async () => [VENDOR]);
    stub(prisma.warehouse, 'findUnique', async ({ where }) => WAREHOUSES.find((w) => w.id === where.id) || null);
    stub(prisma.warehouse, 'findMany', async ({ where }) => WAREHOUSES.filter((w) => matchWhere(w, where)));
    stub(prisma.warehouse, 'count', async ({ where }) => WAREHOUSES.filter((w) => matchWhere(w, where)).length);

    stub(prisma.purchaseOrder, 'findMany', async ({ where }) =>
      POS.filter((p) => matchWhere(p, where)).map((p) => ({
        ...p,
        grns: state.receipts.filter((r) => r.purchase_order_id === p.id && !r.deleted_at).map(hydrateReceipt),
      })),
    );
    stub(prisma.purchaseOrder, 'findFirst', async ({ where }) => POS.find((p) => matchWhere(p, where)) || null);

    stub(prisma.goodsReceiptNote, 'findMany', async ({ where = {} }) =>
      state.receipts.map(hydrateReceipt).filter((r) => matchWhere(r, where)),
    );
    stub(prisma.goodsReceiptNote, 'count', async ({ where = {} }) =>
      state.receipts.filter((r) => matchWhere(r, where)).length,
    );
    stub(prisma.goodsReceiptNote, 'findFirst', async ({ where = {} }) => {
      const r = state.receipts.find((row) => matchWhere(row, where));
      return hydrateReceipt(r);
    });
    stub(prisma.goodsReceiptNote, 'create', async ({ data }) => {
      const { items, ...rest } = data;
      const newReceipt = { id: nextUuid(), created_at: new Date(), updated_at: new Date(), deleted_at: null, ...rest };
      state.receipts.push(newReceipt);
      if (items?.create) {
        for (const it of items.create) {
          state.receiptItems.push({ id: nextUuid(), goods_receipt_note_id: newReceipt.id, created_at: new Date(), updated_at: new Date(), ...it });
        }
      }
      return hydrateReceipt(newReceipt);
    });
    stub(prisma.goodsReceiptNote, 'update', async ({ where, data }) => {
      const idx = state.receipts.findIndex((r) => r.id === where.id);
      const { items, ...rest } = data;
      state.receipts[idx] = { ...state.receipts[idx], ...rest, updated_at: new Date() };
      if (items?.create) {
        for (const it of items.create) {
          state.receiptItems.push({ id: nextUuid(), goods_receipt_note_id: where.id, created_at: new Date(), updated_at: new Date(), ...it });
        }
      }
      return hydrateReceipt(state.receipts[idx]);
    });
    stub(prisma.goodsReceiptNote, 'updateMany', async ({ where = {}, data = {} }) => {
      let count = 0;
      state.receipts = state.receipts.map((r) => {
        if (!matchWhere(r, where)) return r;
        count += 1;
        return { ...r, ...data, updated_at: new Date() };
      });
      return { count };
    });

    stub(prisma.goodsReceiptItem, 'deleteMany', async ({ where }) => {
      state.receiptItems = state.receiptItems.filter((i) => i.goods_receipt_note_id !== where.goods_receipt_note_id);
      return { count: 1 };
    });
    stub(prisma.goodsReceiptItem, 'update', async ({ where, data }) => {
      const idx = state.receiptItems.findIndex((i) => i.id === where.id);
      state.receiptItems[idx] = { ...state.receiptItems[idx], ...data };
      return state.receiptItems[idx];
    });

    stub(prisma.receiptAttachment, 'create', async ({ data }) => {
      const rec = { id: nextUuid(), uploaded_at: new Date(), ...data };
      state.attachments.push(rec);
      if (data.storage_path) state.createdFiles.push(data.storage_path);
      return rec;
    });
    stub(prisma.receiptAttachment, 'findFirst', async ({ where }) =>
      state.attachments.find((a) => matchWhere(a, where)) || null,
    );
    stub(prisma.receiptAttachment, 'delete', async ({ where }) => {
      state.attachments = state.attachments.filter((a) => a.id !== where.id);
      return { id: where.id };
    });

    stub(prisma.inventoryItem, 'findUnique', async ({ where }) =>
      state.inventoryItems.find((i) => i.id === where.id) || null,
    );
    stub(prisma.inventoryItem, 'findFirst', async ({ where }) =>
      state.inventoryItems.find((i) => matchWhere(i, where)) || null,
    );
    stub(prisma.inventoryItem, 'create', async ({ data }) => {
      const created = { id: nextUuid(), reorder_level: 0, ...data };
      state.inventoryItems.push(created);
      return created;
    });

    stub(prisma.stockInward, 'findFirst', async ({ where }) =>
      state.stockInwards.find((s) => matchWhere(s, where)) || null,
    );
    stub(prisma.stockInward, 'create', async ({ data }) => {
      const { items, ...rest } = data;
      const inward = { id: nextUuid(), created_at: new Date(), ...rest };
      state.stockInwards.push(inward);
      const createdItems = [];
      for (const it of items?.create || []) {
        const si = { id: nextUuid(), stock_inward_id: inward.id, ...it };
        state.stockInwardItems.push(si);
        createdItems.push(si);
      }
      return { ...inward, items: createdItems };
    });

    stub(prisma.warehouseStock, 'findUnique', async ({ where }) => {
      const k = where.warehouse_id_item_id;
      return state.warehouseStocks.find((s) => s.warehouse_id === k.warehouse_id && s.item_id === k.item_id) || null;
    });
    stub(prisma.warehouseStock, 'upsert', async ({ where, create, update }) => {
      const k = where.warehouse_id_item_id;
      const idx = state.warehouseStocks.findIndex(
        (s) => s.warehouse_id === k.warehouse_id && s.item_id === k.item_id,
      );
      if (idx >= 0) {
        state.warehouseStocks[idx] = { ...state.warehouseStocks[idx], ...update };
        return state.warehouseStocks[idx];
      }
      const created = { id: nextUuid(), ...create };
      state.warehouseStocks.push(created);
      return created;
    });

    stub(prisma.stockMovement, 'create', async ({ data }) => {
      const m = { id: nextUuid(), created_at: new Date(), ...data };
      state.stockMovements.push(m);
      return m;
    });
    stub(prisma.stockMovement, 'findMany', async ({ where }) =>
      state.stockMovements.filter((m) => matchWhere(m, where)),
    );

    stub(prisma.approvalLog, 'create', async ({ data }) => {
      const l = { id: nextUuid(), created_at: new Date(), ...data };
      state.approvalLogs.push(l);
      return l;
    });
    stub(prisma.approvalLog, 'findMany', async ({ where }) =>
      state.approvalLogs.filter((l) => matchWhere(l, where)),
    );

    stub(prisma.auditLog, 'create', async ({ data }) => {
      const l = { id: nextUuid(), created_at: new Date(), ...data };
      state.auditLogs.push(l);
      return l;
    });
    stub(prisma.auditLog, 'findMany', async ({ where }) =>
      state.auditLogs.filter((l) => matchWhere(l, where)),
    );

    stub(prisma.notification, 'findFirst', async ({ where }) =>
      state.notifications.find((n) => matchWhere(n, where)) || null,
    );
    stub(prisma.notification, 'findMany', async ({ where = {} }) =>
      state.notifications.filter((n) => matchWhere(n, where)),
    );
    stub(prisma.notification, 'updateMany', async ({ where = {}, data = {} }) => {
      let count = 0;
      state.notifications = state.notifications.map((n) => {
        if (!matchWhere(n, where)) return n;
        count += 1;
        return { ...n, ...data };
      });
      return { count };
    });
    stub(prisma.notification, 'create', async ({ data }) => {
      const n = { id: nextUuid(), created_at: new Date(), ...data };
      state.notifications.push(n);
      return n;
    });
    stub(prisma.notification, 'createMany', async ({ data }) => {
      for (const row of data || []) {
        state.notifications.push({ id: nextUuid(), created_at: new Date(), ...row });
      }
      return { count: (data || []).length };
    });

    stub(prisma.invoice, 'findMany', async ({ where }) =>
      state.invoices.filter((i) => matchWhere(i, where)),
    );
  });

  beforeEach(() => {
    resetState();
  });

  after(() => {
    for (const f of state.createdFiles) {
      fs.promises.unlink(f).catch(() => {});
    }
    for (const rec of originals) {
      rec.obj[rec.method] = rec.orig;
    }
  });

  it('0. RBAC & Sidebar wiring: Case Manager & Warehouse sidebar/routes/permissions configured accurately', () => {
    const sidebarSrc = fs.readFileSync(path.join(root, 'frontend/src/components/layout/Sidebar.jsx'), 'utf8');
    const routesSrc = fs.readFileSync(path.join(root, 'frontend/src/routes/AppRoutes.jsx'), 'utf8');

    const whDemoBlock = sidebarSrc.slice(
      sidebarSrc.indexOf('const WAREHOUSE_NAVIGATION = ['),
      sidebarSrc.indexOf('const SUPER_ADMIN_NAVIGATION = ['),
    );
    const cmBlock = sidebarSrc.slice(
      sidebarSrc.indexOf('const CASE_MANAGER_NAVIGATION = ['),
      sidebarSrc.indexOf('const TEAM_LEAD_NAVIGATION = ['),
    );
    assert.match(whDemoBlock, /\/warehouse\/receipt-documents/);
    assert.match(cmBlock, /\/receipt-documents/);
    assert.match(routesSrc, /\/warehouse\/receipt-documents/);
    assert.match(routesSrc, /\/receipt-documents\/:id/);

    assert.ok(getPermissionsForRole(ROLES.CASE_MANAGER).includes(PERMISSION_KEYS.MANAGE_RECEIPT_DOCUMENTS));
    assert.ok(!getPermissionsForRole(ROLES.CASE_MANAGER).includes(PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS));
    assert.ok(getPermissionsForRole(ROLES.TEAM_LEAD).includes(PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS));
    assert.ok(getPermissionsForRole(ROLES.MANAGER).includes(PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS));
    assert.ok(getPermissionsForRole(ROLES.WAREHOUSE).includes(PERMISSION_KEYS.MANAGE_RECEIPT_DOCUMENTS));
    assert.ok(!getPermissionsForRole(ROLES.WAREHOUSE).includes(PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS));
    assert.ok(getPermissionsForRole(ROLES.FINANCE_HEAD).includes(PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS));
  });

  it('1-3. Case Manager & Warehouse can create Draft Receipt Documents with auto-populated PO/Vendor; unauthenticated calls return 401', async () => {
    const unauth = await invokeApp({ url: '/api/v1/receipt-documents' });
    assert.equal(unauth.status, 401);

    const cmToken = signToken(USERS[UUIDS.CM]);
    const res = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        receivedBy: 'Case Manager',
        deliveryChallanNo: 'DC-001',
        items: [
          {
            item_code: 'LAP-PRO-14',
            item_name: 'Enterprise Laptop',
            ordered_quantity: 10,
            received_quantity: 10,
            accepted_quantity: 10,
            rejected_quantity: 0,
            unit_price: 800,
          },
        ],
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.data.status, 'DRAFT');
    assert.equal(res.body.data.vendor.name, 'Apex Tech Supplies');
    assert.equal(res.body.data.purchase_order.po_number, 'PO-2026-0001');
    assert.ok(state.auditLogs.some((a) => a.action === 'receipt_created'));

    const rejectedDemoRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { 'x-warehouse-demo': 'true' },
      body: {
        purchaseOrderId: UUIDS.PO_MEDIUM,
        warehouseId: UUIDS.WH_MAIN,
        receivedBy: 'Warehouse Receiver',
        items: [{ item_code: 'MOD-NEW-99', item_name: 'Industrial Barcode Scanner', ordered_quantity: 5, received_quantity: 3, accepted_quantity: 3, rejected_quantity: 0, unit_price: 10000 }],
      },
    });
    assert.equal(rejectedDemoRes.status, 401);

    const whToken = signToken(USERS[UUIDS.WH]);
    const whRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${whToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_MEDIUM,
        warehouseId: UUIDS.WH_MAIN,
        receivedBy: 'Warehouse Receiver',
        items: [
          {
            item_code: 'MOD-NEW-99',
            item_name: 'Industrial Barcode Scanner',
            ordered_quantity: 5,
            received_quantity: 3,
            accepted_quantity: 3,
            rejected_quantity: 0,
            unit_price: 10000,
          },
        ],
      },
    });
    assert.equal(whRes.status, 201);
    assert.equal(whRes.body.data.status, 'DRAFT');
  });

  it('4-6. Blocks over-receiving, accepted+rejected > received, damaged auto-accept, and cancelled PO', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);

    const overRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 12, accepted_quantity: 12, rejected_quantity: 0, unit_price: 800 }],
      },
    });
    assert.equal(overRes.status, 400);
    assert.match(overRes.body.message, /exceeds remaining/i);

    const mathRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 5, accepted_quantity: 4, rejected_quantity: 3, unit_price: 800 }],
      },
    });
    assert.equal(mathRes.status, 400);
    assert.match(mathRes.body.message, /cannot exceed Received/i);

    const dmgRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 4, accepted_quantity: 4, rejected_quantity: 0, item_condition: 'DAMAGED', unit_price: 800 }],
      },
    });
    assert.equal(dmgRes.status, 400);
    assert.match(dmgRes.body.message, /cannot be fully auto-accepted/i);

    const cancelledPo = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_CANCELLED,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_name: 'Anything', ordered_quantity: 1, received_quantity: 1, accepted_quantity: 1 }],
      },
    });
    assert.equal(cancelledPo.status, 400);
  });

  it('7. Uploads categorized PDF attachment, prevents invalid file types, and serves protected download', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const createRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 5, accepted_quantity: 5, unit_price: 800 }],
      },
    });
    const receiptId = createRes.body.data.id;

    const badMp = buildMultipartBody({
      fields: { category: 'DELIVERY_CHALLAN' },
      files: [{ filename: 'malware.exe', contentType: 'application/octet-stream', buffer: Buffer.from('bad') }],
    });
    const badRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receiptId}/attachments`,
      headers: { Authorization: `Bearer ${cmToken}`, 'content-type': badMp.contentType },
      rawBuffer: badMp.rawBuffer,
    });
    assert.equal(badRes.status, 400);

    const pdfMp = buildMultipartBody({
      fields: { category: 'DELIVERY_CHALLAN' },
      files: [{ filename: 'challan.pdf', contentType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%test') }],
    });
    const pdfRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receiptId}/attachments`,
      headers: { Authorization: `Bearer ${cmToken}`, 'content-type': pdfMp.contentType },
      rawBuffer: pdfMp.rawBuffer,
    });
    assert.equal(pdfRes.status, 201);
    const attId = pdfRes.body.data[0].id;

    const dlUnauth = await invokeApp({ url: `/api/v1/receipt-documents/${receiptId}/attachments/${attId}` });
    assert.equal(dlUnauth.status, 401);

    const dlAuth = await invokeApp({
      url: `/api/v1/receipt-documents/${receiptId}/attachments/${attId}`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(dlAuth.status, 200);
    assert.match(String(dlAuth.headers['content-type']), /application\/pdf/);
    assert.ok(dlAuth.rawBuffer.toString('utf8').startsWith('%PDF-1.4'));
  });

  it('8-13. Full workflow: ZERO inventory before verification -> partial accept & rejected excluded -> second receipt completes PO -> idempotent posting', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const tlToken = signToken(USERS[UUIDS.TL]);
    const mgrToken = signToken(USERS[UUIDS.MGR]);

    const r1 = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 6, accepted_quantity: 0, rejected_quantity: 0, unit_price: 800 }],
      },
    });
    const r1Id = r1.body.data.id;

    const dupFail = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 5, accepted_quantity: 0, rejected_quantity: 0, unit_price: 800 }],
      },
    });
    assert.equal(dupFail.status, 400);

    const sub1 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${r1Id}/submit`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {},
    });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.body.data.status, 'PENDING_VERIFICATION');
    assert.equal(sub1.body.data.required_approval_role, 'TEAM_LEAD');

    assert.equal(state.stockInwards.length, 0);
    assert.equal(state.warehouseStocks.length, 0);
    assert.equal(state.stockMovements.length, 0);

    const selfApprove = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${r1Id}/approve`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {},
    });
    assert.equal(selfApprove.status, 403);

    const wrongTier = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${r1Id}/approve`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: {},
    });
    assert.equal(wrongTier.status, 403);

    const r1ItemId = sub1.body.data.items[0].id;
    const app1 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${r1Id}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: {
        remarks: '4 good units accepted; 2 damaged rejected.',
        items: [{ id: r1ItemId, accepted_quantity: 4, rejected_quantity: 2, item_condition: 'DAMAGED', inspection_remarks: 'Cracked screen on 2 units' }],
      },
    });
    assert.equal(app1.status, 200);
    assert.equal(app1.body.data.status, 'PARTIALLY_ACCEPTED');
    assert.equal(app1.body.data.inventory_posting_status, 'POSTED');
    assert.equal(state.stockInwards.length, 1);
    assert.equal(state.warehouseStocks[0].total_quantity, 4);
    assert.equal(state.warehouseStocks[0].available_quantity, 4);

    const idem = await receiptDocumentService.executeInventoryPosting(r1Id, USERS[UUIDS.TL], null);
    assert.equal(idem.alreadyPosted, true);
    assert.equal(state.stockInwards.length, 1);
    assert.equal(state.warehouseStocks[0].total_quantity, 4);

    const r2 = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 6, accepted_quantity: 6, rejected_quantity: 0, unit_price: 800 }],
      },
    });
    assert.equal(r2.status, 201);
    const app2 = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${r2.body.data.id}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: {},
    });
    assert.equal(app2.status, 200);
    assert.equal(app2.body.data.status, 'ACCEPTED');
    assert.equal(state.warehouseStocks[0].total_quantity, 10);
  });

  it('14. Failed inventory posting leaves FAILED state, alerts Admin, and supports safe retry without duplicates', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const mgrToken = signToken(USERS[UUIDS.MGR]);

    const r = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_MEDIUM,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'MOD-NEW-99', item_name: 'Industrial Barcode Scanner', ordered_quantity: 5, received_quantity: 5, accepted_quantity: 5, rejected_quantity: 0, unit_price: 10000 }],
      },
    });
    const receiptId = r.body.data.id;

    const target = state.receipts.find((x) => x.id === receiptId);
    target.status = 'ACCEPTED';
    target.approved_by_id = UUIDS.MGR;
    const failRes = await receiptDocumentService.executeInventoryPosting(receiptId, USERS[UUIDS.MGR], null, {
      simulateFailure: true,
    });
    assert.equal(failRes.success, false);
    const failedRow = state.receipts.find((x) => x.id === receiptId);
    assert.equal(failedRow.inventory_posting_status, 'FAILED');
    assert.ok(state.auditLogs.some((a) => a.action === 'inventory_posting_failed'));
    assert.ok(state.notifications.some((n) => n.type === 'RECEIPT_INVENTORY_FAILED'));

    const retryRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receiptId}/retry-inventory`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: {},
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.data.inventory_posting_status, 'POSTED');
    assert.equal(state.stockInwards.length, 1);
    assert.ok(state.inventoryItems.some((i) => i.item_code === 'MOD-NEW-99'));
  });

  it('15-16. Reject and Return for Correction preserve zero stock updates and support resubmit', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const tlToken = signToken(USERS[UUIDS.TL]);

    const r1 = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 2, accepted_quantity: 2, unit_price: 800 }],
      },
    });
    const id1 = r1.body.data.id;

    const retRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${id1}/return`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { reason: 'Missing delivery challan reference.' },
    });
    assert.equal(retRes.status, 200);
    assert.equal(retRes.body.data.status, 'RETURNED_FOR_CORRECTION');
    assert.equal(state.stockInwards.length, 0);

    const editRes = await invokeApp({
      method: 'PUT',
      url: `/api/v1/receipt-documents/${id1}`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { deliveryChallanNo: 'DC-FIXED-01', submitImmediately: true },
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.data.status, 'PENDING_VERIFICATION');

    const rejRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${id1}/reject`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { reason: 'Wrong item specification delivered.' },
    });
    assert.equal(rejRes.status, 200);
    assert.equal(rejRes.body.data.status, 'REJECTED');
    assert.equal(state.stockInwards.length, 0);
  });

  it('17-22. Invoice comparison safeguards & Three-Way Matching warn on unverified/over-accepted qty + dashboard summary counts', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);

    const r = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 1, accepted_quantity: 1, unit_price: 800 }],
      },
    });
    const receiptId = r.body.data.id;

    const cmpRes = await invokeApp({
      url: `/api/v1/receipt-documents/${receiptId}/invoice-comparison`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(cmpRes.status, 200);
    assert.equal(cmpRes.body.data.autoApproveAllowed, false);
    assert.ok(cmpRes.body.data.warnings.some((w) => w.code === 'UNVERIFIED_RECEIPT'));
    assert.ok(cmpRes.body.data.warnings.some((w) => w.code === 'INVOICE_EXCEEDS_ACCEPTED'));

    const matchOut = compareThreeWayDocuments({
      invoice: {
        id: UUIDS.INVOICE_1,
        invoice_number: 'INV-TEST-001',
        amount: 8000,
        invoice_total: 8000,
        vendor: VENDOR,
        line_items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', quantity: 2, unit_price: 4000 }],
      },
      purchaseOrder: {
        id: UUIDS.PO_SMALL,
        po_number: 'PO-2026-0001',
        amount: 8000,
        vendor: VENDOR,
        line_items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', quantity: 2, unit_price: 4000 }],
      },
      grn: {
        id: receiptId,
        grn_number: 'GRN-2026-00001',
        status: 'PARTIALLY_ACCEPTED',
        total_amount: 4000,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', received_quantity: 2, accepted_quantity: 1, rejected_quantity: 1 }],
      },
      deliveryChallan: {
        id: 'dc-1',
        delivery_challan_number: 'DC-1',
        total_amount: 8000,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', delivered_quantity: 2 }],
      },
    });
    assert.ok(matchOut.warnings.some((w) => /exceeds Receipt accepted quantity/i.test(w)));
    assert.notEqual(matchOut.approval_recommendation, 'APPROVE');

    const listRes = await invokeApp({
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.summary.totalReceipts, 1);
    assert.equal(listRes.body.data.summary.draftCount, 1);
  });

  it('23. Receipt Document active warehouses API returns only active warehouses for Case Manager while Warehouse API is blocked (403), rejects missing/inactive warehouse, and prevents duplicate stock on repeated approval', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const tlToken = signToken(USERS[UUIDS.TL]);

    const blockedWhApi = await invokeApp({
      url: '/api/v1/warehouse/warehouses?status=ACTIVE&limit=200',
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(blockedWhApi.status, 403);

    const whListRes = await invokeApp({
      url: '/api/v1/receipt-documents/warehouses',
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(whListRes.status, 200);
    assert.equal(whListRes.body.success, true);
    assert.equal(whListRes.body.data.length, 1);
    assert.equal(whListRes.body.data[0].id, UUIDS.WH_MAIN);
    assert.equal(whListRes.body.data[0].name, 'Central Warehouse');
    assert.equal(whListRes.body.data[0].location, 'Mumbai, MH');
    assert.equal(whListRes.body.data[0].status, 'ACTIVE');

    const missingWhRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 2, accepted_quantity: 2, unit_price: 800 }],
      },
    });
    assert.equal(missingWhRes.status, 400);

    const inactiveWhRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_INACTIVE,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 2, accepted_quantity: 2, unit_price: 800 }],
      },
    });
    assert.equal(inactiveWhRes.status, 400);

    const createRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 3, accepted_quantity: 3, unit_price: 800 }],
      },
    });
    assert.equal(createRes.status, 201);
    const receiptId = createRes.body.data.id;

    const appFirst = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receiptId}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: {},
    });
    assert.equal(appFirst.status, 200);
    assert.equal(state.warehouseStocks.length, 1);
    assert.equal(state.warehouseStocks[0].warehouse_id, UUIDS.WH_MAIN);
    assert.equal(state.warehouseStocks[0].total_quantity, 3);

    const appRepeat = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${receiptId}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: {},
    });
    assert.equal(appRepeat.status, 400);
    assert.equal(state.warehouseStocks[0].total_quantity, 3);
    assert.equal(state.stockInwards.length, 1);
  });

  it('24. Verification workflow supports Hold (ON_HOLD) without inventory update, routes by ₹10k / ₹100k thresholds, and notifies role pools', async () => {
    const cmToken = signToken(USERS[UUIDS.CM]);
    const tlToken = signToken(USERS[UUIDS.TL]);
    const mgrToken = signToken(USERS[UUIDS.MGR]);
    const fhToken = signToken(USERS[UUIDS.FH]);

    // <= 10,000 routes to TEAM_LEAD
    const rLow = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_SMALL,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'LAP-PRO-14', item_name: 'Enterprise Laptop', ordered_quantity: 10, received_quantity: 2, accepted_quantity: 2, unit_price: 800 }],
      },
    });
    assert.equal(rLow.status, 201);
    assert.equal(rLow.body.data.required_approval_role, 'TEAM_LEAD');

    // Manager cannot hold Team Lead receipt
    const forbiddenHold = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${rLow.body.data.id}/hold`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: { reason: 'Wrong tier check' },
    });
    assert.equal(forbiddenHold.status, 403);

    // Team Lead places receipt On Hold -> zero stock updates, audit & approval logs recorded
    const holdRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${rLow.body.data.id}/hold`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { reason: 'Awaiting serial number inspection check' },
    });
    assert.equal(holdRes.status, 200);
    assert.equal(holdRes.body.data.status, 'ON_HOLD');
    assert.equal(state.warehouseStocks.length, 0);
    assert.equal(state.stockInwards.length, 0);
    assert.ok(state.auditLogs.some((a) => a.action === 'receipt_on_hold'));
    assert.ok(state.approvalLogs.some((a) => a.action === 'ON_HOLD'));
    assert.ok(state.notifications.some((n) => n.type === 'RECEIPT_ON_HOLD'));

    // Held receipt can subsequently be approved by Team Lead -> inventory updates now
    const appAfterHold = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${rLow.body.data.id}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { remarks: 'Serial numbers verified' },
    });
    assert.equal(appAfterHold.status, 200);
    assert.equal(appAfterHold.body.data.inventory_posting_status, 'POSTED');
    assert.equal(state.warehouseStocks[0].total_quantity, 2);

    // 10,001..99,999 -> MANAGER; >= 100,000 -> FINANCE_HEAD
    const rMid = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_MEDIUM,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'MOD-NEW-99', item_name: 'Industrial Barcode Scanner', ordered_quantity: 5, received_quantity: 5, accepted_quantity: 5, unit_price: 10000 }],
      },
    });
    assert.equal(rMid.status, 201);
    assert.equal(rMid.body.data.required_approval_role, 'MANAGER');

    const rHigh = await invokeApp({
      method: 'POST',
      url: '/api/v1/receipt-documents',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        purchaseOrderId: UUIDS.PO_HIGH,
        warehouseId: UUIDS.WH_MAIN,
        submitImmediately: true,
        items: [{ item_code: 'SRV-RACK-01', item_name: 'Rack Server Node', ordered_quantity: 3, received_quantity: 3, accepted_quantity: 3, unit_price: 50000 }],
      },
    });
    assert.equal(rHigh.status, 201);
    assert.equal(rHigh.body.data.required_approval_role, 'FINANCE_HEAD');

    // Manager cannot approve Finance Head receipt; Finance Head can
    const mgrOnHigh = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${rHigh.body.data.id}/approve`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: {},
    });
    assert.equal(mgrOnHigh.status, 403);

    const fhApprove = await invokeApp({
      method: 'POST',
      url: `/api/v1/receipt-documents/${rHigh.body.data.id}/approve`,
      headers: { Authorization: `Bearer ${fhToken}` },
      body: {},
    });
    assert.equal(fhApprove.status, 200);
    assert.equal(fhApprove.body.data.status, 'ACCEPTED');
  });
});
