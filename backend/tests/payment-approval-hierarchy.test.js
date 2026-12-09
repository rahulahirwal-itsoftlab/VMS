import test from 'node:test';
import assert from 'node:assert/strict';

const {
  TEAM_LEAD_PAYMENT_APPROVAL_MAX,
  FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD,
  getRequiredPaymentApprovalRole,
  requiresFinanceHeadApproval,
  paymentWhereForApprovalRole,
} = await import('../src/modules/payments/payment.service.js');
const {
  INVOICE_APPROVAL_LIMITS,
  getRequiredInvoiceApprovalRole,
} = await import('../src/utils/approval-helper.js');
const { compareThreeWayDocuments } = await import(
  '../src/modules/three-way-matching/matching.utils.js'
);
const { default: paymentApprovalService } = await import(
  '../src/modules/payment-approvals/payment-approval.service.js'
);
const { default: prisma } = await import('../src/config/prisma.js');
const { ROLES } = await import('../src/zodSchema/index.js');

test('Amount-based payment approval hierarchy enforces Team Lead (<=10k), Manager (>10k..<=100k), Finance Head (>100k)', () => {
  assert.equal(TEAM_LEAD_PAYMENT_APPROVAL_MAX, 10000);
  assert.equal(FINANCE_HEAD_PAYMENT_APPROVAL_THRESHOLD, 100000);
  assert.equal(INVOICE_APPROVAL_LIMITS.TEAM_LEAD_MAX, 10000);
  assert.equal(INVOICE_APPROVAL_LIMITS.FINANCE_HEAD_MIN, 100000);

  // Team Lead tier
  assert.equal(getRequiredPaymentApprovalRole(53, 'INR'), ROLES.TEAM_LEAD);
  assert.equal(getRequiredPaymentApprovalRole(8000, 'INR'), ROLES.TEAM_LEAD);
  assert.equal(getRequiredPaymentApprovalRole(10000, 'INR'), ROLES.TEAM_LEAD);
  assert.equal(getRequiredInvoiceApprovalRole(10000), ROLES.TEAM_LEAD);

  // Manager tier (> 10,000 up to 1,00,000 inclusive)
  assert.equal(getRequiredPaymentApprovalRole(10001, 'INR'), ROLES.MANAGER);
  assert.equal(getRequiredPaymentApprovalRole(50000, 'INR'), ROLES.MANAGER);
  assert.equal(getRequiredPaymentApprovalRole(100000, 'INR'), ROLES.MANAGER);
  assert.equal(getRequiredInvoiceApprovalRole(50000), ROLES.MANAGER);
  assert.equal(getRequiredInvoiceApprovalRole(100000), ROLES.MANAGER);

  // Finance Head tier (> 1,00,000 or non-INR)
  assert.equal(getRequiredPaymentApprovalRole(100001, 'INR'), ROLES.FINANCE_HEAD);
  assert.equal(getRequiredPaymentApprovalRole(150000, 'INR'), ROLES.FINANCE_HEAD);
  assert.equal(getRequiredInvoiceApprovalRole(150000), ROLES.FINANCE_HEAD);
  assert.equal(getRequiredPaymentApprovalRole(5000, 'USD'), ROLES.FINANCE_HEAD);

  assert.equal(requiresFinanceHeadApproval(100000, 'INR'), false);
  assert.equal(requiresFinanceHeadApproval(100001, 'INR'), true);

  // Prisma where clauses align without overlap or gap at 1,00,000
  assert.deepEqual(paymentWhereForApprovalRole(ROLES.MANAGER), {
    currency: 'INR',
    amount: { gt: 10000, lte: 100000 },
  });
  assert.deepEqual(paymentWhereForApprovalRole(ROLES.FINANCE_HEAD), {
    OR: [{ currency: { not: 'INR' } }, { amount: { gt: 100000 } }],
  });
});

