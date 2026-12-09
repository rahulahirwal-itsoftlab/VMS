import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { ROLES } from '../src/zodSchema/index.js';
import notificationService from '../src/modules/notifications/notification.service.js';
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

const IDS = {
  CM: 'c1000000-0000-4000-8000-000000000001',
  TL: 'c1000000-0000-4000-8000-000000000002',
  FH: 'c1000000-0000-4000-8000-000000000003',
  ADMIN: 'c1000000-0000-4000-8000-000000000004',
  VENDOR: 'b1000000-0000-4000-8000-000000000001',
  PO: 'd1000000-0000-4000-8000-000000000001',
  GRN: 'e1000000-0000-4000-8000-000000000001',
  INV_1: 'f1000000-0000-4000-8000-000000000001',
  MATCH_1: 'f2000000-0000-4000-8000-000000000001',
  PA_1: 'a1000000-0000-4000-8000-000000000001',
};

const USERS = {
  [IDS.CM]: {
    id: IDS.CM,
    email: 'cm@vms.test',
    role: ROLES.CASE_MANAGER,
    first_name: 'Case',
    last_name: 'Manager',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
  [IDS.TL]: {
    id: IDS.TL,
    email: 'tl@vms.test',
    role: ROLES.TEAM_LEAD,
    first_name: 'Team',
    last_name: 'Lead',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
  [IDS.FH]: {
    id: IDS.FH,
    email: 'fh@vms.test',
    role: ROLES.FINANCE_HEAD,
    first_name: 'Finance',
    last_name: 'Head',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
  [IDS.ADMIN]: {
    id: IDS.ADMIN,
    email: 'admin@vms.test',
    role: ROLES.SUPER_ADMIN,
    first_name: 'Super',
    last_name: 'Admin',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
};

function tokenFor(userId) {
  return generateAuthTokens(userId, USERS[userId].role).accessToken;
}

test('invoice creation requires Case Manager / Super Admin and enforces role authorization', async (t) => {
  const restores = [];
  t.after(() => restores.forEach((fn) => fn()));

  const stub = (obj, key, impl) => {
    const orig = obj[key];
    obj[key] = impl;
    restores.push(() => {
      obj[key] = orig;
    });
  };

  stub(prisma.user, 'findUnique', async ({ where }) => USERS[where.id] || null);

  const tlRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.TL)}` },
    body: { purchaseOrderId: IDS.PO },
  });
  assert.equal(tlRes.status, 403);

  const fhRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.FH)}` },
    body: { purchaseOrderId: IDS.PO },
  });
  assert.equal(fhRes.status, 403);

  const nextNoForbidden = await invokeApp({
    method: 'GET',
    url: '/api/v1/invoices/next-number',
    headers: { authorization: `Bearer ${tokenFor(IDS.FH)}` },
  });
  assert.equal(nextNoForbidden.status, 403);
});

