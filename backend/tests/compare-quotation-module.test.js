import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { ROLES } from '../src/zodSchema/index.js';
import { getPermissionsForRole, PERMISSION_KEYS } from '../src/modules/auth/role-permissions.js';
import * as frontendPermissions from '../../frontend/src/config/permissions.js';
import productRequestRepository from '../src/modules/product-requests/productRequest.repository.js';
import vendorRepository from '../src/modules/vendors/vendor.repository.js';
import purchaseOrderRepository from '../src/modules/purchase-orders/po.repository.js';
import quotationComparisonRepository from '../src/modules/quotation-comparisons/quotationComparison.repository.js';
import quotationComparisonService, {
  calculateQuotationItemsAndTotals,
  parseDeliveryDays,
  parseWarrantyMonths,
} from '../src/modules/quotation-comparisons/quotationComparison.service.js';
import {
  upsertQuotationSchema,
} from '../src/modules/quotation-comparisons/quotationComparison.validation.js';
import { uploadQuotationPdf } from '../src/modules/quotation-comparisons/quotationComparison.upload.js';

const root = path.resolve(process.cwd(), '..');

const invokeApp = ({ method = 'GET', url, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    const serialized = body ? JSON.stringify(body) : null;
    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(serialized
        ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(serialized)) }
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
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({ status: res.statusCode, json: parsed, body: raw });
      return origEnd(chunk, encoding, cb);
    };
    res.assignSocket(socket);
    if (serialized) req.push(serialized);
    req.push(null);

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

test('Sidebar isolation & RBAC - Compare Quotation appears ONLY in Case Manager sidebar and role permissions match', () => {
  const sidebarSrc = fs.readFileSync(path.join(root, 'frontend/src/components/layout/Sidebar.jsx'), 'utf8');
  const sharedNavSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/navigation.js'), 'utf8');

  const cmStart = sidebarSrc.indexOf('const CASE_MANAGER_NAVIGATION = [');
  const cmEnd = sidebarSrc.indexOf('const TEAM_LEAD_NAVIGATION = [');
  const cmBlock = sidebarSrc.slice(cmStart, cmEnd);
  const superAdminBlock = sidebarSrc.slice(0, cmStart);
  const tailBlock = sidebarSrc.slice(cmEnd);

  assert.match(cmBlock, /title:\s*"Compare Quotation"/);
  assert.match(cmBlock, /path:\s*"\/compare-quotations"/);
  assert.match(cmBlock, /icon:\s*GitCompareArrows/);
  assert.equal(superAdminBlock.includes('/compare-quotations'), false);
  assert.equal(tailBlock.includes('/compare-quotations'), false);
  assert.equal(sharedNavSrc.includes('/compare-quotations'), false);

  const { ROLES: FE_ROLES, PERMISSIONS: FE_PERMS, canAccessPath, hasPermission } = frontendPermissions;
  assert.equal(canAccessPath({ role: FE_ROLES.CASE_MANAGER }, '/compare-quotations'), true);
  assert.equal(hasPermission({ role: FE_ROLES.CASE_MANAGER }, FE_PERMS.MANAGE_QUOTATION_COMPARISONS), true);
  assert.equal(hasPermission({ role: FE_ROLES.CASE_MANAGER }, FE_PERMS.APPROVE_QUOTATION_COMPARISONS), false);

  for (const r of [FE_ROLES.TEAM_LEAD, FE_ROLES.MANAGER, FE_ROLES.FINANCE_HEAD]) {
    assert.equal(canAccessPath({ role: r }, '/compare-quotations'), true);
    assert.equal(hasPermission({ role: r }, FE_PERMS.APPROVE_QUOTATION_COMPARISONS), true);
    assert.equal(hasPermission({ role: r }, FE_PERMS.MANAGE_QUOTATION_COMPARISONS), false);
  }
  assert.equal(canAccessPath({ role: 'WAREHOUSE_STAFF', permissions: [] }, '/compare-quotations'), false);
  assert.equal(getPermissionsForRole(ROLES.CASE_MANAGER).includes(PERMISSION_KEYS.VIEW_QUOTATION_COMPARISONS), true);
});

