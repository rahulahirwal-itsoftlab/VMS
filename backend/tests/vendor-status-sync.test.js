import assert from 'node:assert/strict';
import test from 'node:test';

import prisma from '../src/config/prisma.js';
import { ROLES } from '../src/zodSchema/index.js';
import { VENDOR_REVIEW_ACTION, VENDOR_STATUS } from '../src/modules/vendors/vendor.constants.js';
import vendorService, { canTransitionVendorReviewStatus } from '../src/modules/vendors/vendor.service.js';
import vendorRepository from '../src/modules/vendors/vendor.repository.js';
import notificationService from '../src/modules/notifications/notification.service.js';

const cmUser = {
  id: 'cm-sync-1',
  email: 'cm@vms.test',
  role: ROLES.CASE_MANAGER,
  first_name: 'Case',
  last_name: 'Manager',
};

const fhUser = {
  id: 'fh-sync-1',
  email: 'fh@vms.test',
  role: ROLES.FINANCE_HEAD,
  first_name: 'Finance',
  last_name: 'Head',
};

const makeCompleteVendor = (overrides = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  vendor_code: 'VND-000100',
  name: 'Sync Check Suppliers',
  email: 'sync@supplier.test',
  phone: '9876543210',
  address: '100 Sync Road',
  tax_id: '29ABCDE1234F1Z5',
  gst_number: '29ABCDE1234F1Z5',
  pan_number: 'ABCDE1234F',
  category: 'Manufacturer',
  contact_person: 'Contact Person',
  bank_account_no: '123456789012',
  ifsc_code: 'HDFC0001234',
  payment_terms: 'Net 30',
  status: VENDOR_STATUS.PENDING,
  approval_status: 'PENDING_APPROVAL',
  is_active: false,
  deleted_at: null,
  created_by_id: cmUser.id,
  pending_changes: null,
  documents: [
    { id: 'd1', document_type: 'GST_CERTIFICATE', status: 'ACTIVE', deleted_at: null },
    { id: 'd2', document_type: 'PAN_CARD', status: 'ACTIVE', deleted_at: null },
    { id: 'd3', document_type: 'VENDOR_AGREEMENT', status: 'ACTIVE', deleted_at: null },
  ],
  ...overrides,
});

test('vendor transition state machine rejects invalid transitions and direct status overrides', async () => {
  assert.equal(canTransitionVendorReviewStatus(VENDOR_STATUS.REJECTED, VENDOR_STATUS.APPROVED), false);
  assert.equal(canTransitionVendorReviewStatus(VENDOR_STATUS.BLOCKED, VENDOR_STATUS.APPROVED), false);
  assert.equal(canTransitionVendorReviewStatus(VENDOR_STATUS.APPROVED, VENDOR_STATUS.APPROVED), false);

  const original = {
    findById: vendorRepository.findById,
    findFirstVendor: prisma.vendor.findFirst,
    updateVendor: prisma.vendor.update,
    approvalFindMany: prisma.approvalLog.findMany,
  };

  let currentVendor = makeCompleteVendor({
    status: VENDOR_STATUS.INACTIVE,
    approval_status: 'REJECTED',
    is_active: false,
    pending_changes: { payment_terms: 'Net 45' },
  });

  vendorRepository.findById = async () => currentVendor;
  prisma.vendor.findFirst = async () => null;
  prisma.vendor.update = async () => currentVendor;
  prisma.approvalLog.findMany = async () => [];

  try {
    // 1. Ordinary approve on a rejected vendor must fail with 409 even if pending_changes exists
    await assert.rejects(
      () => vendorService.changeVendorStatus(currentVendor.id, VENDOR_STATUS.APPROVED, fhUser, { remarks: 'Force approve' }),
      (err) => err.statusCode === 409,
    );

    // 2. PUT /vendors/:id status override on rejected vendor must fail with 409
    await assert.rejects(
      () => vendorService.updateVendor(currentVendor.id, { status: 'approved', name: 'Updated' }, fhUser),
      (err) => err.statusCode === 409,
    );

    // 3. On-hold vendor (BLOCKED + lastReviewAction='hold') cannot bypass return-to-pending via unblockVendor
    currentVendor = makeCompleteVendor({
      status: VENDOR_STATUS.BLOCKED,
      approval_status: 'BLOCKED',
    });
    prisma.approvalLog.findMany = async () => [{ entity_id: currentVendor.id, action: VENDOR_REVIEW_ACTION.HOLD }];
    await assert.rejects(
      () => vendorService.unblockVendor(currentVendor.id, fhUser, 'Skip return to pending'),
      (err) => err.statusCode === 409,
    );
  } finally {
    vendorRepository.findById = original.findById;
    prisma.vendor.findFirst = original.findFirstVendor;
    prisma.vendor.update = original.updateVendor;
    prisma.approvalLog.findMany = original.approvalFindMany;
  }
});