test('full Case Manager invoice creation workflow: Draft -> Edit preserving ID -> Duplicate protection -> PO+GRN Submit (no DC) -> Finance Match Review -> Approval -> Payment Pending', async (t) => {
  const restores = [];
  t.after(() => restores.forEach((fn) => fn()));

  const stub = (obj, key, impl) => {
    const orig = obj[key];
    obj[key] = impl;
    restores.push(() => {
      obj[key] = orig;
    });
  };

  const vendor = {
    id: IDS.VENDOR,
    vendor_code: 'VEN-2026-010',
    name: 'Apex Furniture Pvt Ltd',
    status: 'ACTIVE',
    approval_status: 'APPROVED',
    is_active: true,
    gst_number: '27AAACX1234F1Z5',
    payment_terms: 'Net 30',
  };

  const po = {
    id: IDS.PO,
    po_number: 'PO-2026-0100',
    vendor_id: IDS.VENDOR,
    vendor,
    department: 'Operations',
    status: 'APPROVED',
    amount: 2360,
    currency: 'INR',
    payment_terms: 'Net 30',
    line_items: [
      {
        id: 'poi-1',
        itemCode: 'TBL-01',
        itemName: 'Office Desk',
        quantity: 2,
        unit: 'Nos',
        unitPrice: 1000,
        taxableAmount: 2000,
        igstRate: 18,
        igstAmount: 360,
        gstAmount: 360,
        lineTotal: 2360,
      },
    ],
    tax_summary: {
      subtotal: 2000,
      igstTotal: 360,
      totalGst: 360,
      grandTotal: 2360,
    },
    grns: [],
    delivery_challans: [],
    invoices: [],
    installments: [],
    deleted_at: null,
  };

  const grn = {
    id: IDS.GRN,
    grn_number: 'GRN-2026-0050',
    purchase_order_id: IDS.PO,
    vendor_id: IDS.VENDOR,
    vendor,
    status: 'APPROVED',
    received_date: new Date('2026-12-01T00:00:00Z'),
    subtotal: 2000,
    gst_amount: 360,
    total_amount: 2360,
    deleted_at: null,
    items: [
      {
        id: 'gi-1',
        po_item_id: 'poi-1',
        item_code: 'TBL-01',
        item_name: 'Office Desk',
        ordered_quantity: 2,
        received_quantity: 2,
        accepted_quantity: 2,
        rejected_quantity: 0,
        unit: 'Nos',
        unit_price: 1000,
        gst_amount: 360,
        total: 2360,
      },
    ],
  };
  po.grns = [grn];

  const invoicesDb = new Map();
  const matchesDb = new Map();
  const approvalsDb = new Map();
  const auditLogs = [];

  const hydrateInvoice = (row) => {
    if (!row) return null;
    return {
      ...row,
      vendor,
      purchase_order: po,
      created_by: USERS[row.created_by_id] || USERS[IDS.CM],
      updated_by: USERS[row.updated_by_id] || null,
      attachments: [],
      three_way_matches: [...matchesDb.values()]
        .filter((m) => m.invoice_id === row.id)
        .map((m) => ({ ...m, grn, delivery_challan: null })),
      payment_approvals: [...approvalsDb.values()].filter((a) => a.invoice_id === row.id),
      payment_installments: [],
    };
  };

  stub(prisma.user, 'findUnique', async ({ where }) => USERS[where.id] || null);
  stub(prisma.user, 'findMany', async ({ where } = {}) =>
    Object.values(USERS).filter((u) => {
      if (!where?.role) return true;
      if (Array.isArray(where.role.in)) return where.role.in.includes(u.role);
      return u.role === where.role;
    }),
  );
  stub(prisma.user, 'findFirst', async ({ where } = {}) =>
    Object.values(USERS).find((u) => !where?.role || u.role === where.role) || USERS[IDS.TL],
  );
  stub(notificationService, 'notifyInvoiceNextLevel', async () => {});
  stub(notificationService, 'notifyInvoiceStatusChange', async () => {});
  stub(notificationService, 'notifyMatchingCompleted', async () => {});
  stub(notificationService, 'createNotification', async () => {});

  const makeTx = () => ({
    user: {
      findUnique: prisma.user.findUnique,
      findMany: prisma.user.findMany,
      findFirst: prisma.user.findFirst,
    },
    notification: {
      create: async ({ data }) => data,
      createMany: async ({ data }) => ({ count: data?.length || 0 }),
      updateMany: async () => ({ count: 0 }),
    },
    vendor: {
      findFirst: async () => vendor,
      findUnique: async ({ where }) => (where.id === IDS.VENDOR ? vendor : null),
    },
    purchaseOrder: {
      findFirst: async ({ where }) => (where.id === IDS.PO ? po : null),
      findUnique: async ({ where }) => (where.id === IDS.PO ? po : null),
    },
    goodsReceiptNote: {
      findFirst: async () => grn,
      findMany: async () => [grn],
      findUnique: async ({ where }) => (where.id === IDS.GRN ? grn : null),
    },
    deliveryChallan: {
      findFirst: async () => null,
      findMany: async () => [],
      findUnique: async () => null,
    },
    invoice: {
      findMany: async ({ where } = {}) =>
        [...invoicesDb.values()]
          .filter((inv) => {
            if (inv.deleted_at) return false;
            if (where?.id?.not && inv.id === where.id.not) return false;
            if (where?.purchase_order_id && inv.purchase_order_id !== where.purchase_order_id) return false;
            if (where?.status?.notIn && where.status.notIn.includes(inv.status)) return false;
            return true;
          })
          .map(hydrateInvoice),
      findFirst: async ({ where } = {}) => {
        for (const inv of invoicesDb.values()) {
          if (inv.deleted_at) continue;
          if (where?.id?.not && inv.id === where.id.not) continue;
          if (where?.invoice_number && inv.invoice_number === where.invoice_number) {
            if (!where.vendor_id || inv.vendor_id === where.vendor_id) return inv;
          }
          if (where?.purchase_order_id && inv.purchase_order_id === where.purchase_order_id) {
            if (!where.status?.notIn || !where.status.notIn.includes(inv.status)) return inv;
          }
        }
        return null;
      },
      findUnique: async ({ where }) => hydrateInvoice(invoicesDb.get(where.id)),
      count: async () => invoicesDb.size,
      create: async ({ data }) => {
        const record = {
          id: IDS.INV_1,
          created_at: new Date(),
          updated_at: new Date(),
          deleted_at: null,
          paid_amount: 0,
          payment_status: 'UNPAID',
          ...data,
        };
        invoicesDb.set(record.id, record);
        return hydrateInvoice(record);
      },
      update: async ({ where, data }) => {
        const existing = invoicesDb.get(where.id);
        const updated = { ...existing, ...data, updated_at: new Date() };
        invoicesDb.set(where.id, updated);
        return hydrateInvoice(updated);
      },
    },
    threeWayMatch: {
      findFirst: async ({ where }) => {
        for (const m of matchesDb.values()) {
          if (where?.invoice_id && m.invoice_id !== where.invoice_id) continue;
          return { ...m, invoice: hydrateInvoice(invoicesDb.get(m.invoice_id)), purchase_order: po, grn, delivery_challan: null };
        }
        return null;
      },
      findUnique: async ({ where }) => {
        const m = matchesDb.get(where.id);
        return m ? { ...m, invoice: hydrateInvoice(invoicesDb.get(m.invoice_id)), purchase_order: po, grn, delivery_challan: null } : null;
      },
      findMany: async ({ where } = {}) =>
        [...matchesDb.values()]
          .filter((m) => !where?.invoice_id || m.invoice_id === where.invoice_id)
          .map((m) => ({ ...m, invoice: hydrateInvoice(invoicesDb.get(m.invoice_id)), purchase_order: po, grn, delivery_challan: null })),
      create: async ({ data }) => {
        const saved = { id: IDS.MATCH_1, created_at: new Date(), updated_at: new Date(), ...data };
        matchesDb.set(saved.id, saved);
        return saved;
      },
      count: async () => matchesDb.size,
      upsert: async ({ create, update }) => {
        const existing = matchesDb.get(IDS.MATCH_1);
        const saved = existing
          ? { ...existing, ...update, updated_at: new Date() }
          : { id: IDS.MATCH_1, created_at: new Date(), updated_at: new Date(), ...create };
        matchesDb.set(saved.id, saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const existing = matchesDb.get(where.id);
        const updated = { ...existing, ...data, updated_at: new Date() };
        matchesDb.set(where.id, updated);
        return updated;
      },
    },
    paymentApproval: {
      findMany: async ({ where } = {}) =>
        [...approvalsDb.values()].filter((a) => !where?.invoice_id || a.invoice_id === where.invoice_id),
      findUnique: async ({ where }) => {
        const a = approvalsDb.get(where.id);
        if (!a) return null;
        return {
          ...a,
          invoice: hydrateInvoice(invoicesDb.get(a.invoice_id)),
          purchase_order: po,
          vendor,
          three_way_match: matchesDb.get(a.three_way_match_id) || null,
          approver: USERS[a.approver_id] || null,
          payment: null,
          history: [],
        };
      },
      update: async ({ where, data }) => {
        const existing = approvalsDb.get(where.id);
        const updated = { ...existing, ...data, updated_at: new Date() };
        approvalsDb.set(where.id, updated);
        return updated;
      },
      updateMany: async () => ({ count: 0 }),
      findFirst: async ({ where }) => {
        for (const a of approvalsDb.values()) {
          if (where?.invoice_id && a.invoice_id !== where.invoice_id) continue;
          if (where?.status?.in && !where.status.in.includes(a.status)) continue;
          return a;
        }
        return null;
      },
      create: async ({ data }) => {
        const rec = { id: IDS.PA_1, created_at: new Date(), ...data };
        approvalsDb.set(rec.id, rec);
        return rec;
      },
    },
    paymentApprovalHistory: {
      create: async ({ data }) => data,
      createMany: async ({ data }) => ({ count: data?.length || 0 }),
    },
    paymentApprovalLog: {
      create: async ({ data }) => data,
      createMany: async ({ data }) => ({ count: data?.length || 0 }),
    },
    paymentInstallment: {
      findMany: async () => [],
      update: async ({ data }) => data,
    },
    invoiceAttachment: {
      create: async ({ data }) => data,
    },
    auditLog: {
      create: async ({ data }) => {
        auditLogs.push(data);
        return data;
      },
      findMany: async () => auditLogs,
    },
    $queryRaw: async () => [],
  });

  const txStub = makeTx();
  stub(prisma, 'notification', txStub.notification);
  stub(prisma, 'vendor', txStub.vendor);
  stub(prisma, 'purchaseOrder', txStub.purchaseOrder);
  stub(prisma, 'goodsReceiptNote', txStub.goodsReceiptNote);
  stub(prisma, 'deliveryChallan', txStub.deliveryChallan);
  stub(prisma, 'invoice', txStub.invoice);
  stub(prisma, 'threeWayMatch', txStub.threeWayMatch);
  stub(prisma, 'paymentApproval', txStub.paymentApproval);
  stub(prisma, 'paymentApprovalHistory', txStub.paymentApprovalHistory);
  stub(prisma, 'invoiceAttachment', txStub.invoiceAttachment);
  stub(prisma, 'auditLog', txStub.auditLog);
  stub(prisma, '$queryRaw', txStub.$queryRaw);
  stub(prisma, '$transaction', async (fn) => fn(txStub));

  // Step 1: Case Manager fetches next sequential invoice number
  const nextRes = await invokeApp({
    method: 'GET',
    url: '/api/v1/invoices/next-number',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
  });
  assert.equal(nextRes.status, 200);
  assert.match(nextRes.json.data.invoiceNumber, /^INV-\d{4}-\d{6}$/);

  // Step 2: Case Manager saves Draft (without Delivery Challan!)
  const draftRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      purchaseOrderId: IDS.PO,
      grnId: IDS.GRN,
      invoiceNumber: 'INV-2026-0001',
      saveAsDraft: true,
      invoiceDate: '2026-12-08',
      dueDate: '2027-01-07',
      paymentTerms: 'Net 30',
      description: 'Draft billing for desks',
      lineItems: [
        {
          itemCode: 'TBL-01',
          itemName: 'Office Desk',
          quantity: 2,
          unitPrice: 1000,
          taxableAmount: 2000,
          igstAmount: 360,
          gstAmount: 360,
          lineTotal: 2360,
        },
      ],
      taxSummary: { subtotal: 2000, igstTotal: 360, totalGst: 360, grandTotal: 2360 },
      amount: 2360,
    },
  });
  assert.equal(draftRes.status, 201);
  assert.equal(draftRes.json.data.id, IDS.INV_1);
  assert.equal(draftRes.json.data.status, 'DRAFT');
  assert.equal(draftRes.json.data.payment_status, 'UNPAID');
  assert.equal(matchesDb.size, 0, 'Draft save must not trigger 3-way matching');

  // Step 3: Edit Draft preserves exact ID & updates values
  const editRes = await invokeApp({
    method: 'PUT',
    url: `/api/v1/invoices/${IDS.INV_1}`,
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      saveAsDraft: true,
      description: 'Updated draft billing for desks',
      lineItems: [
        {
          itemCode: 'TBL-01',
          itemName: 'Office Desk',
          quantity: 2,
          unitPrice: 1000,
          taxableAmount: 2000,
          igstAmount: 360,
          gstAmount: 360,
          lineTotal: 2360,
        },
      ],
      taxSummary: { subtotal: 2000, igstTotal: 360, totalGst: 360, grandTotal: 2360 },
      amount: 2360,
    },
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.json.data.id, IDS.INV_1);
  assert.equal(editRes.json.data.status, 'DRAFT');
  assert.equal(editRes.json.data.description, 'Updated draft billing for desks');

  // Step 4: Duplicate invoice prevention for same PO/GRN/Invoice Number
  const dupRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      purchaseOrderId: IDS.PO,
      grnId: IDS.GRN,
      invoiceNumber: 'INV-2026-0001',
      saveAsDraft: true,
      lineItems: [
        { itemCode: 'TBL-01', itemName: 'Office Desk', quantity: 2, unitPrice: 1000, gstAmount: 360, lineTotal: 2360 },
      ],
      amount: 2360,
    },
  });
  assert.equal(dupRes.status, 409);

  // Step 5: Submit Draft -> runs 3-Way Match without Delivery Challan & enters PENDING_ADMIN_REVIEW
  const submitRes = await invokeApp({
    method: 'POST',
    url: `/api/v1/invoices/${IDS.INV_1}/submit`,
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
  });
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.json.data.three_way_match_status, 'MATCHED');
  assert.equal(submitRes.json.data.status, 'PENDING_ADMIN_REVIEW');
  assert.equal(submitRes.json.data.payment_status, 'UNPAID');

  // Step 6: Hold and resume by Finance Head
  const holdRes = await invokeApp({
    method: 'PATCH',
    url: `/api/v1/invoices/${IDS.INV_1}/hold`,
    headers: { authorization: `Bearer ${tokenFor(IDS.FH)}` },
    body: { remarks: 'Checking signed copy' },
  });
  assert.equal(holdRes.status, 200);
  assert.equal(invoicesDb.get(IDS.INV_1).status, 'ON_HOLD');

  // Step 7: Finance Head verifies Three-Way Match -> creates PaymentApproval assigned to Team Lead (<= 10000) & sets PENDING_PAYMENT
  const matchApproveRes = await invokeApp({
    method: 'PATCH',
    url: `/api/v1/three-way-matching/${IDS.MATCH_1}/approve`,
    headers: { authorization: `Bearer ${tokenFor(IDS.FH)}` },
    body: { remarks: 'Verified against PO and GRN' },
  });
  assert.equal(matchApproveRes.status, 200);
  assert.equal(invoicesDb.get(IDS.INV_1).status, 'PENDING_PAYMENT');
  assert.equal(approvalsDb.size, 1, 'PaymentApproval must be created on matching verification');
  assert.equal(approvalsDb.get(IDS.PA_1).required_role, 'TEAM_LEAD');

  // Step 8: Team Lead approves PaymentApproval -> Invoice becomes APPROVED & UNPAID
  const tlApproveRes = await invokeApp({
    method: 'POST',
    url: `/api/v1/payment-approvals/${IDS.PA_1}/approve`,
    headers: { authorization: `Bearer ${tokenFor(IDS.TL)}` },
    body: { remarks: 'Team Lead approved payment release' },
  });
  assert.equal(tlApproveRes.status, 200);
  const finalInvoice = invoicesDb.get(IDS.INV_1);
  assert.equal(finalInvoice.status, 'APPROVED');
  assert.equal(finalInvoice.payment_status, 'UNPAID', 'Invoice must NEVER be marked PAID automatically');
});

