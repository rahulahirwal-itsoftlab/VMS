import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const { default: app } = await import('../src/app.js');
const { default: prisma } = await import('../src/config/prisma.js');
const { generateAuthTokens } = await import('../src/utils/jwt.js');
const { ROLES } = await import('../src/zodSchema/index.js');
const { compareThreeWayDocuments, toPaise, fromPaise } = await import(
  '../src/modules/three-way-matching/matching.utils.js'
);
const { default: poService } = await import('../src/modules/purchase-orders/po.service.js');

const root = path.resolve(process.cwd(), '..');

const UUIDS = {
  ADMIN: '10000000-0000-4000-8000-000000000001',
  CM: '10000000-0000-4000-8000-000000000002',
  CM_OTHER: '10000000-0000-4000-8000-000000000099',
  TL: '10000000-0000-4000-8000-000000000003',
  MGR: '10000000-0000-4000-8000-000000000004',
  FH: '10000000-0000-4000-8000-000000000005',
  VENDOR_A: '20000000-0000-4000-8000-000000000001',
  VENDOR_B: '20000000-0000-4000-8000-000000000002',
  PO_1: '30000000-0000-4000-8000-000000000001',
  PO_2: '30000000-0000-4000-8000-000000000002',
  PO_CANCELLED: '30000000-0000-4000-8000-000000000003',
  GRN_1: '40000000-0000-4000-8000-000000000001',
  GRN_2: '40000000-0000-4000-8000-000000000002',
  GRN_REJECTED: '40000000-0000-4000-8000-000000000003',
  DC_1: '50000000-0000-4000-8000-000000000001',
  DC_CANCELLED: '50000000-0000-4000-8000-000000000002',
  INV_1: '60000000-0000-4000-8000-000000000001',
  INV_2: '60000000-0000-4000-8000-000000000002',
};