test('vendor rejection, hold, block, and approval keep single source of truth across roles without duplicate logs', async () => {
  const original = {
    findById: vendorRepository.findById,
    findAll: vendorRepository.findAll,
    transaction: vendorRepository.transaction,
    vendorCount: prisma.vendor.count,
    approvalFindMany: prisma.approvalLog.findMany,
    notifyStatusChange: notificationService.notifyVendorStatusChange,
  };

  let dbVendor = makeCompleteVendor();
  const approvalLogs = [];
  const auditLogs = [];
  const notifications = [];

  vendorRepository.findById = async (id) => (id === dbVendor.id ? { ...dbVendor } : null);
  vendorRepository.findAll = async () => ({ vendors: [{ ...dbVendor }], total: 1 });
  prisma.vendor.count = async () => 1;
  prisma.approvalLog.findMany = async () => [...approvalLogs].reverse();
  notificationService.notifyVendorStatusChange = async (vendor, nextStatus, actorName, reviewAction) => {
    notifications.push({ vendorId: vendor.id, nextStatus, reviewAction, actorName });
  };
  vendorRepository.transaction = async (callback) => {
    const tx = {
      vendor: {
        update: async ({ data }) => {
          dbVendor = { ...dbVendor, ...data };
          return { ...dbVendor };
        },
      },
      auditLog: {
        create: async ({ data }) => {
          const entry = { id: `audit-${auditLogs.length + 1}`, created_at: new Date(), ...data };
          auditLogs.push(entry);
          return entry;
        },
      },
      approvalLog: {
        create: async ({ data }) => {
          const entry = { id: `appr-${approvalLogs.length + 1}`, created_at: new Date(), ...data };
          approvalLogs.push(entry);
          return entry;
        },
      },
    };
    return callback(tx);
  };

  try {
    // Reject vendor as Finance Head
    await vendorService.changeVendorStatus(dbVendor.id, VENDOR_STATUS.REJECTED, fhUser, {
      reason: 'Invalid GST documents',
    });

    const fhView = await vendorService.listVendors({}, fhUser);
    const cmView = await vendorService.listVendors({}, cmUser);
    assert.equal(fhView.vendors[0].status, VENDOR_STATUS.INACTIVE);
    assert.equal(fhView.vendors[0].approval_status, 'REJECTED');
    assert.equal(cmView.vendors[0].status, fhView.vendors[0].status);
    assert.equal(cmView.vendors[0].approval_status, fhView.vendors[0].approval_status);
    assert.equal(approvalLogs.length, 1);
    assert.equal(approvalLogs[0].action, 'reject');
    assert.equal(notifications.at(-1).nextStatus, VENDOR_STATUS.INACTIVE);

    // Return to pending -> Hold -> verify hold state synced for both roles
    await vendorService.returnVendorToPending(dbVendor.id, fhUser, { reason: 'Resubmitted docs' });
    await vendorService.changeVendorStatus(dbVendor.id, VENDOR_STATUS.BLOCKED, fhUser, {
      reason: 'Verify bank letter',
      correctiveAction: 'Upload signed letter',
      action: 'hold',
    });

    const fhHoldDetail = await vendorService.getVendorById(dbVendor.id, fhUser);
    const cmHoldDetail = await vendorService.getVendorById(dbVendor.id, cmUser);
    assert.equal(fhHoldDetail.status, VENDOR_STATUS.BLOCKED);
    assert.equal(fhHoldDetail.lastReviewAction, 'hold');
    assert.equal(cmHoldDetail.status, fhHoldDetail.status);
    assert.equal(cmHoldDetail.lastReviewAction, fhHoldDetail.lastReviewAction);
  } finally {
    vendorRepository.findById = original.findById;
    vendorRepository.findAll = original.findAll;
    vendorRepository.transaction = original.transaction;
    prisma.vendor.count = original.vendorCount;
    prisma.approvalLog.findMany = original.approvalFindMany;
    notificationService.notifyVendorStatusChange = original.notifyStatusChange;
  }
});