test('getApprovalConfig exposes accurate dynamic tiers without hardcoded boundary off-by-one', () => {
  const cfg = paymentApprovalService.getApprovalConfig();
  assert.equal(cfg.currency, 'INR');
  assert.equal(cfg.teamLeadMax, 10000);
  assert.equal(cfg.managerMax, 100000);
  assert.equal(cfg.financeHeadAbove, 100000);
  assert.equal(cfg.tiers.length, 3);
  assert.equal(cfg.tiers[0].role, ROLES.TEAM_LEAD);
  assert.equal(cfg.tiers[1].role, ROLES.MANAGER);
  assert.equal(cfg.tiers[1].maxAmount, 100000);
  assert.equal(cfg.tiers[2].role, ROLES.FINANCE_HEAD);
});

test('Three-Way Matching marks optional missing Delivery Challan as UNAVAILABLE rather than MATCHED, and blocks empty items / failed inventory posting', () => {
  const po = {
    id: 'po-1',
    po_number: 'PO-TEST-1',
    vendor_id: 'v-1',
    vendor: { vendor_code: 'V-1' },
    amount: 1180,
    gst_amount: 180,
    tax_summary: { subtotal: 1000, gstAmount: 180 },
    line_items: [
      { itemCode: 'ITM-1', itemName: 'Table', quantity: 2, unitPrice: 500, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
    ],
  };
  const grn = {
    id: 'grn-1',
    grn_number: 'GRN-TEST-1',
    vendor_id: 'v-1',
    vendor_code: 'V-1',
    status: 'ACCEPTED',
    warehouse_id: 'wh-1',
    warehouse: { name: 'Main Warehouse' },
    inventory_posting_status: 'POSTED',
    total_amount: 1180,
    gst_amount: 180,
    line_items: [
      { itemCode: 'ITM-1', itemName: 'Table', receivedQuantity: 2, acceptedQuantity: 2, rejectedQuantity: 0, damagedQuantity: 0, unitPrice: 500, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
    ],
  };
  const invoice = {
    id: 'inv-1',
    invoice_number: 'INV-TEST-1',
    purchase_order_id: 'po-1',
    vendor_id: 'v-1',
    vendor: { vendor_code: 'V-1' },
    amount: 1180,
    invoice_total: 1180,
    tax_summary: { subtotal: 1000, gstAmount: 180 },
    line_items: [
      { itemCode: 'ITM-1', itemName: 'Table', quantity: 2, unitPrice: 500, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 },
    ],
  };

  // Optional missing DC -> deliveryChallanMatch = UNAVAILABLE, overall PO+GRN+Invoice = MATCHED
  const noDcResult = compareThreeWayDocuments({
    invoice,
    purchaseOrder: po,
    grn,
    deliveryChallan: null,
    options: { allowWithoutDeliveryChallan: true },
  });
  assert.equal(noDcResult.matching.deliveryChallanMatch.status, 'UNAVAILABLE');
  assert.equal(noDcResult.status, 'MATCHED');
  assert.equal(noDcResult.snapshots.goodsReceiptNote.warehouseName, 'Main Warehouse');
  assert.equal(noDcResult.snapshots.goodsReceiptNote.inventoryPostingStatus, 'POSTED');

  // Empty invoice items -> MISMATCH (never silently matched)
  const emptyInvResult = compareThreeWayDocuments({
    invoice: { ...invoice, line_items: [], items: [] },
    purchaseOrder: po,
    grn,
    options: { allowWithoutDeliveryChallan: true },
  });
  assert.notEqual(emptyInvResult.status, 'MATCHED');

  // Failed GRN inventory posting -> cannot mark fully matched
  const failedPostingResult = compareThreeWayDocuments({
    invoice,
    purchaseOrder: po,
    grn: { ...grn, inventory_posting_status: 'FAILED' },
    options: { allowWithoutDeliveryChallan: true },
  });
  assert.notEqual(failedPostingResult.status, 'MATCHED');
});

test('holdPaymentApproval transitions PENDING -> ON_HOLD -> APPROVED and rejects unauthorized roles', async (t) => {
  const orig = {
    findUnique: prisma.paymentApproval.findUnique,
    tx: prisma.$transaction,
    findFirstPA: prisma.paymentApproval.findFirst,
  };
  t.after(() => {
    prisma.paymentApproval.findUnique = orig.findUnique;
    prisma.$transaction = orig.tx;
    prisma.paymentApproval.findFirst = orig.findFirstPA;
  });

  const store = {
    approval: {
      id: 'pa-hold-1',
      payment_id: null,
      invoice_id: 'inv-hold-1',
      purchase_order_id: 'po-hold-1',
      vendor_id: 'v-1',
      three_way_match_id: 'm-1',
      amount: 50000,
      currency: 'INR',
      approval_level: 1,
      required_role: ROLES.MANAGER,
      approver_id: 'u-mgr',
      status: 'PENDING',
      requested_by_id: 'u-fh',
      invoice: {
        id: 'inv-hold-1',
        invoice_number: 'INV-HOLD-1',
        amount: 50000,
        invoice_total: 50000,
        paid_amount: 0,
        status: 'PENDING_PAYMENT',
        created_by_id: 'u-cm',
        vendor: { name: 'Vendor Test' },
      },
      purchase_order: { po_number: 'PO-HOLD-1', amount: 50000 },
      vendor: { name: 'Vendor Test', vendor_code: 'VT-1' },
      three_way_match: { status: 'MATCHED', match_percentage: 100 },
      approver: { id: 'u-mgr', role: ROLES.MANAGER, first_name: 'Ops', last_name: 'Manager', email: 'mgr@vms.test' },
      history: [],
    },
    audits: [],
    histories: [],
  };

  prisma.paymentApproval.findUnique = async () => store.approval;
  prisma.$transaction = async (fn) =>
    fn({
      paymentApproval: {
        update: async ({ data }) => {
          store.approval = { ...store.approval, ...data };
          return store.approval;
        },
      },
      invoice: {
        update: async ({ data }) => {
          store.approval.invoice = { ...store.approval.invoice, ...data };
          return store.approval.invoice;
        },
      },
      auditLog: {
        create: async ({ data }) => {
          store.audits.push(data);
          return data;
        },
      },
      paymentApprovalHistory: {
        create: async ({ data }) => {
          store.histories.push(data);
          return data;
        },
      },
    });

  // Wrong role (TEAM_LEAD trying to hold MANAGER approval) -> 403
  await assert.rejects(
    () =>
      paymentApprovalService.holdPaymentApproval(
        'pa-hold-1',
        { id: 'u-tl', role: ROLES.TEAM_LEAD },
        'Hold check',
      ),
    (err) => err.statusCode === 403,
  );

  // Authorized MANAGER holds PENDING -> ON_HOLD
  const held = await paymentApprovalService.holdPaymentApproval(
    'pa-hold-1',
    { id: 'u-mgr', role: ROLES.MANAGER, first_name: 'Ops', last_name: 'Manager' },
    'Awaiting site confirmation',
  );
  assert.equal(held.status, 'ON_HOLD');
  assert.equal(store.approval.invoice.status, 'ON_HOLD');
  assert.equal(store.audits.at(-1).action, 'payment_approval_held');
  assert.equal(store.histories.at(-1).action, 'ON_HOLD');

  // Team Lead cannot approve ON_HOLD Manager item -> 403
  await assert.rejects(
    () =>
      paymentApprovalService.approvePaymentApproval(
        'pa-hold-1',
        { id: 'u-tl', role: ROLES.TEAM_LEAD },
        'Trying unauthorized approve',
      ),
    (err) => err.statusCode === 403,
  );

  // MANAGER approves ON_HOLD -> APPROVED
  const approved = await paymentApprovalService.approvePaymentApproval(
    'pa-hold-1',
    { id: 'u-mgr', role: ROLES.MANAGER, first_name: 'Ops', last_name: 'Manager' },
    'Confirmed and approved',
  );
  assert.equal(approved.status, 'APPROVED');
  assert.equal(store.approval.invoice.status, 'APPROVED');
  assert.equal(store.audits.at(-1).from_status, 'ON_HOLD');
  assert.equal(store.audits.at(-1).to_status, 'APPROVED');
});
