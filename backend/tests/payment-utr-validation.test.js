import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';

const { default: app } = await import('../src/app.js');
const { default: prisma } = await import('../src/config/prisma.js');
const { generateAuthTokens } = await import('../src/utils/jwt.js');
const { ROLES } = await import('../src/zodSchema/index.js');
const {
  validateTransactionReference,
  assertValidTransactionReference,
  assertNoDuplicateTransactionReference,
} = await import('../src/modules/payments/payment-utr.utils.js');

const USERS = {
  FH: {
    id: 'a0000000-0000-4000-8000-000000000001',
    email: 'fh@vms.test',
    role: ROLES.FINANCE_HEAD,
    first_name: 'Finance',
    last_name: 'Head',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
  TL: {
    id: 'a0000000-0000-4000-8000-000000000002',
    email: 'tl@vms.test',
    role: ROLES.TEAM_LEAD,
    first_name: 'Team',
    last_name: 'Lead',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  },
};

const tokenFor = (u) => generateAuthTokens(u.id, u.role).accessToken;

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
      try {
        json = str ? JSON.parse(str) : null;
      } catch {}
      resolve({ status: res.statusCode, body: json });
      return origEnd(c, e, cb);
    };
    app.handle(req, res, reject);
    if (raw) req.push(raw);
    req.push(null);
  });