const USERS = {
  [UUIDS.ADMIN]: { id: UUIDS.ADMIN, email: 'admin@vms.test', role: ROLES.SUPER_ADMIN, first_name: 'Super', last_name: 'Admin', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.CM]: { id: UUIDS.CM, email: 'cm@vms.test', role: ROLES.CASE_MANAGER, first_name: 'Case', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.CM_OTHER]: { id: UUIDS.CM_OTHER, email: 'cm2@vms.test', role: ROLES.CASE_MANAGER, first_name: 'Other', last_name: 'CM', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.TL]: { id: UUIDS.TL, email: 'tl@vms.test', role: ROLES.TEAM_LEAD, first_name: 'Team', last_name: 'Lead', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.MGR]: { id: UUIDS.MGR, email: 'mgr@vms.test', role: ROLES.MANAGER, first_name: 'Ops', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  [UUIDS.FH]: { id: UUIDS.FH, email: 'fh@vms.test', role: ROLES.FINANCE_HEAD, first_name: 'Finance', last_name: 'Head', status: 'ACTIVE', deleted_at: null, must_change_password: false },
};

const tokenFor = (u) => generateAuthTokens(u.id, u.role).accessToken;

const VENDOR_A = { id: UUIDS.VENDOR_A, name: 'ACRE Supplies', vendor_code: 'VEN-001', gst_number: '27AAAAA0000A1Z5', email: 'a@vend.test' };
const VENDOR_B = { id: UUIDS.VENDOR_B, name: 'Wrong Vendor Ltd', vendor_code: 'VEN-999', gst_number: '29BBBBB1111B2Z6', email: 'b@vend.test' };

let seq = 800;
const nextId = () => `99990000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

const db = {
  pos: [],
  grns: [],
  dcs: [],
  invoices: [],
  matches: [],
  paymentApprovals: [],
  paymentApprovalHistory: [],
  auditLogs: [],
  notifications: [],
  payments: [],
};

const resetDb = () => {
  const po1 = {
    id: UUIDS.PO_1,
    po_number: 'PO-2026-0001',
    vendor_id: UUIDS.VENDOR_A,
    vendor: VENDOR_A,
    created_by_id: UUIDS.CM,
    status: 'created',
    amount: 1180,
    gst_amount: 180,
    tax_summary: { subtotal: 1000, gstAmount: 180, cgst: 90, sgst: 90, igst: 0 },
    currency: 'INR',
    order_date: new Date('2026-11-01'),
    deleted_at: null,
    line_items: [
      { itemCode: 'STAND-001', itemName: 'Laptop Stand', hsnCode: '8473', quantity: 10, unitPrice: 100, taxableAmount: 1000, cgst: 90, sgst: 90, igst: 0, gstAmount: 180, lineTotal: 1180 },
    ],
  };
  const poCancelled = { ...po1, id: UUIDS.PO_CANCELLED, po_number: 'PO-2026-CANC', status: 'cancelled' };
  db.pos = [po1, poCancelled];
  db.grns = [
    {
      id: UUIDS.GRN_1,
      grn_number: 'GRN-2026-0001',
      vendor_id: UUIDS.VENDOR_A,
      vendor: VENDOR_A,
      vendor_name: VENDOR_A.name,
      vendor_code: VENDOR_A.vendor_code,
      gst_number: VENDOR_A.gst_number,
      purchase_order_id: UUIDS.PO_1,
      purchase_order: po1,
      created_by_id: UUIDS.CM,
      status: 'ACCEPTED',
      delivery_date: new Date('2026-11-10'),
      total_amount: 1180,
      subtotal: 1000,
      gst_amount: 180,
      deleted_at: null,
      line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', quantity: 10, receivedQuantity: 10, acceptedQuantity: 10, rejectedQuantity: 0, unitPrice: 100, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 }],
      items: [{ id: 'gi-1', item_code: 'STAND-001', item_name: 'Laptop Stand', ordered_quantity: 10, received_quantity: 10, accepted_quantity: 10, rejected_quantity: 0, unit_price: 100, gst_amount: 180, line_total: 1180 }],
    },
    {
      id: UUIDS.GRN_REJECTED,
      grn_number: 'GRN-2026-REJ',
      vendor_id: UUIDS.VENDOR_A,
      vendor: VENDOR_A,
      purchase_order_id: UUIDS.PO_1,
      purchase_order: po1,
      status: 'REJECTED',
      total_amount: 1180,
      deleted_at: null,
      items: [],
    },
  ];
  db.dcs = [
    {
      id: UUIDS.DC_1,
      delivery_challan_number: 'DC-2026-0001',
      vendor_id: UUIDS.VENDOR_A,
      vendor: VENDOR_A,
      vendor_name: VENDOR_A.name,
      vendor_code: VENDOR_A.vendor_code,
      purchase_order_id: UUIDS.PO_1,
      purchase_order: po1,
      created_by_id: UUIDS.CM,
      status: 'created',
      delivery_date: new Date('2026-11-09'),
      total_amount: 1180,
      subtotal: 1000,
      gst_amount: 180,
      deleted_at: null,
      line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', deliveredQuantity: 10, unitPrice: 100, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 }],
      items: [{ id: 'dci-1', item_code: 'STAND-001', item_name: 'Laptop Stand', ordered_quantity: 10, delivered_quantity: 10, unit_price: 100, gst_amount: 180, line_total: 1180 }],
    },
    {
      id: UUIDS.DC_CANCELLED,
      delivery_challan_number: 'DC-2026-CANC',
      vendor_id: UUIDS.VENDOR_A,
      purchase_order_id: UUIDS.PO_1,
      status: 'cancelled',
      deleted_at: null,
      items: [],
    },
  ];
  db.invoices = [
    {
      id: UUIDS.INV_1,
      invoice_number: 'INV-2026-0001',
      vendor_id: UUIDS.VENDOR_A,
      vendor: VENDOR_A,
      purchase_order_id: UUIDS.PO_1,
      purchase_order: po1,
      created_by_id: UUIDS.CM,
      status: 'PENDING_THREE_WAY_MATCH',
      amount: 1180,
      invoice_total: 1180,
      currency: 'INR',
      invoice_date: new Date('2026-11-11'),
      tax_summary: { subtotal: 1000, gstAmount: 180, cgst: 90, sgst: 90, igst: 0 },
      deleted_at: null,
      line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', quantity: 10, unitPrice: 100, taxableAmount: 1000, cgst: 90, sgst: 90, igst: 0, gstAmount: 180, lineTotal: 1180 }],
    },
  ];
  db.matches = [];
  db.paymentApprovals = [];
  db.paymentApprovalHistory = [];
  db.auditLogs = [];
  db.notifications = [];
  db.payments = [];
};

const matchWhere = (row, where = {}) => {
  for (const [k, v] of Object.entries(where)) {
    if (k === 'OR' && Array.isArray(v)) {
      if (!v.some((c) => matchWhere(row, c))) return false;
      continue;
    }
    if (k === 'AND' && Array.isArray(v)) {
      if (!v.every((c) => matchWhere(row, c))) return false;
      continue;
    }
    if (k === 'invoice' && typeof v === 'object') {
      const inv = db.invoices.find((i) => i.id === row.invoice_id);
      if (!inv || !matchWhere(inv, v)) return false;
      continue;
    }
    if (k === 'purchase_order' && typeof v === 'object') {
      const po = db.pos.find((p) => p.id === row.purchase_order_id);
      if (!po || !matchWhere(po, v)) return false;
      continue;
    }
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
      continue;
    }
    if (typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      if ('notIn' in v && v.notIn.includes(row[k])) return false;
      if ('in' in v && !v.in.includes(row[k])) return false;
      if ('not' in v && row[k] === v.not) return false;
      if ('contains' in v && !String(row[k] || '').toLowerCase().includes(String(v.contains || '').toLowerCase())) return false;
      continue;
    }
    if (row[k] !== v) return false;
  }
  return true;
};

const originals = [];
const stub = (obj, method, fn) => {
  originals.push({ obj, method, orig: obj[method] });
  obj[method] = fn;
};

const invoke = ({ method = 'GET', url, user, body }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    const raw = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    req.headers = {
      host: 'localhost:5000',
      ...(user ? { authorization: `Bearer ${tokenFor(user)}` } : {}),
      ...(raw ? { 'content-type': 'application/json', 'content-length': String(raw.byteLength) } : {}),
    };
    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = (c, e, cb) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, e));
      return origWrite(c, e, cb);
    };
    res.end = (c, e, cb) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, e));
      const str = Buffer.concat(chunks).toString('utf8');
      let json = str;
      try { json = str ? JSON.parse(str) : null; } catch {}
      resolve({ status: res.statusCode, body: json });
      return origEnd(c, e, cb);
    };
    res.assignSocket(socket);
    if (raw) req.push(raw);
    req.complete = true;
    req.push(null);
    app.handle(req, res, (err) => { if (err) reject(err); });
  });

describe('Three-Way Matching Audit Fixes — P0, P1 & P2 Verification', () => {
  before(() => {
    stub(prisma, '$transaction', async (fn) => fn(prisma));
    stub(prisma, '$queryRawUnsafe', async () => [{ value: ++seq }]);
    stub(prisma.user, 'findUnique', async ({ where }) => USERS[where.id] || null);
    stub(prisma.user, 'findFirst', async ({ where }) => Object.values(USERS).find((u) => matchWhere(u, where)) || null);
    stub(prisma.user, 'findMany', async ({ where = {} }) => Object.values(USERS).filter((u) => matchWhere(u, where)));

    stub(prisma.invoice, 'findUnique', async ({ where }) => db.invoices.find((i) => i.id === where.id) || null);
    stub(prisma.invoice, 'findFirst', async ({ where = {} }) => db.invoices.find((i) => matchWhere(i, where)) || null);
    stub(prisma.invoice, 'findMany', async ({ where = {} }) => db.invoices.filter((i) => matchWhere(i, where)));
    stub(prisma.invoice, 'update', async ({ where, data }) => {
      const idx = db.invoices.findIndex((i) => i.id === where.id);
      db.invoices[idx] = { ...db.invoices[idx], ...data };
      return {
        ...db.invoices[idx],
        vendor: db.invoices[idx].vendor,
        purchase_order: db.invoices[idx].purchase_order,
        created_by: USERS[db.invoices[idx].created_by_id],
      };
    });

    stub(prisma.purchaseOrder, 'findUnique', async ({ where }) => db.pos.find((p) => p.id === where.id) || null);
    stub(prisma.purchaseOrder, 'findFirst', async ({ where = {} }) => db.pos.find((p) => matchWhere(p, where)) || null);

    stub(prisma.goodsReceiptNote, 'findUnique', async ({ where }) => db.grns.find((g) => g.id === where.id) || null);
    stub(prisma.goodsReceiptNote, 'findFirst', async ({ where = {} }) => db.grns.find((g) => matchWhere(g, where)) || null);
    stub(prisma.goodsReceiptNote, 'findMany', async ({ where = {} }) => db.grns.filter((g) => matchWhere(g, where)));

    stub(prisma.deliveryChallan, 'findUnique', async ({ where }) => db.dcs.find((d) => d.id === where.id) || null);
    stub(prisma.deliveryChallan, 'findFirst', async ({ where = {} }) => db.dcs.find((d) => matchWhere(d, where)) || null);

    stub(prisma.payment, 'findFirst', async ({ where = {} }) => db.payments.find((p) => matchWhere(p, where)) || null);

    stub(prisma.threeWayMatch, 'findUnique', async ({ where }) => {
      const m = db.matches.find((x) => x.id === where.id);
      if (!m) return null;
      return {
        ...m,
        invoice: db.invoices.find((i) => i.id === m.invoice_id),
        purchase_order: db.pos.find((p) => p.id === m.purchase_order_id),
        grn: db.grns.find((g) => g.id === m.grn_id) || null,
        delivery_challan: db.dcs.find((d) => d.id === m.delivery_challan_id) || null,
        completed_by: USERS[m.completed_by_id] || null,
        admin_reviewed_by: USERS[m.admin_reviewed_by_id] || null,
      };
    });
    stub(prisma.threeWayMatch, 'findFirst', async ({ where = {} }) => {
      const list = db.matches.filter((m) => matchWhere(m, where));
      return list[list.length - 1] || null;
    });
    stub(prisma.threeWayMatch, 'findMany', async ({ where = {} }) =>
      db.matches
        .filter((m) => matchWhere(m, where))
        .map((m) => ({
          ...m,
          invoice: db.invoices.find((i) => i.id === m.invoice_id),
          purchase_order: db.pos.find((p) => p.id === m.purchase_order_id),
          grn: db.grns.find((g) => g.id === m.grn_id) || null,
          delivery_challan: db.dcs.find((d) => d.id === m.delivery_challan_id) || null,
          completed_by: USERS[m.completed_by_id] || null,
        })),
    );
    stub(prisma.threeWayMatch, 'count', async ({ where = {} }) => db.matches.filter((m) => matchWhere(m, where)).length);
    stub(prisma.threeWayMatch, 'create', async ({ data }) => {
      const m = { id: nextId(), created_at: new Date(), updated_at: new Date(), ...data };
      db.matches.push(m);
      return {
        ...m,
        invoice: db.invoices.find((i) => i.id === m.invoice_id),
        purchase_order: db.pos.find((p) => p.id === m.purchase_order_id),
        grn: db.grns.find((g) => g.id === m.grn_id) || null,
        delivery_challan: db.dcs.find((d) => d.id === m.delivery_challan_id) || null,
      };
    });
    stub(prisma.threeWayMatch, 'update', async ({ where, data }) => {
      const idx = db.matches.findIndex((m) => m.id === where.id);
      db.matches[idx] = { ...db.matches[idx], ...data, updated_at: new Date() };
      return db.matches[idx];
    });

    const hydratePA = (a) => {
      if (!a) return null;
      return {
        ...a,
        invoice: db.invoices.find((i) => i.id === a.invoice_id) || null,
        purchase_order: db.pos.find((p) => p.id === a.purchase_order_id) || null,
        vendor: [VENDOR_A, VENDOR_B].find((v) => v.id === a.vendor_id) || VENDOR_A,
        three_way_match: db.matches.find((m) => m.id === a.three_way_match_id) || null,
        approver: USERS[a.approver_id] || null,
        approved_by: USERS[a.approved_by_id] || null,
        rejected_by: USERS[a.rejected_by_id] || null,
        requested_by: USERS[a.requested_by_id] || null,
        payment: null,
        history: db.paymentApprovalHistory.filter((h) => h.payment_approval_id === a.id),
      };
    };
    stub(prisma.paymentApproval, 'findFirst', async ({ where = {} }) => db.paymentApprovals.find((a) => matchWhere(a, where)) || null);
    stub(prisma.paymentApproval, 'findUnique', async ({ where }) => hydratePA(db.paymentApprovals.find((a) => a.id === where.id)));
    stub(prisma.paymentApproval, 'create', async ({ data }) => {
      const a = { id: nextId(), created_at: new Date(), ...data };
      db.paymentApprovals.push(a);
      return a;
    });
    stub(prisma.paymentApproval, 'update', async ({ where, data }) => {
      const idx = db.paymentApprovals.findIndex((a) => a.id === where.id);
      db.paymentApprovals[idx] = { ...db.paymentApprovals[idx], ...data, updated_at: new Date() };
      return hydratePA(db.paymentApprovals[idx]);
    });
    stub(prisma.paymentApproval, 'updateMany', async ({ where = {}, data }) => {
      let count = 0;
      db.paymentApprovals = db.paymentApprovals.map((a) => {
        if (matchWhere(a, where)) {
          count++;
          return { ...a, ...data };
        }
        return a;
      });
      return { count };
    });
    stub(prisma.paymentApprovalHistory, 'create', async ({ data }) => {
      const h = { id: nextId(), created_at: new Date(), ...data };
      db.paymentApprovalHistory.push(h);
      return h;
    });
    stub(prisma.paymentApprovalHistory, 'createMany', async ({ data = [] }) => {
      for (const row of data) {
        db.paymentApprovalHistory.push({ id: nextId(), created_at: new Date(), ...row });
      }
      return { count: data.length };
    });
    stub(prisma.auditLog, 'create', async ({ data }) => {
      const l = { id: nextId(), created_at: new Date(), ...data };
      db.auditLogs.push(l);
      return l;
    });
    stub(prisma.notification, 'create', async ({ data }) => {
      const n = { id: nextId(), created_at: new Date(), ...data };
      db.notifications.push(n);
      return n;
    });
    stub(prisma.notification, 'createMany', async ({ data }) => {
      for (const r of data || []) db.notifications.push({ id: nextId(), ...r });
      return { count: (data || []).length };
    });
  });

  beforeEach(() => {
    resetDb();
  });

  after(() => {
    for (const r of originals) r.obj[r.method] = r.orig;
  });

  it('P0 Arithmetic & Tax Split: Paise-safe arithmetic, CGST/SGST vs IGST mismatch, header GST & subtotal mismatch, and zero-value GRN/DC caught', () => {
    assert.equal(toPaise('0.1') + toPaise('0.2'), 30);
    assert.equal(fromPaise(toPaise('10.005')), 10.01);

    const po = db.pos[0];
    const grn = db.grns[0];
    const dc = db.dcs[0];
    const inv = db.invoices[0];

    // CGST/SGST (90+90) vs IGST (180) mismatch must be caught!
    const taxSplitRes = compareThreeWayDocuments({
      invoice: {
        ...inv,
        tax_summary: { subtotal: 1000, gstAmount: 180, cgst: 0, sgst: 0, igst: 180 },
        line_items: [{ ...inv.line_items[0], cgst: 0, sgst: 0, igst: 180, gstAmount: 180 }],
      },
      purchaseOrder: po,
      grn,
      deliveryChallan: dc,
    });
    assert.notEqual(taxSplitRes.status, 'MATCHED');
    assert.equal(taxSplitRes.matching.taxMatch.status, 'MISMATCH');

    // Header tax_summary.gstAmount variance when line gstAmount omitted
    const headerGstRes = compareThreeWayDocuments({
      invoice: {
        ...inv,
        tax_summary: { subtotal: 1000, gstAmount: 999 },
        line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', quantity: 10, unitPrice: 100, lineTotal: 1180 }],
      },
      purchaseOrder: {
        ...po,
        tax_summary: { subtotal: 1000, gstAmount: 180 },
        line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', quantity: 10, unitPrice: 100, lineTotal: 1180 }],
      },
      grn,
      deliveryChallan: dc,
    });
    assert.equal(headerGstRes.matching.taxMatch.status, 'MISMATCH');

    // Zero-value GRN / DC totals must NOT be skipped
    const zeroGrnRes = compareThreeWayDocuments({
      invoice: inv,
      purchaseOrder: po,
      grn: { ...grn, total_amount: 0 },
      deliveryChallan: { ...dc, total_amount: 0 },
    });
    assert.notEqual(zeroGrnRes.status, 'MATCHED');
    assert.ok(zeroGrnRes.unmatched_fields.some((f) => f.field === 'grn_amount'));
    assert.ok(zeroGrnRes.unmatched_fields.some((f) => f.field === 'delivery_challan_amount'));
  });

  it('P1 Partial Invoicing & Multi-GRN Aggregation: legitimate partial invoice passes, while inconsistent quantity fails; multiple GRNs aggregate cleanly', async () => {
    const po = db.pos[0];
    const dc = db.dcs[0];
    const inv = db.invoices[0];

    // Legitimate partial invoice (6 of 10 ordered & accepted, consistent amounts 600 + 108 = 708)
    const partialOk = compareThreeWayDocuments({
      invoice: {
        ...inv,
        amount: 708,
        invoice_total: 708,
        tax_summary: { subtotal: 600, gstAmount: 108, cgst: 54, sgst: 54, igst: 0 },
        line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', quantity: 6, unitPrice: 100, taxableAmount: 600, cgst: 54, sgst: 54, igst: 0, gstAmount: 108, lineTotal: 708 }],
      },
      purchaseOrder: po,
      grn: { ...db.grns[0], status: 'PARTIALLY_ACCEPTED', total_amount: 708, line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', receivedQuantity: 6, acceptedQuantity: 6, rejectedQuantity: 0, unitPrice: 100, taxableAmount: 600, gstAmount: 108, lineTotal: 708 }] },
      deliveryChallan: { ...dc, total_amount: 708, line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', deliveredQuantity: 6, unitPrice: 100, taxableAmount: 600, gstAmount: 108, lineTotal: 708 }] },
    });
    assert.equal(partialOk.status, 'MATCHED');
    assert.equal(partialOk.is_partial_invoice, true);

    // Multi-GRN aggregation via HTTP /start with grnIds: [GRN_A, GRN_B] (5 + 5 = 10 accepted!)
    const grnA = {
      ...db.grns[0],
      id: '40000000-0000-4000-8000-000000000011',
      grn_number: 'GRN-PART-A',
      total_amount: 590,
      gst_amount: 90,
      line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', receivedQuantity: 5, acceptedQuantity: 5, rejectedQuantity: 0, unitPrice: 100, taxableAmount: 500, gstAmount: 90, lineTotal: 590 }],
      items: [{ id: 'ga1', item_code: 'STAND-001', item_name: 'Laptop Stand', received_quantity: 5, accepted_quantity: 5, rejected_quantity: 0, unit_price: 100, gst_amount: 90, line_total: 590 }],
    };
    const grnB = {
      ...db.grns[0],
      id: '40000000-0000-4000-8000-000000000012',
      grn_number: 'GRN-PART-B',
      total_amount: 590,
      gst_amount: 90,
      line_items: [{ itemCode: 'STAND-001', itemName: 'Laptop Stand', receivedQuantity: 5, acceptedQuantity: 5, rejectedQuantity: 0, unitPrice: 100, taxableAmount: 500, gstAmount: 90, lineTotal: 590 }],
      items: [{ id: 'gb1', item_code: 'STAND-001', item_name: 'Laptop Stand', received_quantity: 5, accepted_quantity: 5, rejected_quantity: 0, unit_price: 100, gst_amount: 90, line_total: 590 }],
    };
    db.grns.push(grnA, grnB);

    const multiRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnIds: [grnA.id, grnB.id], deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(multiRes.status, 201);
    assert.equal(multiRes.body.data.match.status, 'MATCHED');
    assert.equal(multiRes.body.data.match.grn_snapshot.grandTotal, 1180);
  });

  it('P0 Workflow & Orphan Guard: startMatching creates NO PaymentApproval; MATCHED approval creates amount-based PaymentApproval and routes to PENDING_PAYMENT; Reject/Return revokes any pending PaymentApproval even on MISMATCH', async () => {
    // 1. MATCHED workflow -> startMatching -> Finance Head verifies -> creates PaymentApproval (TEAM_LEAD for 1180)
    const startRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(startRes.status, 201);
    const matchId = startRes.body.data.match.id;
    assert.equal(db.paymentApprovals.length, 0);
    assert.equal(db.invoices[0].status, 'PENDING_ADMIN_REVIEW');

    const approveRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/three-way-matching/${matchId}/approve`,
      user: USERS[UUIDS.FH],
      body: { remarks: 'Verified and matched' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(db.invoices[0].status, 'PENDING_PAYMENT');
    assert.equal(db.paymentApprovals.length, 1);
    assert.equal(db.paymentApprovals[0].required_role, ROLES.TEAM_LEAD);
    assert.equal(db.paymentApprovals[0].status, 'PENDING');
    assert.ok(db.auditLogs.some((a) => a.action === 'finance_head_match_approved' && a.from_status === 'PENDING_ADMIN_REVIEW' && a.to_status === 'PENDING_PAYMENT'));
    assert.ok(db.auditLogs.some((a) => a.action === 'payment_approval_assigned' && a.to_status === 'PENDING'));

    // 2. MISMATCH report can be rejected & safely cancels any pre-existing pending PaymentApproval
    resetDb();
    db.invoices[0].amount = 1500;
    db.invoices[0].invoice_total = 1500;
    db.invoices[0].line_items[0].quantity = 12;
    db.paymentApprovals.push({ id: 'pa-orphan', invoice_id: UUIDS.INV_1, status: 'PENDING' });

    const misStart = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(misStart.body.data.match.admin_review_status, 'PENDING');
    const misId = misStart.body.data.match.id;

    // Cannot approve MISMATCH report
    const badApprove = await invoke({
      method: 'PATCH',
      url: `/api/v1/three-way-matching/${misId}/approve`,
      user: USERS[UUIDS.FH],
      body: {},
    });
    assert.equal(badApprove.status, 400);

    // Return for correction succeeds (`200`) & revokes pending approval -> Edit -> Recalculate -> MATCHED!
    const retRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/three-way-matching/${misId}/return`,
      user: USERS[UUIDS.FH],
      body: { remarks: 'Fix invoice quantity from 12 to 10' },
    });
    assert.equal(retRes.status, 200);
    assert.equal(db.paymentApprovals[0].status, 'REJECTED');
    assert.equal(db.invoices[0].status, 'PENDING_THREE_WAY_MATCH');

    // Correct invoice and recalculate
    db.invoices[0].amount = 1180;
    db.invoices[0].invoice_total = 1180;
    db.invoices[0].line_items[0].quantity = 10;
    const recalcRes = await invoke({
      method: 'POST',
      url: `/api/v1/three-way-matching/${misId}/recalculate`,
      user: USERS[UUIDS.CM],
      body: {},
    });
    assert.equal(recalcRes.status, 200);
    assert.equal(recalcRes.body.data.match.status, 'MATCHED');
    assert.ok(db.auditLogs.some((a) => a.action === 'matching_recalculated'));
  });

  it('P0/P1 Guards: blocks cancelled PO, rejected GRN, cancelled DC, duplicate GRN consumption, and post-match PO edits', async () => {
    // Rejected GRN
    const rejGrnRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_REJECTED, deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(rejGrnRes.status, 400);

    // Cancelled DC
    const cancDcRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_CANCELLED },
    });
    assert.equal(cancDcRes.status, 400);

    // Cancelled PO
    db.invoices[0].purchase_order_id = UUIDS.PO_CANCELLED;
    db.invoices[0].purchase_order = db.pos[1];
    const cancPoRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1 },
    });
    assert.equal(cancPoRes.status, 400);

    // Duplicate GRN consumption across two active invoices blocked
    resetDb();
    const inv2 = { ...db.invoices[0], id: UUIDS.INV_2, invoice_number: 'INV-2026-0002' };
    db.invoices.push(inv2);
    const m1 = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(m1.status, 201);

    const m2 = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_2, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_1 },
    });
    assert.equal(m2.status, 400);
    assert.match(m2.body.message, /already been consumed/i);

    // PO modification after matching blocked (`409`)
    await assert.rejects(
      () => poService.updatePurchaseOrder(UUIDS.PO_1, { vendorId: UUIDS.VENDOR_A, items: [] }, USERS[UUIDS.CM]),
      (err) => err.statusCode === 409 && /Three-Way Matching/i.test(err.message),
    );
  });

  it('P1/P2 RBAC, Ownership & Frontend Source Audit: Case Manager ownership enforced, unauthorized rejected, sidebar & modal fixes intact', async () => {
    const startRes = await invoke({
      method: 'POST',
      url: '/api/v1/three-way-matching/start',
      user: USERS[UUIDS.CM],
      body: { invoiceId: UUIDS.INV_1, grnId: UUIDS.GRN_1, deliveryChallanId: UUIDS.DC_1 },
    });
    const matchId = startRes.body.data.match.id;

    const unauth = await invoke({ url: '/api/v1/three-way-matching' });
    assert.equal(unauth.status, 401);

    const tlDenied = await invoke({ url: '/api/v1/three-way-matching', user: USERS[UUIDS.TL] });
    assert.equal(tlDenied.status, 403);

    const mgrDenied = await invoke({ url: '/api/v1/three-way-matching', user: USERS[UUIDS.MGR] });
    assert.equal(mgrDenied.status, 403);

    const otherCmDetail = await invoke({ url: `/api/v1/three-way-matching/${matchId}`, user: USERS[UUIDS.CM_OTHER] });
    assert.equal(otherCmDetail.status, 403);

    const otherCmByInv = await invoke({ url: `/api/v1/three-way-matching/invoice/${UUIDS.INV_1}`, user: USERS[UUIDS.CM_OTHER] });
    assert.equal(otherCmByInv.status, 403);

    const ownerDetail = await invoke({ url: `/api/v1/three-way-matching/${matchId}`, user: USERS[UUIDS.CM] });
    assert.equal(ownerDetail.status, 200);

    const pendingEndpoint = await invoke({ url: '/api/v1/three-way-matching/pending-invoices', user: USERS[UUIDS.CM] });
    assert.equal(pendingEndpoint.status, 200);

    // Frontend checks
    const navSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/navigation.js'), 'utf8');
    const sidebarSrc = fs.readFileSync(path.join(root, 'frontend/src/components/layout/Sidebar.jsx'), 'utf8');
    const listSrc = fs.readFileSync(path.join(root, 'frontend/src/pages/ThreeWayMatching/MatchingList.jsx'), 'utf8');
    const detailSrc = fs.readFileSync(path.join(root, 'frontend/src/pages/ThreeWayMatching/MatchingDetail.jsx'), 'utf8');

    assert.doesNotMatch(navSrc, /title:\s*"Three-Way Matching"[\s\S]*excludedRoles:\s*\[ROLES\.FINANCE_HEAD\]/);
    assert.doesNotMatch(sidebarSrc, /user\?\.role === "SUPER_ADMIN"\)\s*\{\s*return false/);
    assert.match(listSrc, /getPendingMatchingInvoices/);
    assert.match(listSrc, /PARTIAL_MATCH/);
    assert.match(detailSrc, /recalculateMatch/);
  });
});