test('Three-Way Matching flags quantity exceeding accepted GRN qty and blocks approval', () => {
  const po = {
    id: 'po-qty-test',
    po_number: 'PO-2026-0200',
    vendor_id: 'ven-1',
    vendor: { name: 'Supplier X', vendor_code: 'SUP-1' },
    amount: 1180,
    line_items: [
      { itemCode: 'ITEM-A', itemName: 'Item A', quantity: 10, unitPrice: 100, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
    ],
  };
  const partialGrn = {
    id: 'grn-partial',
    grn_number: 'GRN-2026-0099',
    vendor_id: 'ven-1',
    subtotal: 800,
    gst_amount: 144,
    total_amount: 944,
    items: [
      { item_code: 'ITEM-A', item_name: 'Item A', ordered_quantity: 10, received_quantity: 10, accepted_quantity: 8, rejected_quantity: 2, unit_price: 100, gst_amount: 144, total: 944 },
    ],
  };
  const overBilledInvoice = {
    id: 'inv-over',
    invoice_number: 'INV-OVER-1',
    vendor_id: 'ven-1',
    vendor: { name: 'Supplier X', vendor_code: 'SUP-1' },
    amount: 1180,
    invoice_total: 1180,
    line_items: [
      { itemCode: 'ITEM-A', itemName: 'Item A', quantity: 10, unitPrice: 100, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
    ],
  };

  const result = compareThreeWayDocuments({
    invoice: overBilledInvoice,
    purchaseOrder: po,
    grn: partialGrn,
    deliveryChallan: null,
    options: { allowWithoutDeliveryChallan: true },
  });

  assert.notEqual(result.status, 'MATCHED', 'Over-billing past GRN accepted qty must NOT pass 3-way matching');
  assert.equal(result.matching.quantityMatch.status, 'MISMATCH');
  assert.notEqual(result.approval_recommendation, 'APPROVE');
});

test('Three-Way Matching flags GST and grand total mismatch and blocks approval', () => {
  const po = {
    id: 'po-gst-test',
    po_number: 'PO-2026-0201',
    vendor_id: 'ven-1',
    vendor: { name: 'Supplier X', vendor_code: 'SUP-1' },
    amount: 2360,
    line_items: [
      { itemCode: 'ITEM-A', itemName: 'Item A', quantity: 2, unitPrice: 1000, taxableAmount: 2000, gstAmount: 360, lineTotal: 2360 },
    ],
    tax_summary: { subtotal: 2000, totalGst: 360, grandTotal: 2360 },
  };
  const grn = {
    id: 'grn-gst',
    grn_number: 'GRN-2026-0100',
    vendor_id: 'ven-1',
    subtotal: 2000,
    gst_amount: 360,
    total_amount: 2360,
    items: [
      { item_code: 'ITEM-A', item_name: 'Item A', ordered_quantity: 2, received_quantity: 2, accepted_quantity: 2, rejected_quantity: 0, unit_price: 1000, gst_amount: 360, total: 2360 },
    ],
  };
  const gstMismatchInvoice = {
    id: 'inv-gst-mismatch',
    invoice_number: 'INV-GST-MISMATCH',
    vendor_id: 'ven-1',
    vendor: { name: 'Supplier X', vendor_code: 'SUP-1' },
    amount: 2560,
    invoice_total: 2560,
    line_items: [
      { itemCode: 'ITEM-A', itemName: 'Item A', quantity: 2, unitPrice: 1000, taxableAmount: 2000, igstRate: 28, igstAmount: 560, gstAmount: 560, lineTotal: 2560 },
    ],
    tax_summary: { subtotal: 2000, igstTotal: 560, totalGst: 560, grandTotal: 2560 },
  };

  const result = compareThreeWayDocuments({
    invoice: gstMismatchInvoice,
    purchaseOrder: po,
    grn,
    deliveryChallan: null,
    options: { allowWithoutDeliveryChallan: true },
  });

  assert.notEqual(result.status, 'MATCHED', 'GST/Amount variance must NOT pass 3-way matching');
  assert.notEqual(result.approval_recommendation, 'APPROVE');
});

test('OCR upload flow preserves original uploaded PDF and honors Case Manager edits and PO override', async (t) => {
  const stubs = [];
  const stub = (obj, key, impl) => {
    const orig = obj[key];
    obj[key] = impl;
    stubs.push(() => { obj[key] = orig; });
  };
  t.after(() => stubs.reverse().forEach((r) => r()));

  const OCR_DOC_ID = '99000000-0000-4000-8000-000000000001';
  const WRONG_PO_ID = 'd9000000-0000-4000-8000-000000000099';
  const attachmentsCreated = [];
  const ocrDocUpdates = [];
  const invoicesDb = new Map();
  const matchesDb = new Map();

  const vendor = {
    id: IDS.VENDOR,
    name: 'OCR Vendor Pvt Ltd',
    vendor_code: 'VND-OCR-1',
    gst_number: '27AAAAA0000A1Z5',
    status: 'ACTIVE',
    approval_status: 'APPROVED',
    payment_terms: 'Net 30',
  };
  const po = {
    id: IDS.PO,
    po_number: 'PO-2026-0300',
    vendor_id: IDS.VENDOR,
    vendor,
    department: 'Procurement',
    status: 'APPROVED',
    amount: 1180,
    currency: 'INR',
    payment_terms: 'Net 30',
    line_items: [{ itemCode: 'ITM-1', itemName: 'Widget', quantity: 1, unitPrice: 1000, taxableAmount: 1000, igstRate: 18, igstAmount: 180, gstAmount: 180, lineTotal: 1180 }],
    tax_summary: { subtotal: 1000, igstTotal: 180, totalGst: 180, grandTotal: 1180 },
    grns: [],
    delivery_challans: [],
    invoices: [],
    installments: [],
    deleted_at: null,
  };
  const grn = {
    id: IDS.GRN,
    grn_number: 'GRN-2026-0300',
    purchase_order_id: IDS.PO,
    vendor_id: IDS.VENDOR,
    vendor,
    status: 'ACCEPTED',
    received_date: new Date('2026-12-02T00:00:00Z'),
    subtotal: 1000,
    gst_amount: 180,
    total_amount: 1180,
    deleted_at: null,
    items: [{ id: 'gi-ocr', item_code: 'ITM-1', item_name: 'Widget', ordered_quantity: 1, received_quantity: 1, accepted_quantity: 1, rejected_quantity: 0, unit_price: 1000, gst_amount: 180, total: 1180 }],
  };
  po.grns = [grn];

  const hydrateInvoice = (row) => (row ? {
    ...row,
    vendor,
    purchase_order: po,
    created_by: USERS[IDS.CM],
    attachments: attachmentsCreated.filter((a) => a.invoice_id === row.id),
    three_way_matches: [...matchesDb.values()].filter((m) => m.invoice_id === row.id).map((m) => ({ ...m, grn, delivery_challan: null })),
    payment_approvals: [],
    payment_installments: [],
  } : null);

  stub(prisma.user, 'findUnique', async ({ where }) => USERS[where.id] || null);
  stub(prisma.user, 'findMany', async () => [USERS[IDS.FH]]);
  stub(prisma.user, 'findFirst', async () => USERS[IDS.TL]);
  stub(notificationService, 'notifyInvoiceNextLevel', async () => {});
  stub(notificationService, 'notifyInvoiceStatusChange', async () => {});
  stub(notificationService, 'notifyMatchingCompleted', async () => {});
  stub(notificationService, 'createNotification', async () => {});

  const txStub = {
    user: { findUnique: prisma.user.findUnique, findMany: prisma.user.findMany, findFirst: prisma.user.findFirst },
    notification: { create: async ({ data }) => data, createMany: async () => ({ count: 0 }), updateMany: async () => ({ count: 0 }) },
    vendor: { findUnique: async ({ where }) => (where.id === IDS.VENDOR ? vendor : null), findFirst: async () => vendor },
    purchaseOrder: { findUnique: async ({ where }) => (where.id === IDS.PO ? po : null), findFirst: async ({ where }) => (where.id === IDS.PO ? po : null) },
    goodsReceiptNote: { findUnique: async ({ where }) => (where.id === IDS.GRN ? grn : null), findFirst: async () => grn, findMany: async () => [grn] },
    deliveryChallan: { findFirst: async () => null, findMany: async () => [], findUnique: async () => null },
    invoice: {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async ({ where }) => hydrateInvoice(invoicesDb.get(where.id)),
      create: async ({ data }) => {
        const rec = { id: IDS.INV_1, created_at: new Date(), updated_at: new Date(), deleted_at: null, ...data };
        invoicesDb.set(rec.id, rec);
        return hydrateInvoice(rec);
      },
      update: async ({ where, data }) => {
        const updated = { ...invoicesDb.get(where.id), ...data, updated_at: new Date() };
        invoicesDb.set(where.id, updated);
        return hydrateInvoice(updated);
      },
    },
    threeWayMatch: {
      findFirst: async ({ where }) => [...matchesDb.values()].find((m) => !where?.invoice_id || m.invoice_id === where.invoice_id) || null,
      findMany: async () => [...matchesDb.values()],
      create: async ({ data }) => {
        const m = { id: IDS.MATCH_1, created_at: new Date(), ...data };
        matchesDb.set(m.id, m);
        return { ...m, invoice: hydrateInvoice(invoicesDb.get(m.invoice_id)), purchase_order: po, grn, delivery_challan: null };
      },
    },
    invoiceAttachment: {
      create: async ({ data }) => {
        attachmentsCreated.push(data);
        return data;
      },
    },
    auditLog: { create: async ({ data }) => data, findMany: async () => [] },
    paymentInstallment: { findMany: async () => [] },
    $executeRawUnsafe: async (sql, ...args) => { ocrDocUpdates.push({ sql, args }); return 1; },
    $queryRawUnsafe: async () => [{ nextval: '42' }],
  };

  stub(prisma, 'vendor', txStub.vendor);
  stub(prisma, 'purchaseOrder', txStub.purchaseOrder);
  stub(prisma, 'goodsReceiptNote', txStub.goodsReceiptNote);
  stub(prisma, 'deliveryChallan', txStub.deliveryChallan);
  stub(prisma, 'invoice', txStub.invoice);
  stub(prisma, 'threeWayMatch', txStub.threeWayMatch);
  stub(prisma, 'auditLog', txStub.auditLog);
  stub(prisma, 'invoiceAttachment', txStub.invoiceAttachment);
  stub(prisma, '$transaction', async (fn) => fn(txStub));
  stub(prisma, '$queryRawUnsafe', async () => [{
    document_id: OCR_DOC_ID,
    original_file_name: 'vendor-invoice-scan.pdf',
    stored_file_name: 'stored-vendor-invoice-scan.pdf',
    file_reference: '/uploads/invoices/stored-vendor-invoice-scan.pdf',
    mime_type: 'application/pdf',
    file_type: 'application/pdf',
    file_size: 4096,
    processing_status: 'COMPLETED',
    ocr_status: 'SUCCESS',
    ocr_confidence: 95,
    document_purchase_order_id: WRONG_PO_ID,
    document_vendor_id: 'other-vendor-id',
    linked_invoice_id: null,
    extraction_id: 'ext-1',
    invoice_number: 'OCR-RAW-NO',
    invoice_date: new Date('2026-12-01'),
    due_date: new Date('2026-12-31'),
    currency: 'INR',
    grand_total: 999,
    structured_data: { vendor: { vendorCode: 'WRONG-OCR-CODE' } },
    invoice_draft: { lineItems: [{ itemName: 'Wrong', quantity: 1, unitPrice: 999, gstAmount: 0, lineTotal: 999 }], totals: { subtotal: 999, totalGst: 0, grandTotal: 999 } },
    extraction_summary: {},
    draft_id: null,
    matched_purchase_order_id: WRONG_PO_ID,
    matched_vendor_id: null,
    selected_grn_id: null,
    selected_delivery_challan_id: null,
  }]);

  const res = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      purchaseOrderId: IDS.PO,
      grnId: IDS.GRN,
      ocrDocumentId: OCR_DOC_ID,
      invoiceCreationMethod: 'OCR',
      invoiceSource: 'UPLOADED_PDF',
      invoiceCategory: 'TAX_INVOICE',
      invoiceNumber: 'INV-OCR-VERIFIED-2026',
      invoiceDate: '2026-12-08',
      dueDate: '2027-01-07',
      lineItems: [
        { itemCode: 'ITM-1', itemName: 'Widget', quantity: 1, unitPrice: 1000, taxableAmount: 1000, igstAmount: 180, gstAmount: 180, lineTotal: 1180 },
      ],
      taxSummary: { subtotal: 1000, igstTotal: 180, totalGst: 180, grandTotal: 1180 },
      amount: 1180,
    },
  });

  assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.json)}`);
  const saved = invoicesDb.get(IDS.INV_1);
  assert.equal(saved.invoice_number, 'INV-OCR-VERIFIED-2026');
  assert.equal(saved.purchase_order_id, IDS.PO);
  assert.equal(saved.invoice_creation_method, 'OCR');
  assert.equal(saved.invoice_source, 'UPLOADED_PDF');
  assert.equal(saved.file_url, '/uploads/invoices/stored-vendor-invoice-scan.pdf');
  assert.equal(saved.file_name, 'vendor-invoice-scan.pdf');
  assert.equal(attachmentsCreated.length, 1);
  assert.equal(attachmentsCreated[0].file_url, '/uploads/invoices/stored-vendor-invoice-scan.pdf');
  assert.equal(ocrDocUpdates.length >= 1, true);
});

test('OCR invoice validation rejects missing ocrDocumentId and duplicate OCR document linking', async (t) => {
  const origQueryRawUnsafe = prisma.$queryRawUnsafe;
  const origFindUniqueUser = prisma.user.findUnique;
  t.after(() => {
    prisma.$queryRawUnsafe = origQueryRawUnsafe;
    prisma.user.findUnique = origFindUniqueUser;
  });
  prisma.user.findUnique = async ({ where }) => USERS[where.id] || null;

  // 1. Missing ocrDocumentId / ocrDraftId rejected cleanly at validation layer
  const missingRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      purchaseOrderId: IDS.PO,
      invoiceCreationMethod: 'OCR',
      invoiceSource: 'UPLOADED_PDF',
      invoiceNumber: 'INV-MISSING-OCR-DOC',
      invoiceDate: '2026-12-08',
      dueDate: '2027-01-07',
      lineItems: [
        { itemCode: 'ITM-1', itemName: 'Widget', quantity: 1, unitPrice: 1000, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
      ],
      taxSummary: { subtotal: 1000, totalGst: 180, grandTotal: 1180 },
      amount: 1180,
    },
  });
  assert.equal(missingRes.status, 400);
  assert.match(JSON.stringify(missingRes.json), /Saved OCR document reference is required/i);

  // 2. Duplicate linking of already-linked OCR document returns 409
  prisma.$queryRawUnsafe = async () => [{
    document_id: '99000000-0000-4000-8000-000000000002',
    original_file_name: 'dup.pdf',
    stored_file_name: 'dup-stored.pdf',
    file_reference: '/uploads/invoices/dup-stored.pdf',
    mime_type: 'application/pdf',
    file_type: 'application/pdf',
    file_size: 2048,
    processing_status: 'COMPLETED',
    ocr_status: 'SUCCESS',
    ocr_confidence: 95,
    document_purchase_order_id: IDS.PO,
    document_vendor_id: IDS.VENDOR,
    linked_invoice_id: IDS.INV_1,
    extraction_id: 'ext-dup',
    invoice_number: 'INV-DUP-OCR',
    invoice_date: new Date('2026-12-08'),
    due_date: new Date('2027-01-07'),
    currency: 'INR',
    grand_total: 1180,
    structured_data: {},
    invoice_draft: { lineItems: [{ itemName: 'Widget', quantity: 1, unitPrice: 1000, gstAmount: 180, lineTotal: 1180 }], totals: { subtotal: 1000, totalGst: 180, grandTotal: 1180 } },
    extraction_summary: {},
    draft_id: null,
    matched_purchase_order_id: IDS.PO,
    matched_vendor_id: IDS.VENDOR,
    selected_grn_id: IDS.GRN,
    selected_delivery_challan_id: null,
  }];

  const dupOcrRes = await invokeApp({
    method: 'POST',
    url: '/api/v1/invoices',
    headers: { authorization: `Bearer ${tokenFor(IDS.CM)}` },
    body: {
      purchaseOrderId: IDS.PO,
      grnId: IDS.GRN,
      ocrDocumentId: '99000000-0000-4000-8000-000000000002',
      invoiceCreationMethod: 'OCR',
      invoiceSource: 'UPLOADED_PDF',
      invoiceNumber: 'INV-DUP-OCR',
      invoiceDate: '2026-12-08',
      dueDate: '2027-01-07',
      lineItems: [
        { itemCode: 'ITM-1', itemName: 'Widget', quantity: 1, unitPrice: 1000, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
      ],
      taxSummary: { subtotal: 1000, totalGst: 180, grandTotal: 1180 },
      amount: 1180,
    },
  });
  assert.equal(dupOcrRes.status, 409);
  assert.match(JSON.stringify(dupOcrRes.json), /already linked/i);
});