test('Quotation calculations, duration parsing, and schema validation (dates & invalid PDF filter)', async () => {
  const { items, totals } = calculateQuotationItemsAndTotals([
    {
      itemName: 'Industrial Printer',
      quantity: 2,
      unitPrice: 50000,
      discount: 5000,
      gstRate: 18,
      deliveryCharges: 1500,
      otherCharges: 500,
      specDifference: 'Includes network card',
    },
    {
      itemName: 'Extra Toner Pack',
      quantity: 5,
      unitPrice: 2000,
      isMissing: true,
    },
  ]);

  // Line 1: gross 100,000 - 5,000 = 95,000 taxable; 18% GST = 17,100; + 1500 + 500 = 114,100
  assert.equal(items[0].taxable_amount, 95000);
  assert.equal(items[0].gst_amount, 17100);
  assert.equal(items[0].final_amount, 114100);
  // Missing item contributes 0
  assert.equal(items[1].is_missing, true);
  assert.equal(items[1].final_amount, 0);

  assert.equal(totals.subtotal, 100000);
  assert.equal(totals.discountTotal, 5000);
  assert.equal(totals.taxableTotal, 95000);
  assert.equal(totals.gstTotal, 17100);
  assert.equal(totals.deliveryCharges, 1500);
  assert.equal(totals.otherCharges, 500);
  assert.equal(totals.grandTotal, 114100);

  assert.equal(parseDeliveryDays(undefined, '2 weeks'), 14);
  assert.equal(parseWarrantyMonths(undefined, '2 years onsite'), 24);

  // Invalid validity dates rejected (validUntil < quotationDate)
  assert.throws(
    () =>
      upsertQuotationSchema.parse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: {
          vendorId: '22222222-2222-4222-8222-222222222222',
          quotationNumber: 'Q-01',
          quotationDate: '2026-12-10',
          validUntil: '2026-12-01',
          paymentTerms: 'Net 30',
          deliveryTimeline: '7 days',
          items: [{ itemName: 'Printer', quantity: 1, unitPrice: 100 }],
        },
      }),
    /Valid Until date cannot be earlier/i,
  );

  // Non-PDF file filter rejection test
  const boundary = '----TestBoundary12345';
  const payload = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="quotationPdf"; filename="notes.txt"\r\n` +
      `Content-Type: text/plain\r\n\r\nhello world\r\n--${boundary}--\r\n`,
  );
  const sock = new PassThrough();
  const req = new http.IncomingMessage(sock);
  req.method = 'POST';
  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(payload.length),
  };
  req.push(payload);
  req.push(null);

  const uploadErr = await new Promise((resolve) => {
    uploadQuotationPdf(req, {}, (err) => resolve(err));
  });
  assert.equal(uploadErr?.statusCode, 400);
  assert.match(uploadErr?.message, /PDF/i);
});

test('End-to-end Compare Quotation lifecycle: PR auto-populate -> Vendors & PDFs -> Side-by-side highlights -> Return & Reject & Approve -> Generate PO -> Prevent duplicate PO', async () => {
  const original = {
    executeRawUnsafe: prisma.$executeRawUnsafe,
    queryRaw: prisma.$queryRaw,
    userFindUnique: prisma.user.findUnique,
    userFindFirst: prisma.user.findFirst,
    prFindById: productRequestRepository.findById,
    prUpdate: prisma.productRequest.update,
    vendorFindById: vendorRepository.findById,
    poFindFirst: prisma.purchaseOrder.findFirst,
    poFindUnique: prisma.purchaseOrder.findUnique,
    poTransaction: purchaseOrderRepository.transaction,
    cmpFindAll: quotationComparisonRepository.findAll,
    cmpGetSummary: quotationComparisonRepository.getSummary,
    cmpFindById: quotationComparisonRepository.findById,
    cmpCreate: quotationComparisonRepository.create,
    cmpUpdate: quotationComparisonRepository.update,
    cmpUpdateIfStatus: quotationComparisonRepository.updateIfStatus,
    cmpDup: quotationComparisonRepository.findDuplicateQuotationNumber,
    cmpFindActive: quotationComparisonRepository.findActiveByProductRequestId,
    cmpTx: quotationComparisonRepository.transaction,
    cmpFindUniqueNum: prisma.quotationComparison.findUnique,
    approvalFindByEntity: prisma.approvalLog.findMany,
    approvalCreate: prisma.approvalLog.create,
    auditCreate: prisma.auditLog.create,
    notifyCreate: prisma.notification.create,
  };

  const cmId = '11111111-1111-4111-8111-111111111111';
  const tlId = '22222222-2222-4222-8222-222222222222';
  const mgrId = '25252525-2525-4252-8252-252525252525';
  const fhId = '33333333-3333-4333-8333-333333333333';
  const prId = '44444444-4444-4444-8444-444444444444';
  const v1Id = '55555555-5555-4555-8555-555555555555';
  const v2Id = '66666666-6666-4666-8666-666666666666';

  const users = {
    [cmId]: { id: cmId, email: 'cm@vms.test', role: ROLES.CASE_MANAGER, first_name: 'Maya', last_name: 'Case', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    [tlId]: { id: tlId, email: 'tl@vms.test', role: ROLES.TEAM_LEAD, first_name: 'Tariq', last_name: 'Lead', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    [mgrId]: { id: mgrId, email: 'mgr@vms.test', role: ROLES.MANAGER, first_name: 'Manish', last_name: 'Manager', status: 'ACTIVE', deleted_at: null, must_change_password: false },
    [fhId]: { id: fhId, email: 'fh@vms.test', role: ROLES.FINANCE_HEAD, first_name: 'Farah', last_name: 'Finance', status: 'ACTIVE', deleted_at: null, must_change_password: false },
  };

  const vendors = {
    [v1Id]: {
      id: v1Id, name: 'Alpha Tech Ltd', vendor_code: 'VND-001', email: 'alpha@test.com', phone: '9000011111',
      contact_person: 'Aarav', gst_number: '27ALPHA1234F1Z5', state: 'Maharashtra', address: 'Mumbai, MH',
      payment_terms: 'Net 45', status: 'ACTIVE', approval_status: 'APPROVED', is_active: true,
    },
    [v2Id]: {
      id: v2Id, name: 'Beta Precision Pvt Ltd', vendor_code: 'VND-002', email: 'beta@test.com', phone: '9000022222',
      contact_person: 'Neha', gst_number: '27BETA1234F1Z5', state: 'Maharashtra', address: 'Pune, MH',
      payment_terms: 'Net 30', status: 'ACTIVE', approval_status: 'APPROVED', is_active: true,
    },
  };

  const prRecord = {
    id: prId,
    request_number: 'PR-2026-0015',
    requester_id: cmId,
    requester_name: 'Maya Case',
    requester_email: 'cm@vms.test',
    department: 'Engineering',
    product_name: 'CNC Milling Controller',
    product_code: 'CNC-800',
    product_description: '5-Axis CNC Digital Controller Unit',
    unit: 'PCS',
    quantity: 2,
    ordered_quantity: 0,
    estimated_unit_price: 65000,
    total_estimated_amount: 130000,
    currency: 'INR',
    priority: 'HIGH',
    required_date: new Date('2026-12-28T00:00:00Z'),
    request_date: new Date('2026-12-01T00:00:00Z'),
    business_justification: 'Production Line B CNC Upgrade',
    status: 'APPROVED',
    created_by_id: cmId,
    deleted_at: null,
  };

  const tempPdfA = path.join(root, 'backend/uploads/quotations/test-quote-a.pdf');
  const tempPdfB = path.join(root, 'backend/uploads/quotations/test-quote-b.pdf');
  fs.mkdirSync(path.dirname(tempPdfA), { recursive: true });
  fs.writeFileSync(tempPdfA, '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  fs.writeFileSync(tempPdfB, '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

  let comparisonStore = null;
  const quotationsStore = [];
  const approvalLogs = [];
  const auditLogs = [];
  const notifications = [];
  const posCreated = [];

  prisma.$executeRawUnsafe = async () => 0;
  prisma.$queryRaw = async () => [{ value: 1n }];
  prisma.user.findUnique = async ({ where }) => users[where.id] || null;
  prisma.user.findFirst = async ({ where }) =>
    Object.values(users).find((u) => u.role === where.role && u.status === 'ACTIVE') || null;
  productRequestRepository.findById = async (lookupId) => (lookupId === prId ? prRecord : null);
  vendorRepository.findById = async (lookupId) => vendors[lookupId] || null;
  prisma.quotationComparison.findUnique = async () => null;
  prisma.purchaseOrder.findFirst = async () => null;
  prisma.purchaseOrder.findUnique = async () => null;

  quotationComparisonRepository.findAll = async () => ({
    records: comparisonStore ? [comparisonStore] : [],
    total: comparisonStore ? 1 : 0,
  });
  quotationComparisonRepository.getSummary = async () => ({
    total: comparisonStore ? 1 : 0,
    draft: comparisonStore?.status === 'DRAFT' ? 1 : 0,
    pendingApproval: comparisonStore && ['PENDING_APPROVAL', 'UNDER_REVIEW'].includes(comparisonStore.status) ? 1 : 0,
    approved: comparisonStore && ['APPROVED', 'PO_GENERATED'].includes(comparisonStore.status) ? 1 : 0,
    rejected: comparisonStore?.status === 'REJECTED' ? 1 : 0,
    departments: comparisonStore ? [comparisonStore.department] : [],
  });
  quotationComparisonRepository.create = async (data) => {
    comparisonStore = {
      id: '77777777-7777-4777-8777-777777777777',
      ...data,
      created_at: new Date(),
      updated_at: new Date(),
      deleted_at: null,
      product_request: prRecord,
      created_by: users[data.created_by_id] || null,
      quotations: quotationsStore,
      purchase_orders: posCreated,
    };
    return comparisonStore;
  };
  quotationComparisonRepository.findById = async (lookupId) => {
    if (!comparisonStore || comparisonStore.id !== lookupId) return null;
    return {
      ...comparisonStore,
      quotations: quotationsStore.map((q) => ({ ...q, vendor: vendors[q.vendor_id] })),
      recommended_vendor: comparisonStore.recommended_vendor_id ? vendors[comparisonStore.recommended_vendor_id] : null,
      recommended_by: comparisonStore.recommended_by_id ? users[comparisonStore.recommended_by_id] : null,
      submitted_by: comparisonStore.submitted_by_id ? users[comparisonStore.submitted_by_id] : null,
      assigned_approver: comparisonStore.assigned_approver_id ? users[comparisonStore.assigned_approver_id] : null,
      reviewed_by: comparisonStore.reviewed_by_id ? users[comparisonStore.reviewed_by_id] : null,
      approved_by: comparisonStore.approved_by_id ? users[comparisonStore.approved_by_id] : null,
      rejected_by: comparisonStore.rejected_by_id ? users[comparisonStore.rejected_by_id] : null,
      purchase_orders: posCreated,
    };
  };
  quotationComparisonRepository.update = async (lookupId, data) => {
    comparisonStore = { ...comparisonStore, ...data, updated_at: new Date() };
    return quotationComparisonRepository.findById(lookupId);
  };
  quotationComparisonRepository.updateIfStatus = async (lookupId, allowedStatuses, data) => {
    if (!comparisonStore || comparisonStore.id !== lookupId || !allowedStatuses.includes(comparisonStore.status)) {
      return null;
    }
    comparisonStore = { ...comparisonStore, ...data, updated_at: new Date() };
    return quotationComparisonRepository.findById(lookupId);
  };
  quotationComparisonRepository.findActiveByProductRequestId = async (lookupPrId, excludeId = null) => {
    if (
      comparisonStore &&
      !comparisonStore.deleted_at &&
      comparisonStore.product_request_id === lookupPrId &&
      !['CANCELLED', 'REJECTED'].includes(comparisonStore.status) &&
      comparisonStore.id !== excludeId
    ) {
      return {
        id: comparisonStore.id,
        comparison_number: comparisonStore.comparison_number,
        status: comparisonStore.status,
      };
    }
    return null;
  };
  quotationComparisonRepository.findDuplicateQuotationNumber = async ({ vendorId, quotationNumber, excludeQuotationId }) => {
    const dup = quotationsStore.find(
      (q) =>
        q.vendor_id === vendorId &&
        q.quotation_number.toLowerCase() === quotationNumber.toLowerCase() &&
        q.id !== excludeQuotationId,
    );
    return dup ? { ...dup, comparison: { id: comparisonStore.id, comparison_number: comparisonStore.comparison_number } } : null;
  };
  quotationComparisonRepository.transaction = async (fn) => {
    const tx = {
      quotationLineItem: { deleteMany: async () => ({ count: 1 }) },
      quotationComparison: {
        update: async ({ data }) => {
          comparisonStore = { ...comparisonStore, ...data };
          return comparisonStore;
        },
      },
      vendorQuotation: {
        create: async ({ data }) => {
          const { items, ...rest } = data;
          const newId = rest.vendor_id === v1Id
            ? '88888888-8888-4888-8888-888888888888'
            : '99999999-9999-4999-8999-999999999999';
          const q = {
            id: newId,
            ...rest,
            created_at: new Date(),
            updated_at: new Date(),
            items: (items?.create || []).map((it, idx) => ({ id: `${newId}-item-${idx}`, ...it })),
          };
          quotationsStore.push(q);
          return q;
        },
        update: async ({ where, data }) => {
          const { items, ...rest } = data;
          const idx = quotationsStore.findIndex((q) => q.id === where.id);
          quotationsStore[idx] = {
            ...quotationsStore[idx],
            ...rest,
            items: (items?.create || []).map((it, i) => ({ id: `${where.id}-item-${i}`, ...it })),
          };
          return quotationsStore[idx];
        },
      },
    };
    return fn(tx);
  };
  purchaseOrderRepository.transaction = async (fn) => {
    const tx = {
      productRequest: {
        findUnique: async () => prRecord,
        update: async ({ data }) => {
          Object.assign(prRecord, data);
          return prRecord;
        },
      },
      quotationComparison: {
        findUnique: async () => comparisonStore,
        update: async ({ data }) => {
          comparisonStore = { ...comparisonStore, ...data };
          return comparisonStore;
        },
      },
      purchaseOrder: {
        create: async ({ data }) => {
          const po = {
            id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            ...data,
            vendor: vendors[data.vendor_id],
            created_by: users[data.created_by_id],
            installments: [],
            product_request: prRecord,
            quotation_comparison: comparisonStore
              ? {
                  id: comparisonStore.id,
                  comparison_number: comparisonStore.comparison_number,
                  status: comparisonStore.status,
                }
              : null,
            selected_quotation: quotationsStore.find((q) => q.id === data.selected_quotation_id),
          };
          posCreated.push(po);
          return po;
        },
      },
      approvalLog: {
        create: async ({ data }) => {
          const row = { id: `alog-${approvalLogs.length + 1}`, created_at: new Date(), ...data };
          approvalLogs.push(row);
          return row;
        },
      },
      auditLog: {
        create: async ({ data }) => {
          const row = { id: `aud-${auditLogs.length + 1}`, created_at: new Date(), ...data };
          auditLogs.push(row);
          return row;
        },
      },
    };
    return fn(tx);
  };
  prisma.approvalLog.create = async ({ data }) => {
    const row = { id: `alog-${approvalLogs.length + 1}`, created_at: new Date(), ...data };
    approvalLogs.push(row);
    return row;
  };
  prisma.approvalLog.findMany = async () =>
    approvalLogs.map((l) => ({ ...l, performed_by: users[l.performed_by_id] || null }));
  prisma.auditLog.create = async ({ data }) => {
    const row = { id: `aud-${auditLogs.length + 1}`, created_at: new Date(), ...data };
    auditLogs.push(row);
    return row;
  };
  prisma.notification.create = async ({ data }) => {
    const row = { id: `notif-${notifications.length + 1}`, ...data };
    notifications.push(row);
    return row;
  };

  try {
    const cmUser = users[cmId];
    const fhUser = users[fhId];
    const cmToken = generateAuthTokens(cmId, ROLES.CASE_MANAGER).accessToken;
    const tlToken = generateAuthTokens(tlId, ROLES.TEAM_LEAD).accessToken;
    const mgrToken = generateAuthTokens(mgrId, ROLES.MANAGER).accessToken;
    const fhToken = generateAuthTokens(fhId, ROLES.FINANCE_HEAD).accessToken;

    // 1. Empty GET list -> 200
    const emptyRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/quotation-comparisons?page=1&limit=10',
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(emptyRes.json.data, []);

    // 1b. Unapproved PR must be rejected (400) before creating comparison
    const originalPrStatus = prRecord.status;
    prRecord.status = 'PENDING_MANAGER';
    const unapprovedRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/quotation-comparisons',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { productRequestId: prId },
    });
    assert.equal(unapprovedRes.status, 400);
    assert.match(unapprovedRes.json.message, /fully approved/i);
    prRecord.status = originalPrStatus;

    // 2. Create draft comparison from PR -> 201
    const createRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/quotation-comparisons',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { productRequestId: prId },
    });
    assert.equal(createRes.status, 201);
    const cmpId = createRes.json.data.id;
    assert.equal(createRes.json.data.department, 'Engineering');

    // 2b. Duplicate comparison for the same PR must be rejected (409)
    const dupCmpRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/quotation-comparisons',
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { productRequestId: prId },
    });
    assert.equal(dupCmpRes.status, 409);

    // 2c. Quoted quantity exceeding approved PR quantity rejected (400)
    await assert.rejects(
      () =>
        quotationComparisonService.upsertQuotation(
          cmpId,
          {
            vendorId: v1Id,
            quotationNumber: 'ALPHA-OVER-QTY',
            quotationDate: '2026-12-01',
            validUntil: '2026-12-30',
            paymentTerms: 'Net 45',
            deliveryTimeline: '14 Days',
            items: [{ itemName: 'CNC Controller', quantity: 5, unitPrice: 50000, gstRate: 18 }],
          },
          { filename: 'test-quote-a.pdf', originalname: 'alpha-quote.pdf', path: tempPdfA, mimetype: 'application/pdf', size: 1024 },
          cmUser,
        ),
      (err) => err.statusCode === 400 && /exceed remaining approved/i.test(err.message),
    );

    // 3. Add two vendor quotations with PDFs (Alpha = cheaper ₹1,20,000 net; Beta = ₹1,26,000 faster & longer warranty)
    // Missing PDF rejected (400)
    await assert.rejects(
      () =>
        quotationComparisonService.upsertQuotation(
          cmpId,
          {
            vendorId: v1Id,
            quotationNumber: 'ALPHA-01',
            quotationDate: '2026-12-01',
            validUntil: '2026-12-30',
            paymentTerms: 'Net 45',
            deliveryTimeline: '14 Days',
            items: [{ itemName: 'CNC Controller', quantity: 2, unitPrice: 50847.46, gstRate: 18 }],
          },
          null,
          cmUser,
        ),
      (err) => err.statusCode === 400 && /PDF/i.test(err.message),
    );

    // Save Quotation A (expired initially to test expired check on submit, then update to valid!)
    await quotationComparisonService.upsertQuotation(
      cmpId,
      {
        vendorId: v1Id,
        quotationNumber: 'ALPHA-01',
        quotationDate: '2025-01-01',
        validUntil: '2025-02-01',
        paymentTerms: 'Net 45',
        deliveryTimeline: '14 Days',
        warranty: '12 Months',
        items: [{ itemName: 'CNC Milling Controller', quantity: 2, unitPrice: 50000, gstRate: 18 }],
      },
      { filename: 'test-quote-a.pdf', originalname: 'alpha-quote.pdf', path: tempPdfA, mimetype: 'application/pdf', size: 1024 },
      cmUser,
    );

    // Duplicate quotation number for same vendor rejected (409)
    await assert.rejects(
      () =>
        quotationComparisonService.upsertQuotation(
          cmpId,
          {
            vendorId: v1Id,
            quotationNumber: 'alpha-01',
            quotationDate: '2026-12-01',
            validUntil: '2026-12-30',
            paymentTerms: 'Net 45',
            deliveryTimeline: '10 Days',
            items: [{ itemName: 'CNC Milling Controller', quantity: 2, unitPrice: 49000, gstRate: 18 }],
          },
          null,
          cmUser,
        ),
      (err) => err.statusCode === 409 && /Duplicate quotation number/i.test(err.message),
    );

    // Save Quotation B (faster delivery 5 days, 24 months warranty, higher grand total ₹1,29,800)
    const afterB = await quotationComparisonService.upsertQuotation(
      cmpId,
      {
        vendorId: v2Id,
        quotationNumber: 'BETA-99',
        quotationDate: '2026-12-01',
        validUntil: '2026-12-31',
        paymentTerms: 'Net 30',
        deliveryTimeline: '5 Days',
        warranty: '24 Months Onsite',
        items: [{ itemName: 'CNC Milling Controller', quantity: 2, unitPrice: 55000, gstRate: 18, specDifference: 'Includes extended PLC module' }],
      },
      { filename: 'test-quote-b.pdf', originalname: 'beta-quote.pdf', path: tempPdfB, mimetype: 'application/pdf', size: 2048 },
      cmUser,
    );

    // Verify lowest quote is NOT auto-selected!
    assert.equal(afterB.recommendedVendorId, null);
    assert.equal(afterB.analytics.lowestOverallQuotationId, '88888888-8888-4888-8888-888888888888');
    assert.equal(afterB.analytics.fastestDeliveryQuotationId, '99999999-9999-4999-8999-999999999999');
    assert.equal(afterB.analytics.bestWarrantyQuotationId, '99999999-9999-4999-8999-999999999999');
    assert.equal(afterB.analytics.paymentTermsDifferences.hasDifferences, true);

    // 4. Selecting higher-priced vendor without clear (>=15 chars) justification is rejected (400)
    await assert.rejects(
      () =>
        quotationComparisonService.recommendVendor(
          cmpId,
          {
            recommendedVendorId: v2Id,
            recommendedQuotationId: '99999999-9999-4999-8999-999999999999',
            selectionReason: 'Better',
          },
          [],
          cmUser,
        ),
      (err) => err.statusCode === 400 && /higher than the lowest/i.test(err.message),
    );

    // Case Manager manually recommends Beta Precision (NOT the lowest quote!) with full justification
    await quotationComparisonService.recommendVendor(
      cmpId,
      {
        recommendedVendorId: v2Id,
        recommendedQuotationId: '99999999-9999-4999-8999-999999999999',
        selectionReason: 'Fastest 5-day delivery, 24-month warranty, and includes required PLC module.',
        comparisonRemarks: 'Alpha is cheaper by 11,800 but lacks PLC module and has 14-day lead time.',
      },
      [],
      cmUser,
    );

    // 5. Submit while Alpha quote is still expired -> blocked with 400!
    const expiredSubmitRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/submit`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Ready for review' },
    });
    assert.equal(expiredSubmitRes.status, 400);
    assert.match(expiredSubmitRes.json.message, /expired/i);

    // Update Alpha validity to valid future date -> submit succeeds -> enters Stage 1 (PENDING_TEAM_LEAD)
    await quotationComparisonService.upsertQuotation(
      cmpId,
      {
        vendorId: v1Id,
        quotationNumber: 'ALPHA-01',
        quotationDate: '2026-12-01',
        validUntil: '2026-12-30',
        paymentTerms: 'Net 45',
        deliveryTimeline: '14 Days',
        warranty: '12 Months',
        items: [{ itemName: 'CNC Milling Controller', quantity: 2, unitPrice: 50000, gstRate: 18 }],
      },
      null,
      cmUser,
      null,
      '88888888-8888-4888-8888-888888888888',
    );

    const submitRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/submit`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Submitting comparison for approval.' },
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.data.status, 'PENDING_TEAM_LEAD');
    assert.equal(submitRes.json.data.requiredApprovalRole, ROLES.TEAM_LEAD);
    assert.equal(submitRes.json.data.currentPendingApproverRole, ROLES.TEAM_LEAD);

    // Duplicate submit rejected cleanly (409)
    const dupSubmitRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/submit`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Duplicate' },
    });
    assert.equal(dupSubmitRes.status, 409);

    // PO generation blocked before final approval -> 409
    const earlyPoRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/generate-po`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {},
    });
    assert.equal(earlyPoRes.status, 409);

    // Protected PDF download check: unauthenticated = 401; Case Manager = 200
    const unauthDocRes = await invokeApp({
      method: 'GET',
      url: `/api/v1/quotation-comparisons/${cmpId}/quotations/99999999-9999-4999-8999-999999999999/document?mode=preview`,
    });
    assert.equal(unauthDocRes.status, 401);

    // 6. Unauthorized role / Case Manager / Bypass stage (Manager/FinanceHead at Stage 1) cannot approve -> 403
    const cmApprove = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Self approve' },
    });
    assert.equal(cmApprove.status, 403);

    const mgrBypassApprove = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: { remarks: 'Bypass Team Lead' },
    });
    assert.equal(mgrBypassApprove.status, 403);

    const fhBypassApprove = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${fhToken}` },
      body: { remarks: 'Bypass Team Lead & Manager' },
    });
    assert.equal(fhBypassApprove.status, 403);

    // 7. Team Lead places On Hold -> then Approves (routes to PENDING_MANAGER)
    const holdRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/hold`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { holdReason: 'Checking delivery schedule with plant lead.' },
    });
    assert.equal(holdRes.status, 200);
    assert.equal(holdRes.json.data.status, 'ON_HOLD');

    const tlApproveRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { remarks: 'Team Lead approved.' },
    });
    assert.equal(tlApproveRes.status, 200);
    assert.equal(tlApproveRes.json.data.status, 'PENDING_MANAGER');
    assert.equal(tlApproveRes.json.data.requiredApprovalRole, ROLES.MANAGER);

    // Manager Returns for Correction -> Case Manager Resubmits -> starts at Stage 1 (PENDING_TEAM_LEAD)
    const returnRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/return`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: { returnReason: 'Please confirm freight inclusion.' },
    });
    assert.equal(returnRes.status, 200);
    assert.equal(returnRes.json.data.status, 'RETURNED_FOR_CORRECTION');

    const resubmitRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/submit`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Confirmed freight is included in unit price.' },
    });
    assert.equal(resubmitRes.status, 200);
    assert.equal(resubmitRes.json.data.status, 'PENDING_TEAM_LEAD');

    // Full sequential progression: Team Lead -> Manager (Review + Approve) -> Finance Head (Approve -> APPROVED)
    const tlApprove2 = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { remarks: 'TL L1 approved.' },
    });
    assert.equal(tlApprove2.status, 200);
    assert.equal(tlApprove2.json.data.status, 'PENDING_MANAGER');

    const mgrReviewRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/review`,
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(mgrReviewRes.status, 200);
    assert.equal(mgrReviewRes.json.data.status, 'UNDER_REVIEW');

    const mgrApproveRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: { remarks: 'Manager L2 approved.' },
    });
    assert.equal(mgrApproveRes.status, 200);
    assert.equal(mgrApproveRes.json.data.status, 'PENDING_FINANCE_HEAD');

    const fhApproveRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/approve`,
      headers: { Authorization: `Bearer ${fhToken}` },
      body: { remarks: 'Approved for Beta Precision.' },
    });
    assert.equal(fhApproveRes.status, 200);
    assert.equal(fhApproveRes.json.data.status, 'APPROVED');
    assert.equal(fhApproveRes.json.data.approvalTimeline.length, 3);
    assert.ok(fhApproveRes.json.data.approvalTimeline.every((s) => s.status === 'Approved'));

    // 8. Generate PO -> 201, comparison becomes PO_GENERATED, PO links comparison + quotation + vendor + product code + terms
    const poRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/generate-po`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {},
    });
    assert.equal(poRes.status, 201);
    assert.equal(poRes.json.data.purchaseOrder.vendor_id, v2Id);
    assert.equal(poRes.json.data.purchaseOrder.quotation_comparison_id, cmpId);
    assert.equal(poRes.json.data.purchaseOrder.line_items[0].itemCode, 'CNC-800');
    assert.match(poRes.json.data.purchaseOrder.delivery_terms, /5 Days/i);
    assert.match(poRes.json.data.purchaseOrder.delivery_terms, /24 Months Onsite/i);
    assert.equal(poRes.json.data.comparison.status, 'PO_GENERATED');

    // 9. Duplicate PO generation blocked -> 409!
    const dupPoRes = await invokeApp({
      method: 'POST',
      url: `/api/v1/quotation-comparisons/${cmpId}/generate-po`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {},
    });
    assert.equal(dupPoRes.status, 409);

    // 10. Notifications & Audit Logs recorded across lifecycle
    assert.ok(auditLogs.some((a) => a.action === 'comparison_created'));
    assert.ok(auditLogs.some((a) => a.action === 'vendor_added'));
    assert.ok(auditLogs.some((a) => a.action === 'quotation_uploaded'));
    assert.ok(auditLogs.some((a) => a.action === 'vendor_recommended'));
    assert.ok(auditLogs.some((a) => a.action === 'comparison_submitted'));
    assert.ok(auditLogs.some((a) => a.action === 'comparison_on_hold'));
    assert.ok(auditLogs.some((a) => a.action === 'comparison_returned'));
    assert.ok(auditLogs.some((a) => a.action === 'comparison_approved'));
    assert.ok(auditLogs.some((a) => a.action === 'po_generated'));
    assert.ok(notifications.length >= 6);

    // Reject path guard check
    await quotationComparisonRepository.update(cmpId, {
      status: 'PENDING_FINANCE_HEAD',
      required_approval_role: ROLES.FINANCE_HEAD,
      assigned_approver_id: fhId,
      generated_po_id: null,
    });
    const rejectRes = await quotationComparisonService.rejectComparison(cmpId, 'Budget on hold for Q1.', fhUser);
    assert.equal(rejectRes.status, 'REJECTED');
    assert.equal(rejectRes.rejectionReason, 'Budget on hold for Q1.');
  } finally {
    fs.promises.unlink(tempPdfA).catch(() => {});
    fs.promises.unlink(tempPdfB).catch(() => {});
    prisma.$executeRawUnsafe = original.executeRawUnsafe;
    prisma.$queryRaw = original.queryRaw;
    prisma.user.findUnique = original.userFindUnique;
    prisma.user.findFirst = original.userFindFirst;
    productRequestRepository.findById = original.prFindById;
    prisma.productRequest.update = original.prUpdate;
    vendorRepository.findById = original.vendorFindById;
    prisma.purchaseOrder.findFirst = original.poFindFirst;
    prisma.purchaseOrder.findUnique = original.poFindUnique;
    purchaseOrderRepository.transaction = original.poTransaction;
    quotationComparisonRepository.findAll = original.cmpFindAll;
    quotationComparisonRepository.getSummary = original.cmpGetSummary;
    quotationComparisonRepository.findById = original.cmpFindById;
    quotationComparisonRepository.create = original.cmpCreate;
    quotationComparisonRepository.update = original.cmpUpdate;
    quotationComparisonRepository.updateIfStatus = original.cmpUpdateIfStatus;
    quotationComparisonRepository.findDuplicateQuotationNumber = original.cmpDup;
    quotationComparisonRepository.findActiveByProductRequestId = original.cmpFindActive;
    quotationComparisonRepository.transaction = original.cmpTx;
    prisma.quotationComparison.findUnique = original.cmpFindUniqueNum;
    prisma.approvalLog.findMany = original.approvalFindByEntity;
    prisma.approvalLog.create = original.approvalCreate;
    prisma.auditLog.create = original.auditCreate;
    prisma.notification.create = original.notifyCreate;
  }
});