describe('Payment UTR / Transaction Reference Validation & Approval Separation', () => {
  const restores = [];
  const stub = (obj, key, fn) => {
    const orig = obj[key];
    obj[key] = fn;
    restores.push(() => {
      obj[key] = orig;
    });
  };

  afterEach(() => {
    while (restores.length) restores.pop()();
  });

  it('validates real-world UTR formats per payment method without requiring a hardcoded prefix', () => {
    // Valid references across methods
    assert.equal(validateTransactionReference('412345678901', 'UPI').valid, true);
    assert.equal(validateTransactionReference('UPI20261209001', 'UPI').valid, true);
    assert.equal(validateTransactionReference('SBINH26343123456', 'NEFT').valid, true);
    assert.equal(validateTransactionReference('HDFCR52026120912345678', 'RTGS').valid, true);
    assert.equal(validateTransactionReference('987654321012', 'IMPS').valid, true);
    assert.equal(validateTransactionReference('654321', 'CHEQUE').valid, true);
    assert.equal(validateTransactionReference('CHQ/2026/0045', 'CHEQUE').valid, true);

    // Invalid: missing, whitespace, too short, placeholder, symbols, no digits
    assert.equal(validateTransactionReference('', 'UPI').code, 'MISSING_UTR');
    assert.equal(validateTransactionReference('   ', 'NEFT').code, 'MISSING_UTR');
    assert.equal(validateTransactionReference('4123 4567 8901', 'UPI').code, 'INVALID_UTR_FORMAT');
    assert.equal(validateTransactionReference('12345', 'UPI').code, 'INVALID_UTR_LENGTH');
    assert.equal(validateTransactionReference('000000000000', 'UPI').code, 'INVALID_UTR_FORMAT');
    assert.equal(validateTransactionReference('TEST', 'NEFT').code, 'INVALID_UTR_FORMAT');
    assert.equal(validateTransactionReference('TESTREFERENCE', 'NEFT').code, 'INVALID_UTR_FORMAT');
    assert.equal(validateTransactionReference('UTR#12345678', 'UPI').code, 'INVALID_UTR_FORMAT');

    assert.throws(
      () => assertValidTransactionReference('12345', 'UPI'),
      (err) => err.statusCode === 400 && /UPI/i.test(err.message),
    );
  });

  it('detects duplicate active/completed UTRs case-insensitively across payment records', async () => {
    const fakeClient = {
      payment: {
        findFirst: async ({ where }) => {
          assert.equal(where.provider_transaction_id.equals, '412345678901');
          assert.equal(where.provider_transaction_id.mode, 'insensitive');
          return {
            id: 'p-existing',
            payment_number: 'PAY-EXIST-1',
            status: 'SUCCESS',
            payment_method: 'UPI',
          };
        },
      },
    };

    await assert.rejects(
      () => assertNoDuplicateTransactionReference(fakeClient, '412345678901', 'p-other'),
      (err) => err.statusCode === 409 && /Duplicate.*PAY-EXIST-1/i.test(err.message),
    );
  });

  it('keeps Payment Approval separate from Execution, validates UTR, blocks duplicates/amount mismatches, and avoids fake UPI confirmation', async () => {
    const PAY_ID = 'b0000000-0000-4000-8000-000000000001';
    const INV_ID = 'c0000000-0000-4000-8000-000000000001';
    const VEN_ID = 'd0000000-0000-4000-8000-000000000001';
    const PO_ID = 'e0000000-0000-4000-8000-000000000001';

    const state = {
      payments: [
        {
          id: PAY_ID,
          payment_number: 'PAY-ISO-UPI-1',
          invoice_id: INV_ID,
          vendor_id: VEN_ID,
          purchase_order_id: PO_ID,
          amount: 5000,
          currency: 'INR',
          payment_method: 'UPI',
          payment_provider: 'MANUAL',
          status: 'PENDING',
          approval_status: 'PENDING',
          provider_transaction_id: null,
          gateway_status: null,
          response_message: null,
          remarks: 'Initial request',
          created_at: new Date(),
          updated_at: new Date(),
          vendor: {
            id: VEN_ID,
            name: 'Valid Vendor',
            vendor_code: 'VV-01',
            bank_name: 'SBI',
            account_holder: 'Valid Vendor',
            bank_account_no: '12345678901',
            ifsc_code: 'SBIN0000300',
            bank_branch: 'Main',
          },
          purchase_order: { id: PO_ID, po_number: 'PO-1', payment_type: 'ONE_TIME', installments: [], grns: [] },
          invoice: {
            id: INV_ID,
            invoice_number: 'INV-1',
            status: 'APPROVED',
            payment_status: 'UNPAID',
            three_way_match_status: 'MATCHED',
            invoice_total: 5000,
            amount: 5000,
            paid_amount: 0,
            remaining_amount: 5000,
            deleted_at: null,
          },
          created_by: USERS.FH,
          approved_by: null,
          processed_by: null,
        },
        {
          id: 'b0000000-0000-4000-8000-000000000099',
          payment_number: 'PAY-USED-UTR',
          status: 'SUCCESS',
          payment_method: 'UPI',
          provider_transaction_id: '998877665544',
        },
      ],
      audits: [],
      approvalLogs: [],
    };

    const hydratePayment = (p) => (p ? { ...p, transactions: [p] } : null);

    stub(prisma.user, 'findUnique', async ({ where }) =>
      Object.values(USERS).find((u) => u.id === where.id) || null,
    );
    stub(prisma.payment, 'findUnique', async ({ where }) =>
      hydratePayment(state.payments.find((p) => p.id === where.id)),
    );
    stub(prisma.payment, 'findFirst', async ({ where } = {}) => {
      return (
        state.payments.find((p) => {
          if (where?.id?.not && p.id === where.id.not) return false;
          if (where?.status?.notIn && where.status.notIn.includes(p.status)) return false;
          if (where?.provider_transaction_id?.equals) {
            return (
              String(p.provider_transaction_id || '').toLowerCase() ===
              String(where.provider_transaction_id.equals).toLowerCase()
            );
          }
          return true;
        }) || null
      );
    });
    stub(prisma.payment, 'findMany', async ({ where } = {}) =>
      state.payments.filter(
        (p) =>
          (!where?.invoice_id || p.invoice_id === where.invoice_id) &&
          (!where?.status || p.status === where.status),
      ),
    );
    stub(prisma.payment, 'update', async ({ where, data }) => {
      const idx = state.payments.findIndex((p) => p.id === where.id);
      state.payments[idx] = { ...state.payments[idx], ...data, updated_at: new Date() };
      return hydratePayment(state.payments[idx]);
    });
    stub(prisma.payment, 'updateMany', async ({ where, data }) => {
      let count = 0;
      state.payments = state.payments.map((p) => {
        const matches =
          (!where?.id || p.id === where.id) &&
          (!where?.status || p.status === where.status) &&
          (!where?.approval_status || p.approval_status === where.approval_status);
        if (matches) {
          count += 1;
          return { ...p, ...data, updated_at: new Date() };
        }
        return p;
      });
      return { count };
    });
    stub(prisma.invoice, 'findUnique', async ({ where }) =>
      state.payments[0].invoice.id === where.id ? state.payments[0].invoice : null,
    );
    stub(prisma.invoice, 'update', async ({ data }) => {
      state.payments[0].invoice = { ...state.payments[0].invoice, ...data };
      return state.payments[0].invoice;
    });
    stub(prisma.auditLog, 'create', async ({ data }) => {
      state.audits.push(data);
      return data;
    });
    stub(prisma.approvalLog, 'create', async ({ data }) => {
      state.approvalLogs.push(data);
      return data;
    });
    stub(prisma.notification, 'create', async ({ data }) => data);
    stub(prisma, '$transaction', async (fn) => fn(prisma));

    // 1. Missing UTR -> 400 with specific message
    const missingRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/payments/${PAY_ID}/approve`,
      user: USERS.FH,
      body: { remarks: 'Approving without UTR', referenceNo: '' },
    });
    assert.equal(missingRes.status, 400);
    assert.match(missingRes.body.message, /required/i);

    // 2. Invalid format UTR for UPI -> 400 with specific message
    const invalidRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/payments/${PAY_ID}/approve`,
      user: USERS.FH,
      body: { remarks: 'Short ref', referenceNo: '12345' },
    });
    assert.equal(invalidRes.status, 400);
    assert.match(invalidRes.body.message, /Invalid UPI/i);

    // 3. Duplicate UTR -> 409 with conflicting payment number
    const dupRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/payments/${PAY_ID}/approve`,
      user: USERS.FH,
      body: { remarks: 'Dup UTR', referenceNo: '998877665544' },
    });
    assert.equal(dupRes.status, 409);
    assert.match(dupRes.body.message, /PAY-USED-UTR/);

    // 4. Cannot execute before approval -> 400
    const prematureExec = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { remarks: 'Premature execute' },
    });
    assert.equal(prematureExec.status, 400);
    assert.match(prematureExec.body.message, /must be approved/i);

    // 5. Valid 12-digit UPI RRN/UTR -> Approves to INITIATED (NOT automatically SUCCESS/PAID, NOT falsely verified externally)
    const approveRes = await invoke({
      method: 'PATCH',
      url: `/api/v1/payments/${PAY_ID}/approve`,
      user: USERS.FH,
      body: { remarks: 'Verified invoice and UTR', referenceNo: '412345678901' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(state.payments[0].status, 'INITIATED');
    assert.equal(state.payments[0].approval_status, 'APPROVED');
    assert.equal(state.payments[0].gateway_status, 'NOT_VERIFIED');
    assert.equal(state.payments[0].provider_transaction_id, '412345678901');
    assert.equal(state.payments[0].invoice.payment_status, 'UNPAID');

    // 6. Unauthorized role (TEAM_LEAD) cannot execute payment settlement -> 403
    const tlExec = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.TL,
      body: { remarks: 'Unauthorized exec' },
    });
    assert.equal(tlExec.status, 403);

    // 7. Finance Head executes settlement -> SUCCESS, MANUAL_RECORDED, Invoice -> PAID
    const execRes = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { remarks: 'Manual UPI payout settled', confirmed: true },
    });
    assert.equal(execRes.status, 200);
    assert.equal(state.payments[0].status, 'SUCCESS');
    assert.equal(state.payments[0].gateway_status, 'MANUAL_RECORDED');
    assert.equal(state.payments[0].provider_transaction_id, '412345678901');
    assert.equal(state.payments[0].invoice.payment_status, 'PAID');
    assert.equal(state.payments[0].invoice.status, 'PAID');
  });

  it('prevents double approval on INITIATED+APPROVED installment payments, preserves status on failure, and supports partial/full installment settlement', async () => {
    const PAY_ID = 'b0000000-0000-4000-8000-000000000011';
    const INV_ID = 'c0000000-0000-4000-8000-000000000011';
    const VEN_ID = 'd0000000-0000-4000-8000-000000000011';
    const PO_ID = 'e0000000-0000-4000-8000-000000000011';
    const INST_1 = 'f0000000-0000-4000-8000-000000000001';
    const INST_2 = 'f0000000-0000-4000-8000-000000000002';

    const state = {
      installments: [
        { id: INST_1, purchase_order_id: PO_ID, installment_number: 1, amount: 25, paid_amount: 0, remaining_amount: 25, status: 'PENDING', paid_date: null },
        { id: INST_2, purchase_order_id: PO_ID, installment_number: 2, amount: 28, paid_amount: 0, remaining_amount: 28, status: 'PENDING', paid_date: null },
      ],
      invoice: {
        id: INV_ID,
        invoice_number: 'INV-INST-1',
        purchase_order_id: PO_ID,
        status: 'APPROVED',
        payment_status: 'UNPAID',
        three_way_match_status: 'MATCHED',
        invoice_total: 53,
        amount: 53,
        paid_amount: 0,
        remaining_amount: 53,
        deleted_at: null,
        purchase_order: { id: PO_ID, po_number: 'PO-INST-1', payment_type: 'INSTALLMENT' },
        vendor: { id: VEN_ID, name: 'Inst Vendor' },
      },
      payments: [],
      audits: [],
      approvalLogs: [],
    };

    state.payments.push({
      id: PAY_ID,
      payment_number: 'PAY-INST-INIT-1',
      invoice_id: INV_ID,
      vendor_id: VEN_ID,
      purchase_order_id: PO_ID,
      installment_id: INST_1,
      installment: state.installments[0],
      amount: 25,
      currency: 'INR',
      payment_method: 'UPI',
      payment_provider: 'MANUAL',
      status: 'INITIATED',
      approval_status: 'APPROVED',
      provider_transaction_id: '512345678901',
      gateway_status: 'NOT_VERIFIED',
      payment_gateway_response: null,
      remarks: 'Approved installment #1',
      created_at: new Date(),
      updated_at: new Date(),
      vendor: {
        id: VEN_ID,
        name: 'Inst Vendor',
        vendor_code: 'IV-01',
        bank_name: 'SBI',
        account_holder: 'Inst Vendor',
        bank_account_no: '12345678901',
        ifsc_code: 'SBIN0000300',
        bank_branch: 'Main',
      },
      purchase_order: {
        id: PO_ID,
        po_number: 'PO-INST-1',
        payment_type: 'INSTALLMENT',
        amount: 53,
        installments: state.installments,
        grns: [],
      },
      invoice: state.invoice,
      created_by: USERS.FH,
      approved_by: USERS.FH,
      processed_by: null,
    });

    stub(prisma.user, 'findUnique', async ({ where }) =>
      Object.values(USERS).find((u) => u.id === where.id) || null,
    );
    stub(prisma.payment, 'findMany', async ({ distinct, where } = {}) => {
      if (distinct?.includes('invoice_id')) {
        return [{ invoice_id: INV_ID, created_at: new Date() }];
      }
      return state.payments.filter((p) => (!where?.status || p.status === where.status));
    });
    stub(prisma.payment, 'findUnique', async ({ where }) => {
      const found = state.payments.find((p) => p.id === where.id);
      return found ? { ...found, installment: state.installments.find((i) => i.id === found.installment_id), transactions: state.payments } : null;
    });
    stub(prisma.payment, 'findFirst', async () => null);
    stub(prisma.payment, 'update', async ({ where, data }) => {
      const idx = state.payments.findIndex((p) => p.id === where.id);
      state.payments[idx] = { ...state.payments[idx], ...data, updated_at: new Date() };
      return { ...state.payments[idx], transactions: state.payments };
    });
    stub(prisma.payment, 'updateMany', async ({ where, data }) => {
      let count = 0;
      state.payments = state.payments.map((p) => {
        if ((!where?.id || p.id === where.id) && (!where?.status || p.status === where.status) && (!where?.approval_status || p.approval_status === where.approval_status)) {
          count += 1;
          return { ...p, ...data, updated_at: new Date() };
        }
        return p;
      });
      return { count };
    });
    stub(prisma.installment, 'findUnique', async ({ where }) =>
      state.installments.find((i) => i.id === where.id) || null,
    );
    stub(prisma.installment, 'findMany', async () => state.installments);
    stub(prisma.installment, 'update', async ({ where, data }) => {
      const idx = state.installments.findIndex((i) => i.id === where.id);
      state.installments[idx] = { ...state.installments[idx], ...data };
      return state.installments[idx];
    });
    stub(prisma.invoice, 'update', async ({ data }) => {
      Object.assign(state.invoice, data);
      return state.invoice;
    });
    stub(prisma.auditLog, 'create', async ({ data }) => {
      state.audits.push(data);
      return data;
    });
    stub(prisma.approvalLog, 'create', async ({ data }) => {
      state.approvalLogs.push(data);
      return data;
    });
    stub(prisma.notification, 'create', async ({ data }) => data);
    stub(prisma, '$transaction', async (fn) => fn(prisma));

    // 1. Consolidated listing preserves INITIATED + APPROVED + 25 (does NOT overwrite to PENDING / 53)
    const listRes = await invoke({ method: 'GET', url: '/api/v1/payments', user: USERS.FH });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.payments[0].currentStatus, 'INITIATED');
    assert.equal(listRes.body.payments[0].approvalStatus, 'APPROVED');
    assert.equal(listRes.body.payments[0].requestedAmount, 25);
    assert.equal(listRes.body.payments[0].totalAmount, 53);

    // 2. Second approval attempt is blocked cleanly
    const secondApprove = await invoke({
      method: 'PATCH',
      url: `/api/v1/payments/${PAY_ID}/approve`,
      user: USERS.FH,
      body: { remarks: 'Duplicate approve', referenceNo: '512345678901' },
    });
    assert.equal(secondApprove.status, 400);
    assert.match(secondApprove.body.message, /already approved/i);

    // 3. Cannot mark PAID without explicit confirmation
    const unconfirmedExec = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { referenceNo: '512345678901', confirmed: false },
    });
    assert.equal(unconfirmedExec.status, 400);
    assert.match(unconfirmedExec.body.message, /confirmation is required/i);

    // 4. Failed UPI attempt marks payment FAILED, keeps APPROVED status, leaves paid_amount at 0
    const failRes = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { outcome: 'FAILED', remarks: 'UPI bank server timeout' },
    });
    assert.equal(failRes.status, 200);
    assert.equal(state.payments[0].status, 'FAILED');
    assert.equal(state.payments[0].approval_status, 'APPROVED');
    assert.equal(state.invoice.paid_amount, 0);

    // 5. Retrying reopens FAILED -> INITIATED without auto-marking PAID
    const retryRes = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/retry`,
      user: USERS.FH,
    });
    assert.equal(retryRes.status, 200);
    assert.equal(state.payments[0].status, 'INITIATED');
    assert.equal(state.payments[0].approval_status, 'APPROVED');

    // 6. Rejects excess payment amount (> remaining balance / installment)
    const excessRes = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { referenceNo: '612345678901', amount: 30, confirmed: true },
    });
    assert.equal(excessRes.status, 400);
    assert.match(excessRes.body.message, /exceeds/i);

    // 7. Partial external UPI payment (₹15 of ₹25 installment) updates installment & invoice dynamically
    const partialRes = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: {
        referenceNo: '612345678901',
        amount: 15,
        paymentDate: '2026-12-08',
        confirmed: true,
        proofReference: 'UPI-Screenshot-01',
        remarks: 'Partial UPI settlement',
      },
    });
    assert.equal(partialRes.status, 200);
    assert.equal(state.payments[0].status, 'SUCCESS');
    assert.equal(state.payments[0].amount, 15);
    assert.equal(state.installments[0].status, 'PARTIALLY_PAID');
    assert.equal(state.installments[0].paid_amount, 15);
    assert.equal(state.installments[0].remaining_amount, 10);
    assert.equal(state.invoice.paid_amount, 15);
    assert.equal(state.invoice.remaining_amount, 38);
    assert.equal(state.invoice.payment_status, 'PARTIALLY_PAID');

    // 8. Duplicate execution of an already SUCCESS payment is blocked
    const dupExec = await invoke({
      method: 'POST',
      url: `/api/v1/payments/${PAY_ID}/execute`,
      user: USERS.FH,
      body: { referenceNo: '712345678901', confirmed: true },
    });
    assert.equal(dupExec.status, 400);
  });
});
