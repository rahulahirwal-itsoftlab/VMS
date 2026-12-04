import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { getPermissionsForRole, PERMISSION_KEYS, ROLE_PERMISSIONS as BACKEND_ROLE_PERMISSIONS } from '../src/modules/auth/role-permissions.js';
import productRequestRoutes from '../src/modules/product-requests/productRequest.routes.js';
import * as frontendPermissions from '../../frontend/src/config/permissions.js';
import { ROLES } from '../src/zodSchema/index.js';
import approvalRepository from '../src/modules/approvals/approval.repository.js';
import notificationService from '../src/modules/notifications/notification.service.js';
import productRequestRepository from '../src/modules/product-requests/productRequest.repository.js';
import productRequestService from '../src/modules/product-requests/productRequest.service.js';
import {
  clarifyProductRequestSchema,
  rejectProductRequestSchema,
} from '../src/modules/product-requests/productRequest.validation.js';
import purchaseOrderRepository from '../src/modules/purchase-orders/po.repository.js';
import purchaseOrderService from '../src/modules/purchase-orders/po.service.js';
import vendorRepository from '../src/modules/vendors/vendor.repository.js';

const root = path.resolve(process.cwd(), '..');

test('Product Request permissions - Case Manager cannot self-approve, Team Lead / Manager / Finance Head can approve, Super Admin has all permissions', () => {
  const cmPerms = getPermissionsForRole(ROLES.CASE_MANAGER);
  assert.equal(cmPerms.includes(PERMISSION_KEYS.VIEW_PRODUCT_REQUESTS), true);
  assert.equal(cmPerms.includes(PERMISSION_KEYS.MANAGE_PRODUCT_REQUESTS), true);
  assert.equal(cmPerms.includes(PERMISSION_KEYS.APPROVE_PRODUCT_REQUESTS), false);

  for (const approverRole of [ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD]) {
    const perms = getPermissionsForRole(approverRole);
    assert.equal(perms.includes(PERMISSION_KEYS.VIEW_PRODUCT_REQUESTS), true);
    assert.equal(perms.includes(PERMISSION_KEYS.APPROVE_PRODUCT_REQUESTS), true);
  }

  const adminPerms = getPermissionsForRole(ROLES.SUPER_ADMIN);
  assert.equal(adminPerms.includes(PERMISSION_KEYS.VIEW_PRODUCT_REQUESTS), true);
  assert.equal(adminPerms.includes(PERMISSION_KEYS.MANAGE_PRODUCT_REQUESTS), true);
  assert.equal(adminPerms.includes(PERMISSION_KEYS.APPROVE_PRODUCT_REQUESTS), true);
});

test('Product Request validation - reject and clarify require non-empty remarks', () => {
  assert.throws(
    () =>
      rejectProductRequestSchema.parse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { rejectionReason: '  ' },
      }),
    /Rejection reason must be at least 3 characters/i,
  );

  assert.throws(
    () =>
      clarifyProductRequestSchema.parse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { remarks: 'no' },
      }),
    /Clarification note must be at least 3 characters/i,
  );
});

test('Product Request service - multi-stage RBAC approval hierarchy, clarification/resubmit, attachments, and history mapping', async () => {
  const original = {
    executeRawUnsafe: prisma.$executeRawUnsafe,
    queryRawUnsafe: prisma.$queryRawUnsafe,
    queryRaw: prisma.$queryRaw,
    prFindUnique: prisma.productRequest.findUnique,
    repoCreate: productRequestRepository.create,
    repoFindById: productRequestRepository.findById,
    repoUpdate: productRequestRepository.update,
    approvalCreate: prisma.approvalLog.create,
    auditCreate: prisma.auditLog.create,
    approvalFindByEntity: approvalRepository.findByEntity,
    notify: notificationService.createNotification,
    userFindMany: prisma.user.findMany,
  };

  let storedRecord = null;
  const approvalLogs = [];
  const auditLogs = [];

  prisma.$executeRawUnsafe = async () => 0;
  prisma.$queryRawUnsafe = async () => [];
  prisma.$queryRaw = async () => [{ value: 42n }];
  prisma.productRequest.findUnique = async () => null;
  prisma.user.findMany = async () => [{ id: 'tl-1' }];
  notificationService.createNotification = async () => ({});

  productRequestRepository.create = async (data) => {
    storedRecord = {
      id: 'pr-uuid-1',
      ...data,
      ordered_quantity: 0,
      created_at: new Date('2026-12-01T10:00:00Z'),
      updated_at: new Date('2026-12-01T10:00:00Z'),
      request_date: new Date('2026-12-01T10:00:00Z'),
      deleted_at: null,
      purchase_orders: [],
      created_by: { id: 'cm-1', first_name: 'Maya', last_name: 'Case', email: 'cm@vms.test', role: ROLES.CASE_MANAGER },
    };
    return storedRecord;
  };
  productRequestRepository.findById = async () => storedRecord;
  productRequestRepository.update = async (_id, data) => {
    storedRecord = { ...storedRecord, ...data, updated_at: new Date('2026-12-01T11:00:00Z') };
    return storedRecord;
  };
  prisma.approvalLog.create = async ({ data }) => {
    const entry = { id: `alog-${approvalLogs.length + 1}`, created_at: new Date(), ...data };
    approvalLogs.push(entry);
    return entry;
  };
  prisma.auditLog.create = async ({ data }) => {
    const entry = { id: `audit-${auditLogs.length + 1}`, created_at: new Date(), ...data };
    auditLogs.push(entry);
    return entry;
  };
  approvalRepository.findByEntity = async () =>
    approvalLogs.map((l) => ({
      ...l,
      performed_by: { first_name: 'Approver', last_name: 'User', email: 'approver@vms.test', role: ROLES.TEAM_LEAD },
    }));

  try {
    const caseManager = { id: 'cm-1', email: 'cm@vms.test', role: ROLES.CASE_MANAGER };
    const teamLead = { id: 'tl-1', email: 'tl@vms.test', role: ROLES.TEAM_LEAD };
    const manager = { id: 'mgr-1', email: 'mgr@vms.test', role: ROLES.MANAGER };
    const financeHead = { id: 'fh-1', email: 'fh@vms.test', role: ROLES.FINANCE_HEAD };

    // 1. Create a high-value request (> 100,000 => requires FINANCE_HEAD final approval) with attachment
    const created = await productRequestService.createProductRequest(
      {
        requesterName: 'Maya Case',
        requesterEmail: 'cm@vms.test',
        department: 'IT Infrastructure',
        productName: 'Enterprise Rack Server',
        productCode: 'SRV-900',
        productDescription: '2U Dual Xeon Server',
        unit: 'PCS',
        quantity: 2,
        estimatedUnitPrice: 75000,
        currency: 'INR',
        priority: 'HIGH',
        requiredDate: new Date('2026-12-20T00:00:00Z'),
        businessJustification: 'Core ERP upgrade requirement',
      },
      [{ originalname: 'quote.pdf', filename: 'pr-1-quote.pdf', mimetype: 'application/pdf', size: 2048 }],
      caseManager,
    );

    assert.equal(created.totalEstimatedAmount, 150000);
    assert.equal(created.status, 'PENDING_TEAM_LEAD');
    assert.equal(created.requiredApprovalRole, ROLES.FINANCE_HEAD);
    assert.equal(created.attachments.length, 1);
    assert.equal(created.attachments[0].url, '/uploads/product-requests/pr-1-quote.pdf');
    assert.equal(created.remainingQuantity, 2);

    // 2. Case Manager cannot self-approve or reject
    await assert.rejects(
      () => productRequestService.approveProductRequest('pr-uuid-1', 'Self approve', caseManager),
      (err) => err.statusCode === 403 && /does not have approval authority/i.test(err.message),
    );
    await assert.rejects(
      () => productRequestService.rejectProductRequest('pr-uuid-1', 'No reason', caseManager),
      (err) => err.statusCode === 403,
    );

    // 3. Team Lead requests clarification -> Case Manager resubmits -> resets to PENDING_TEAM_LEAD
    const clarified = await productRequestService.requestClarification('pr-uuid-1', 'Please attach revised BOM.', teamLead);
    assert.equal(clarified.status, 'CLARIFICATION_REQUIRED');

    const resubmitted = await productRequestService.resubmitProductRequest(
      'pr-uuid-1',
      { quantity: 3, estimatedUnitPrice: 60000, remarks: 'Updated qty to 3 and price 60k.' },
      [],
      caseManager,
    );
    assert.equal(resubmitted.status, 'PENDING_TEAM_LEAD');
    assert.equal(resubmitted.totalEstimatedAmount, 180000);

    // 4. Stage 1: Team Lead approves -> moves to PENDING_MANAGER (> 10,000)
    const afterTL = await productRequestService.approveProductRequest('pr-uuid-1', 'TL verified.', teamLead);
    assert.equal(afterTL.status, 'PENDING_MANAGER');

    // Out-of-stage guard: Finance Head cannot skip Manager stage
    await assert.rejects(
      () => productRequestService.approveProductRequest('pr-uuid-1', 'Skip manager', financeHead),
      (err) => err.statusCode === 403,
    );

    // 5. Stage 2: Manager approves -> moves to PENDING_FINANCE_HEAD (> 100,000)
    const afterMgr = await productRequestService.approveProductRequest('pr-uuid-1', 'Manager verified.', manager);
    assert.equal(afterMgr.status, 'PENDING_FINANCE_HEAD');

    // 6. Stage 3: Finance Head approves -> moves to final APPROVED
    const afterFH = await productRequestService.approveProductRequest('pr-uuid-1', 'Budget approved.', financeHead);
    assert.equal(afterFH.status, 'APPROVED');

    const detailed = await productRequestService.getProductRequestById('pr-uuid-1', caseManager);
    assert.equal(detailed.approvalHistory.length, 6);
    assert.equal(detailed.remainingQuantity, 3);
  } finally {
    prisma.$executeRawUnsafe = original.executeRawUnsafe;
    prisma.$queryRawUnsafe = original.queryRawUnsafe;
    prisma.$queryRaw = original.queryRaw;
    prisma.productRequest.findUnique = original.prFindUnique;
    productRequestRepository.create = original.repoCreate;
    productRequestRepository.findById = original.repoFindById;
    productRequestRepository.update = original.repoUpdate;
    prisma.approvalLog.create = original.approvalCreate;
    prisma.auditLog.create = original.auditCreate;
    approvalRepository.findByEntity = original.approvalFindByEntity;
    notificationService.createNotification = original.notify;
    prisma.user.findMany = original.userFindMany;
  }
});

test('Purchase Order creation from Product Request - enforces approval state, partial vs full fulfillment, and prevents over-ordering', async () => {
  const original = {
    executeRawUnsafe: prisma.$executeRawUnsafe,
    queryRawUnsafe: prisma.$queryRawUnsafe,
    queryRaw: prisma.$queryRaw,
    vendorFindById: vendorRepository.findById,
    poFindFirst: prisma.purchaseOrder.findFirst,
    poFindUnique: prisma.purchaseOrder.findUnique,
    poTransaction: purchaseOrderRepository.transaction,
  };

  prisma.$executeRawUnsafe = async () => 0;
  prisma.$queryRawUnsafe = async () => [];
  prisma.$queryRaw = async () => [{ value: 101n }];
  vendorRepository.findById = async (id) => ({
    id,
    name: 'Apex Supplies Pvt Ltd',
    vendor_code: 'VND-1001',
    status: 'ACTIVE',
    approval_status: 'APPROVED',
    is_active: true,
    gst_number: '27AAAAA0000A1Z5',
    contact_person: 'Rajesh Sharma',
    email: 'vendor@apex.test',
    phone: '9876543210',
    state: 'Maharashtra',
  });
  prisma.purchaseOrder.findFirst = async () => null;
  prisma.purchaseOrder.findUnique = async () => null;

  let prRecord = {
    id: '22222222-2222-4222-8222-222222222222',
    request_number: 'PR-2026-0099',
    department: 'Operations',
    requester_name: 'Maya Case',
    status: 'PENDING_TEAM_LEAD',
    quantity: 10,
    ordered_quantity: 0,
    deleted_at: null,
  };
  let poSeq = 0;

  purchaseOrderRepository.transaction = async (fn) => {
    const tx = {
      productRequest: {
        findUnique: async () => prRecord,
        update: async ({ data }) => {
          prRecord = { ...prRecord, ...data };
          return prRecord;
        },
      },
      purchaseOrder: {
        create: async ({ data }) => {
          poSeq += 1;
          return {
            id: `po-${poSeq}`,
            ...data,
            vendor: { id: data.vendor_id, name: 'Apex Supplies Pvt Ltd' },
            created_by: { id: 'cm-1', email: 'cm@vms.test', first_name: 'Maya', last_name: 'Case', role: ROLES.CASE_MANAGER },
            installments: [],
            product_request: {
              id: prRecord.id,
              request_number: prRecord.request_number,
              status: prRecord.status,
              quantity: prRecord.quantity,
              ordered_quantity: prRecord.ordered_quantity,
            },
          };
        },
      },
      approvalLog: { create: async () => ({}) },
      auditLog: { create: async () => ({}) },
    };
    return fn(tx);
  };

  try {
    const user = { id: 'cm-1', role: ROLES.CASE_MANAGER, email: 'cm@vms.test' };
    const basePoPayload = {
      vendorId: '33333333-3333-4333-8333-333333333333',
      productRequestId: prRecord.id,
      orderDate: '2026-12-02',
      expectedDeliveryDate: '2026-12-15',
      items: [{ itemName: 'Barcode Scanner', quantity: 4, rate: 5000, gstRate: 18, unit: 'PCS' }],
    };

    // 1. Unapproved PR must be rejected (409)
    await assert.rejects(
      () => purchaseOrderService.createPurchaseOrder(basePoPayload, user),
      (err) => err.statusCode === 409 && /approved Product Request/i.test(err.message),
    );

    // 2. Partial fulfillment (4 of 10 units) -> status becomes PARTIALLY_ORDERED
    prRecord.status = 'APPROVED';
    const partialPo = await purchaseOrderService.createPurchaseOrder(basePoPayload, user);
    assert.equal(partialPo.product_request_id, prRecord.id);
    assert.equal(partialPo.purchase_requisition_number, 'PR-2026-0099');
    assert.equal(prRecord.ordered_quantity, 4);
    assert.equal(prRecord.status, 'PARTIALLY_ORDERED');

    // 3. Over-ordering (8 remaining requested when only 6 remain) -> rejected (400)
    await assert.rejects(
      () =>
        purchaseOrderService.createPurchaseOrder(
          {
            ...basePoPayload,
            items: [{ itemName: 'Barcode Scanner', quantity: 8, rate: 5000, gstRate: 18, unit: 'PCS' }],
          },
          user,
        ),
      (err) => err.statusCode === 400 && /exceeds the remaining approved Product Request quantity/i.test(err.message),
    );

    // 4. Complete remaining 6 units -> status becomes PO_CREATED
    const finalPo = await purchaseOrderService.createPurchaseOrder(
      {
        ...basePoPayload,
        items: [{ itemName: 'Barcode Scanner', quantity: 6, rate: 5000, gstRate: 18, unit: 'PCS' }],
      },
      user,
    );
    assert.equal(finalPo.id, 'po-2');
    assert.equal(prRecord.ordered_quantity, 10);
    assert.equal(prRecord.status, 'PO_CREATED');

    // 5. Duplicate PO creation after full fulfillment -> rejected (409)
    await assert.rejects(
      () => purchaseOrderService.createPurchaseOrder(basePoPayload, user),
      (err) => err.statusCode === 409,
    );
  } finally {
    prisma.$executeRawUnsafe = original.executeRawUnsafe;
    prisma.$queryRawUnsafe = original.queryRawUnsafe;
    prisma.$queryRaw = original.queryRaw;
    vendorRepository.findById = original.vendorFindById;
    prisma.purchaseOrder.findFirst = original.poFindFirst;
    prisma.purchaseOrder.findUnique = original.poFindUnique;
    purchaseOrderRepository.transaction = original.poTransaction;
  }
});

test('Case Manager sidebar placement and role isolation - Product Request appears only in Case Manager navigation between Vendors and Purchase Orders', () => {
  const sidebarSrc = fs.readFileSync(path.join(root, 'frontend/src/components/layout/Sidebar.jsx'), 'utf8');
  const sharedNavSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/navigation.js'), 'utf8');

  // Extract CASE_MANAGER_NAVIGATION section
  const cmStart = sidebarSrc.indexOf('const CASE_MANAGER_NAVIGATION = [');
  const cmEnd = sidebarSrc.indexOf('const TEAM_LEAD_NAVIGATION = [');
  assert.notEqual(cmStart, -1);
  assert.notEqual(cmEnd, -1);

  const cmBlock = sidebarSrc.slice(cmStart, cmEnd);
  const superAdminBlock = sidebarSrc.slice(0, cmStart);
  const tailBlock = sidebarSrc.slice(cmEnd);

  // Present in Case Manager PROCUREMENT between Vendors and Purchase Orders
  const vendorsIdx = cmBlock.indexOf('path: "/vendors"');
  const productReqIdx = cmBlock.indexOf('path: "/product-requests"');
  const poIdx = cmBlock.indexOf('path: "/purchase-orders"');
  assert.ok(vendorsIdx !== -1 && productReqIdx !== -1 && poIdx !== -1);
  assert.ok(vendorsIdx < productReqIdx && productReqIdx < poIdx, 'Product Request must appear below Vendors and above Purchase Orders');
  assert.match(cmBlock, /title:\s*"Product Request"/);
  assert.match(cmBlock, /icon:\s*PackagePlus/);

  // Team Lead also sees Product Requests for L1 approval; other sections untouched
  const tlStart = sidebarSrc.indexOf('const TEAM_LEAD_NAVIGATION = [');
  const tlEnd = sidebarSrc.indexOf('const Sidebar = () => {');
  const tlBlock = sidebarSrc.slice(tlStart, tlEnd);
  assert.ok(tlBlock.includes('/product-requests'), 'Team Lead sidebar must include Product Requests');
  assert.match(tlBlock, /title:\s*"Product Requests"/);
  assert.equal(superAdminBlock.includes('/product-requests'), false);
  assert.match(sharedNavSrc, /title:\s*"Product Requests"[\s\S]*?path:\s*"\/product-requests"[\s\S]*?allowedRoles:\s*\[ROLES\.MANAGER,\s*ROLES\.FINANCE_HEAD\]/);
});


test('Frontend Product Request RBAC - Case Manager (including stale cached permissions and role casing) + Admin/Team Lead/Finance/Manager + unauthorized role', () => {
  const {
    ROLES: FE_ROLES,
    PERMISSIONS: FE_PERMS,
    ROLE_PERMISSIONS: FE_ROLE_PERMISSIONS,
    canAccessPath,
    hasPermission,
    getRoutePermission,
  } = frontendPermissions;

  assert.equal(getRoutePermission('/product-requests'), FE_PERMS.VIEW_PRODUCT_REQUESTS);

  // Stale cached user.permissions missing VIEW_PRODUCT_REQUESTS MUST NOT lock Case Manager out
  const staleCaseManager = {
    id: 'cm-stale',
    role: FE_ROLES.CASE_MANAGER,
    permissions: [FE_PERMS.VIEW_DASHBOARD, FE_PERMS.VIEW_VENDORS],
  };
  assert.equal(canAccessPath(staleCaseManager, '/product-requests'), true);
  assert.equal(hasPermission(staleCaseManager, FE_PERMS.VIEW_PRODUCT_REQUESTS), true);
  assert.equal(hasPermission(staleCaseManager, FE_PERMS.MANAGE_PRODUCT_REQUESTS), true);
  assert.equal(hasPermission(staleCaseManager, FE_PERMS.APPROVE_PRODUCT_REQUESTS), false);

  // Mixed / display role formatting normalization
  assert.equal(canAccessPath({ role: 'Case Manager', permissions: [] }, '/product-requests'), true);
  assert.equal(canAccessPath({ role: 'case_manager' }, '/product-requests'), true);

  // All 5 intended business roles
  assert.equal(canAccessPath({ role: FE_ROLES.SUPER_ADMIN }, '/product-requests'), true);
  assert.equal(canAccessPath({ role: FE_ROLES.CASE_MANAGER }, '/product-requests'), true);
  assert.equal(canAccessPath({ role: FE_ROLES.TEAM_LEAD }, '/product-requests'), true);
  assert.equal(canAccessPath({ role: FE_ROLES.FINANCE_HEAD }, '/product-requests'), true);
  assert.equal(canAccessPath({ role: FE_ROLES.MANAGER }, '/product-requests'), true);

  // Verify Team Lead / Manager / Finance Head cannot create requests, only view & approve
  for (const role of [FE_ROLES.TEAM_LEAD, FE_ROLES.FINANCE_HEAD, FE_ROLES.MANAGER]) {
    assert.equal(hasPermission({ role }, FE_PERMS.VIEW_PRODUCT_REQUESTS), true);
    assert.equal(hasPermission({ role }, FE_PERMS.APPROVE_PRODUCT_REQUESTS), true);
    assert.equal(hasPermission({ role }, FE_PERMS.MANAGE_PRODUCT_REQUESTS), false);
  }

  // Unauthorized role / unauthenticated user is denied access cleanly
  assert.equal(canAccessPath(null, '/product-requests'), false);
  assert.equal(canAccessPath({ role: 'WAREHOUSE_STAFF', permissions: [] }, '/product-requests'), false);

  // Frontend & backend Product Request permissions remain consistent for all 5 roles
  for (const role of Object.values(ROLES)) {
    const fePrPerms = (FE_ROLE_PERMISSIONS[role] || []).filter((p) => p.includes('PRODUCT_REQUEST')).sort();
    const bePrPerms = (BACKEND_ROLE_PERMISSIONS[role] || []).filter((p) => p.includes('PRODUCT_REQUEST')).sort();
    assert.deepEqual(fePrPerms, bePrPerms);
  }
});

const runRouteAuth = (method, routePath, user) => {
  const layer = productRequestRoutes.stack.find(
    (item) => item.route && item.route.path === routePath && item.route.methods[method.toLowerCase()],
  );
  assert.ok(layer, `Route ${method.toUpperCase()} ${routePath} should exist`);
  // First handler on every productRequest route is authorize(...)
  const authMiddleware = layer.route.stack[0].handle;

  let capturedError = null;
  let calledNextWithoutError = false;
  authMiddleware(
    { user },
    {},
    (err) => {
      if (err) capturedError = err;
      else calledNextWithoutError = true;
    },
  );
  return { allowed: calledNextWithoutError && !capturedError, error: capturedError };
};

test('Backend Product Request APIs authorization matrix across Admin, Case Manager, Team Lead, Finance, Manager, and unauthorized roles', () => {
  const mkUser = (role) => ({ id: `${role}-id`, role, permissions: getPermissionsForRole(role) });

  const admin = mkUser(ROLES.SUPER_ADMIN);
  const caseManager = mkUser(ROLES.CASE_MANAGER);
  const teamLead = mkUser(ROLES.TEAM_LEAD);
  const finance = mkUser(ROLES.FINANCE_HEAD);
  const manager = mkUser(ROLES.MANAGER);
  const unauthorized = mkUser('WAREHOUSE_STAFF');

  // Unauthenticated
  assert.equal(runRouteAuth('get', '/', null).error?.statusCode, 401);

  // GET / and GET /:id allowed for all 5 VMS roles, denied (403) for unauthorized role
  for (const u of [admin, caseManager, teamLead, finance, manager]) {
    assert.equal(runRouteAuth('get', '/', u).allowed, true, `GET / should allow ${u.role}`);
    assert.equal(runRouteAuth('get', '/:id', u).allowed, true, `GET /:id should allow ${u.role}`);
  }
  assert.equal(runRouteAuth('get', '/', unauthorized).error?.statusCode, 403);
  assert.equal(runRouteAuth('get', '/:id', unauthorized).error?.statusCode, 403);

  // POST / and PUT /:id/resubmit allowed ONLY for Admin & Case Manager; 403 for Team Lead / Finance / Manager / unauthorized
  for (const u of [admin, caseManager]) {
    assert.equal(runRouteAuth('post', '/', u).allowed, true);
    assert.equal(runRouteAuth('put', '/:id/resubmit', u).allowed, true);
  }
  for (const u of [teamLead, finance, manager, unauthorized]) {
    assert.equal(runRouteAuth('post', '/', u).error?.statusCode, 403, `POST / must reject ${u.role}`);
    assert.equal(runRouteAuth('put', '/:id/resubmit', u).error?.statusCode, 403, `PUT /:id/resubmit must reject ${u.role}`);
  }

  // POST /:id/approve, /:id/reject, /:id/clarify allowed for Admin / Team Lead / Finance / Manager; 403 for Case Manager & unauthorized
  for (const actionPath of ['/:id/approve', '/:id/reject', '/:id/clarify']) {
    for (const u of [admin, teamLead, finance, manager]) {
      assert.equal(runRouteAuth('post', actionPath, u).allowed, true);
    }
    for (const u of [caseManager, unauthorized]) {
      assert.equal(runRouteAuth('post', actionPath, u).error?.statusCode, 403, `${actionPath} must reject ${u.role}`);
    }
  }
});


test('Express HTTP integration - GET /api/v1/product-requests returns 200 on empty DB, supports filters/create/details/status updates, and avoids invalid Prisma User fields', async () => {
  const repoSource = fs.readFileSync(
    path.join(root, 'backend/src/modules/product-requests/productRequest.repository.js'),
    'utf8',
  );
  assert.equal(repoSource.includes('role: true, department: true'), false);

  const original = {
    executeRawUnsafe: prisma.$executeRawUnsafe,
    queryRaw: prisma.$queryRaw,
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    prFindMany: prisma.productRequest.findMany,
    prCount: prisma.productRequest.count,
    prFindUnique: prisma.productRequest.findUnique,
    prCreate: prisma.productRequest.create,
    prUpdate: prisma.productRequest.update,
    approvalCreate: prisma.approvalLog.create,
    approvalFindMany: prisma.approvalLog.findMany,
    auditCreate: prisma.auditLog.create,
    notificationCreate: prisma.notification.create,
    notificationCreateMany: prisma.notification.createMany,
  };

  const usersById = {
    '11111111-1111-4111-8111-111111111111': {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'cm@vms.test',
      role: ROLES.CASE_MANAGER,
      first_name: 'Maya',
      last_name: 'Case',
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
    },
    '22222222-2222-4222-8222-222222222222': {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'tl@vms.test',
      role: ROLES.TEAM_LEAD,
      first_name: 'Tariq',
      last_name: 'Lead',
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
    },
    '33333333-3333-4333-8333-333333333333': {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'mgr@vms.test',
      role: ROLES.MANAGER,
      first_name: 'Morgan',
      last_name: 'Manager',
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
    },
    '44444444-4444-4444-8444-444444444444': {
      id: '44444444-4444-4444-8444-444444444444',
      email: 'fh@vms.test',
      role: ROLES.FINANCE_HEAD,
      first_name: 'Finance',
      last_name: 'Head',
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
    },
  };

  let records = [];
  const logs = [];
  const capturedQueries = [];

  prisma.$executeRawUnsafe = async () => 0;
  prisma.$queryRaw = async () => [{ value: 1n }];
  prisma.user.findUnique = async ({ where }) => usersById[where.id] || null;
  prisma.user.findMany = async () => [{ id: '22222222-2222-4222-8222-222222222222' }];
  prisma.productRequest.findMany = async (args) => {
    capturedQueries.push(args);
    if (args?.distinct?.includes('department')) {
      const seen = Array.from(new Set(records.map((r) => r.department))).sort();
      return seen.map((department) => ({ department }));
    }
    return records;
  };
  prisma.productRequest.count = async ({ where }) => {
    if (where?.status?.in) {
      return records.filter((r) => where.status.in.includes(r.status)).length;
    }
    if (where?.status) {
      return records.filter((r) => r.status === where.status).length;
    }
    return records.length;
  };
  prisma.productRequest.findUnique = async ({ where }) =>
    records.find((r) => r.id === where.id || r.request_number === where.request_number) || null;
  prisma.productRequest.create = async ({ data }) => {
    const rec = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      ...data,
      ordered_quantity: 0,
      created_at: new Date('2026-12-02T10:00:00Z'),
      updated_at: new Date('2026-12-02T10:00:00Z'),
      deleted_at: null,
      purchase_orders: [],
      created_by: usersById[data.created_by_id] || null,
      requester: usersById[data.requester_id] || null,
      approved_by: null,
      rejected_by: null,
    };
    records.push(rec);
    return rec;
  };
  prisma.productRequest.update = async ({ where, data }) => {
    records = records.map((r) => (r.id === where.id ? { ...r, ...data, updated_at: new Date() } : r));
    return records.find((r) => r.id === where.id);
  };
  prisma.approvalLog.create = async ({ data }) => {
    const entry = { id: `alog-${logs.length + 1}`, created_at: new Date(), ...data };
    logs.push(entry);
    return entry;
  };
  prisma.approvalLog.findMany = async () =>
    logs.map((l) => ({ ...l, performed_by: usersById[l.performed_by_id] || null }));
  prisma.auditLog.create = async ({ data }) => ({ id: 'audit-1', created_at: new Date(), ...data });
  prisma.notification.create = async () => ({});
  prisma.notification.createMany = async () => ({ count: 1 });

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
        ...(serialized ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(serialized)) } : {}),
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
        resolve({ status: res.statusCode, json: parsed });
        return origEnd(chunk, encoding, cb);
      };
      res.assignSocket(socket);

      if (serialized) {
        req.push(serialized);
      }
      req.push(null);

      app.handle(req, res, (err) => {
        if (err) reject(err);
      });
    });

  const basePath = '/api/v1/product-requests';

  try {
    const cmToken = generateAuthTokens('11111111-1111-4111-8111-111111111111', ROLES.CASE_MANAGER).accessToken;
    const tlToken = generateAuthTokens('22222222-2222-4222-8222-222222222222', ROLES.TEAM_LEAD).accessToken;
    const mgrToken = generateAuthTokens('33333333-3333-4333-8333-333333333333', ROLES.MANAGER).accessToken;
    const fhToken = generateAuthTokens('44444444-4444-4444-8444-444444444444', ROLES.FINANCE_HEAD).accessToken;

    // 1. Empty DB GET ?page=1&limit=10 must return 200 with empty list & zero summary (not 404)
    const emptyRes = await invokeApp({
      method: 'GET',
      url: `${basePath}?page=1&limit=10`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(emptyRes.status, 200);
    const emptyJson = emptyRes.json;
    assert.equal(emptyJson.success, true);
    assert.deepEqual(emptyJson.data, []);
    assert.deepEqual(emptyJson.productRequests, []);
    assert.equal(emptyJson.total, 0);
    assert.equal(emptyJson.page, 1);
    assert.equal(emptyJson.limit, 10);
    assert.equal(emptyJson.summary.total, 0);

    // 2. Search & filters pass cleanly with HTTP 200
    const filteredRes = await invokeApp({
      method: 'GET',
      url: `${basePath}?page=1&limit=10&search=Laptop&department=Operations&status=PENDING_TEAM_LEAD&priority=HIGH`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(filteredRes.status, 200);
    const listQuery = capturedQueries.find((q) => q.where?.priority === 'HIGH');
    assert.ok(listQuery);
    assert.equal(listQuery.where.status, 'PENDING_TEAM_LEAD');

    // 3. Create Product Request via POST /
    const createRes = await invokeApp({
      method: 'POST',
      url: basePath,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: {
        requesterName: 'Maya Case',
        requesterEmail: 'cm@vms.test',
        department: 'Operations',
        productName: 'Industrial Barcode Terminal',
        quantity: 2,
        estimatedUnitPrice: 4000,
        priority: 'HIGH',
        requiredDate: '2026-12-25',
        businessJustification: 'Warehouse dispatch expansion',
      },
    });
    assert.equal(createRes.status, 201);
    const createJson = createRes.json;
    assert.equal(createJson.success, true);
    assert.equal(createJson.data.totalEstimatedAmount, 8000);
    assert.equal(createJson.data.status, 'PENDING_TEAM_LEAD');

    // 4. Fetch details via GET /:id
    const detailRes = await invokeApp({
      method: 'GET',
      url: `${basePath}/${createJson.data.id}`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(detailRes.status, 200);
    const detailJson = detailRes.json;
    assert.equal(detailJson.data.productName, 'Industrial Barcode Terminal');

    // 5. Case Manager cannot approve (403); Team Lead forwards to PENDING_MANAGER; Manager approves (200 -> APPROVED)
    const cmApproveRes = await invokeApp({
      method: 'POST',
      url: `${basePath}/${createJson.data.id}/approve`,
      headers: { Authorization: `Bearer ${cmToken}` },
      body: { remarks: 'Self approve' },
    });
    assert.equal(cmApproveRes.status, 403);

    const tlApproveRes = await invokeApp({
      method: 'POST',
      url: `${basePath}/${createJson.data.id}/approve`,
      headers: { Authorization: `Bearer ${tlToken}` },
      body: { remarks: 'Approved by Team Lead' },
    });
    assert.equal(tlApproveRes.status, 200);
    const tlApproveJson = tlApproveRes.json;
    assert.equal(tlApproveJson.data.status, 'PENDING_MANAGER');

    const mgrApproveRes = await invokeApp({
      method: 'POST',
      url: `${basePath}/${createJson.data.id}/approve`,
      headers: { Authorization: `Bearer ${mgrToken}` },
      body: { remarks: 'Approved by Manager' },
    });
    assert.equal(mgrApproveRes.status, 200);
    assert.equal(mgrApproveRes.json.data.status, 'PENDING_FINANCE_HEAD');

    const fhApproveRes = await invokeApp({
      method: 'POST',
      url: `${basePath}/${createJson.data.id}/approve`,
      headers: { Authorization: `Bearer ${fhToken}` },
      body: { remarks: 'Final approved by Finance Head' },
    });
    assert.equal(fhApproveRes.status, 200);
    assert.equal(fhApproveRes.json.data.status, 'APPROVED');

    // 6. Updated summary & list reflect actual created + approved record
    const populatedRes = await invokeApp({
      method: 'GET',
      url: `${basePath}?page=1&limit=10`,
      headers: { Authorization: `Bearer ${cmToken}` },
    });
    assert.equal(populatedRes.status, 200);
    const populatedJson = populatedRes.json;
    assert.equal(populatedJson.total, 1);
    assert.equal(populatedJson.summary.total, 1);
    assert.equal(populatedJson.summary.approved, 1);
    assert.deepEqual(populatedJson.summary.departments, ['Operations']);
  } finally {
    prisma.$executeRawUnsafe = original.executeRawUnsafe;
    prisma.$queryRaw = original.queryRaw;
    prisma.user.findUnique = original.userFindUnique;
    prisma.user.findMany = original.userFindMany;
    prisma.productRequest.findMany = original.prFindMany;
    prisma.productRequest.count = original.prCount;
    prisma.productRequest.findUnique = original.prFindUnique;
    prisma.productRequest.create = original.prCreate;
    prisma.productRequest.update = original.prUpdate;
    prisma.approvalLog.create = original.approvalCreate;
    prisma.approvalLog.findMany = original.approvalFindMany;
    prisma.auditLog.create = original.auditCreate;
    prisma.notification.create = original.notificationCreate;
    prisma.notification.createMany = original.notificationCreateMany;
  }
});


test('Manager Product Request approval workflow - hierarchy routing, Manager notifications, dashboard queue/counts, and approvals', async () => {
  const { default: dashboardRepository } = await import('../src/modules/dashboard/dashboard.repository.js');

  const navSrc = fs.readFileSync(path.join(root, 'frontend/src/constants/navigation.js'), 'utf8');
  const managerDashSrc = fs.readFileSync(
    path.join(root, 'frontend/src/components/dashboard/roleDashboards/ManagerDashboard.jsx'),
    'utf8',
  );
  const prListSrc = fs.readFileSync(
    path.join(root, 'frontend/src/pages/ProductRequests/ProductRequestsList.jsx'),
    'utf8',
  );

  // Manager sidebar, dashboard queue/card, and default filter assertions
  assert.match(navSrc, /title:\s*"Product Requests"[\s\S]*?path:\s*"\/product-requests"[\s\S]*?allowedRoles:\s*\[ROLES\.MANAGER,\s*ROLES\.FINANCE_HEAD\]/);
  assert.match(managerDashSrc, /Pending Product Request Approvals/);
  assert.match(managerDashSrc, /Product Request Approval Queue/);
  assert.match(managerDashSrc, /\/product-requests\?status=PENDING_MANAGER/);
  assert.match(prListSrc, /isManager\s*\?\s*"PENDING_MANAGER"/);
  assert.match(prListSrc, /canApproveRequests\s*&&\s*canApproveAtStage\(user\?\.role,\s*row\.status\)/);
  assert.match(prListSrc, /"Final Approved By"/);
  assert.match(prListSrc, /formatApprovalActionLabel\(item\.action\)/);
  assert.match(prListSrc, /STAGE_ACTION_BUTTONS\s*=\s*\[/);
  assert.match(prListSrc, /type:\s*"approve",\s*label:\s*"Approve"/);
  assert.match(prListSrc, /type:\s*"reject",\s*label:\s*"Reject"/);
  assert.match(prListSrc, /type:\s*"hold",\s*label:\s*"Hold"/);
  assert.match(prListSrc, /type:\s*"block",\s*label:\s*"Block"/);

  const original = {
    executeRawUnsafe: prisma.$executeRawUnsafe,
    queryRaw: prisma.$queryRaw,
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    prFindMany: prisma.productRequest.findMany,
    prCount: prisma.productRequest.count,
    prFindUnique: prisma.productRequest.findUnique,
    prCreate: prisma.productRequest.create,
    prUpdate: prisma.productRequest.update,
    approvalCreate: prisma.approvalLog.create,
    approvalFindMany: prisma.approvalLog.findMany,
    auditCreate: prisma.auditLog.create,
    notificationCreate: prisma.notification.create,
    notificationCreateMany: prisma.notification.createMany,
    paFindMany: prisma.paymentApproval.findMany,
    paHistoryFindMany: prisma.paymentApprovalHistory.findMany,
    invoiceFindMany: prisma.invoice.findMany,
    invoiceCount: prisma.invoice.count,
    paymentCount: prisma.payment.count,
    notificationFindMany: prisma.notification.findMany,
  };

  const cmUser = {
    id: '20000000-0000-4000-8000-000000000001',
    email: 'cm@vms.test',
    role: ROLES.CASE_MANAGER,
    status: 'ACTIVE',
    deleted_at: null,
    first_name: 'Case',
    last_name: 'Manager',
  };
  const tlUser = {
    id: '20000000-0000-4000-8000-000000000002',
    email: 'tl@vms.test',
    role: ROLES.TEAM_LEAD,
    status: 'ACTIVE',
    deleted_at: null,
    first_name: 'Team',
    last_name: 'Lead',
  };
  const mgrUser = {
    id: '20000000-0000-4000-8000-000000000003',
    email: 'manager@vms.test',
    role: ROLES.MANAGER,
    status: 'ACTIVE',
    deleted_at: null,
    first_name: 'Operations',
    last_name: 'Manager',
  };
  const fhUser = {
    id: '20000000-0000-4000-8000-000000000004',
    email: 'finance@vms.test',
    role: ROLES.FINANCE_HEAD,
    status: 'ACTIVE',
    deleted_at: null,
    first_name: 'Finance',
    last_name: 'Head',
  };

  const userMap = new Map([
    [cmUser.id, cmUser],
    [tlUser.id, tlUser],
    [mgrUser.id, mgrUser],
    [fhUser.id, fhUser],
  ]);

  const records = [];
  const approvalLogs = [];
  const sentNotifications = [];
  let seq = 0;

  try {
    prisma.$executeRawUnsafe = async () => 0;
    prisma.$queryRaw = async () => [{ max_seq: 17 + seq }];
    prisma.user.findUnique = async ({ where }) => userMap.get(where?.id) || null;
    prisma.user.findMany = async ({ where }) =>
      [...userMap.values()].filter((u) => !where?.role || u.role === where.role);

    prisma.productRequest.create = async ({ data }) => {
      seq += 1;
      const created = {
        ...data,
        id: `30000000-0000-4000-8000-00000000000${seq}`,
        ordered_quantity: 0,
        created_at: new Date(),
        updated_at: new Date(),
        request_date: new Date(),
        deleted_at: null,
      };
      records.push(created);
      return created;
    };
    prisma.productRequest.findUnique = async ({ where }) =>
      records.find((r) => r.id === where?.id && !r.deleted_at) || null;
    prisma.productRequest.update = async ({ where, data }) => {
      const idx = records.findIndex((r) => r.id === where?.id);
      records[idx] = { ...records[idx], ...data, updated_at: new Date() };
      return records[idx];
    };
    prisma.productRequest.count = async ({ where } = {}) =>
      records.filter((r) => {
        if (where?.deleted_at === null && r.deleted_at) return false;
        if (where?.status && r.status !== where.status) return false;
        return true;
      }).length;
    prisma.productRequest.findMany = async ({ where } = {}) =>
      records.filter((r) => {
        if (where?.deleted_at === null && r.deleted_at) return false;
        if (where?.status && r.status !== where.status) return false;
        return true;
      });
    prisma.approvalLog.create = async ({ data }) => {
      const entry = {
        id: `al-${approvalLogs.length + 1}`,
        ...data,
        performed_by: userMap.get(data.performed_by_id) || null,
        created_at: new Date(),
      };
      approvalLogs.push(entry);
      return entry;
    };
    prisma.approvalLog.findMany = async ({ where } = {}) =>
      approvalLogs
        .filter((l) => (!where?.entity_id || l.entity_id === where.entity_id))
        .sort((a, b) => b.created_at - a.created_at);
    prisma.auditLog.create = async ({ data }) => ({ id: `aud-${Date.now()}`, ...data, created_at: new Date() });
    prisma.notification.create = async ({ data }) => {
      sentNotifications.push(data);
      return { id: `n-${sentNotifications.length}`, ...data };
    };
    prisma.notification.createMany = async ({ data }) => {
      for (const item of data) sentNotifications.push(item);
      return { count: data.length };
    };
    prisma.paymentApproval.findMany = async () => [];
    prisma.paymentApprovalHistory.findMany = async () => [];
    prisma.invoice.findMany = async () => [];
    prisma.invoice.count = async () => 0;
    prisma.payment.count = async () => 0;
    prisma.notification.findMany = async () => [];

    // 1. Small PR (INR 100): Team Lead routes to Manager (Team Lead -> Manager required)
    const smallPr = await productRequestService.createProductRequest(
      {
        requesterName: 'Case Manager',
        department: 'Operations',
        productName: 'chair',
        quantity: 1,
        estimatedUnitPrice: 100,
        priority: 'HIGH',
        requiredDate: '2026-12-23',
        businessJustification: 'Office seating',
      },
      [],
      cmUser,
      {},
    );
    assert.equal(smallPr.requiredApprovalRole, 'FINANCE_HEAD');
    assert.equal(smallPr.status, 'PENDING_TEAM_LEAD');
    const tlApprovedSmallPr = await productRequestService.approveProductRequest(smallPr.id, 'TL approved', tlUser, {});
    assert.equal(tlApprovedSmallPr.status, 'PENDING_MANAGER');
    const smallPendingDetail = await productRequestService.getProductRequestById(smallPr.id, mgrUser);
    assert.equal(smallPendingDetail.approvalTimeline.length, 3);
    assert.equal(smallPendingDetail.approvalTimeline[0].role, 'TEAM_LEAD');
    assert.equal(smallPendingDetail.approvalTimeline[0].status, 'Approved');
    assert.equal(smallPendingDetail.approvalTimeline[1].role, 'MANAGER');
    assert.equal(smallPendingDetail.approvalTimeline[1].status, 'Pending');
    assert.equal(smallPendingDetail.approvalTimeline[2].role, 'FINANCE_HEAD');
    assert.equal(smallPendingDetail.approvalTimeline[2].status, 'Not Started');
    assert.equal(smallPendingDetail.currentPendingApproverRole, 'MANAGER');
    assert.equal(smallPendingDetail.nextApprovalStage, 'FINANCE_HEAD');
    assert.equal(
      sentNotifications.some(
        (n) =>
          n.user_id === mgrUser.id &&
          n.entity_id === smallPr.id &&
          n.type === 'PRODUCT_REQUEST_APPROVAL_REQUIRED',
      ),
      true,
    );
    const mgrApprovedSmallPr = await productRequestService.approveProductRequest(smallPr.id, 'Manager forwarded', mgrUser, {});
    assert.equal(mgrApprovedSmallPr.status, 'PENDING_FINANCE_HEAD');
    const fhApprovedSmallPr = await productRequestService.approveProductRequest(smallPr.id, 'Finance Head final', fhUser, {});
    assert.equal(fhApprovedSmallPr.status, 'APPROVED');

    // 2. Medium PR (INR 25,000): Team Lead routes to Manager -> Manager routes to Finance Head
    const medPr = await productRequestService.createProductRequest(
      {
        requesterName: 'Case Manager',
        department: 'IT',
        productName: 'Ergonomic Workstation',
        quantity: 2,
        estimatedUnitPrice: 12500,
        priority: 'HIGH',
        requiredDate: '2026-12-28',
        businessJustification: 'IT team onboarding',
      },
      [],
      cmUser,
      {},
    );
    assert.equal(medPr.requiredApprovalRole, 'FINANCE_HEAD');

    const tlToMgr = await productRequestService.approveProductRequest(medPr.id, 'Forwarded to Manager', tlUser, {});
    assert.equal(tlToMgr.status, 'PENDING_MANAGER');
    assert.equal(tlToMgr.currentApprovalLevel, 'MANAGER');
    assert.equal(
      sentNotifications.some(
        (n) =>
          n.user_id === mgrUser.id &&
          n.entity_id === medPr.id &&
          n.role === 'MANAGER' &&
          n.type === 'PRODUCT_REQUEST_APPROVAL_REQUIRED',
      ),
      true,
    );

    // Manager Dashboard and pending counts expose the PENDING_MANAGER queue
    const mgrDash = await dashboardRepository.getManagerDashboard(mgrUser.id, {});
    assert.equal(mgrDash.summary.pendingProductRequestApprovals, 1);
    assert.equal(mgrDash.pendingProductRequests.length, 1);
    assert.equal(mgrDash.pendingProductRequests[0].id, medPr.id);
    const mgrCounts = await dashboardRepository.getPendingCountsForRole('MANAGER', mgrUser.id);
    assert.equal(mgrCounts.pendingProductRequestApprovals, 1);

    const medDetail = await productRequestService.getProductRequestById(medPr.id, mgrUser);
    assert.equal(medDetail.approvalTimeline.length, 3);
    assert.equal(medDetail.approvalTimeline[0].status, 'Approved');
    assert.equal(medDetail.approvalTimeline[1].role, 'MANAGER');
    assert.equal(medDetail.approvalTimeline[1].status, 'Pending');
    assert.equal(medDetail.approvalTimeline[2].role, 'FINANCE_HEAD');
    assert.equal(medDetail.currentPendingApproverRole, 'MANAGER');
    assert.equal(medDetail.nextApprovalStage, 'FINANCE_HEAD');

    // Team Lead cannot re-approve PENDING_MANAGER stage (403); Manager escalates to PENDING_FINANCE_HEAD; Finance Head approves to final APPROVED
    await assert.rejects(
      () => productRequestService.approveProductRequest(medPr.id, 'TL retry', tlUser, {}),
      (err) => err.statusCode === 403,
    );
    const mgrEscalated = await productRequestService.approveProductRequest(medPr.id, 'Approved by Manager', mgrUser, {});
    assert.equal(mgrEscalated.status, 'PENDING_FINANCE_HEAD');
    const fhFinal = await productRequestService.approveProductRequest(medPr.id, 'Approved by Finance Head', fhUser, {});
    assert.equal(fhFinal.status, 'APPROVED');

    // 3. Large PR (INR 120,000 > 100,000): Team Lead -> Manager -> Finance Head
    const bigPr = await productRequestService.createProductRequest(
      {
        requesterName: 'Case Manager',
        department: 'Facilities',
        productName: 'Server Rack Cluster',
        quantity: 2,
        estimatedUnitPrice: 60000,
        priority: 'URGENT',
        requiredDate: '2026-12-30',
        businessJustification: 'Data center expansion',
      },
      [],
      cmUser,
      {},
    );
    await productRequestService.approveProductRequest(bigPr.id, 'TL step', tlUser, {});
    const mgrToFh = await productRequestService.approveProductRequest(bigPr.id, 'Manager escalated to Finance Head', mgrUser, {});
    assert.equal(mgrToFh.status, 'PENDING_FINANCE_HEAD');
    assert.equal(mgrToFh.currentApprovalLevel, 'FINANCE_HEAD');
    assert.equal(
      sentNotifications.some(
        (n) => n.user_id === fhUser.id && n.entity_id === bigPr.id && n.role === 'FINANCE_HEAD',
      ),
      true,
    );

    // 4. Manager Hold & Block decisions update status cleanly and notify Case Manager
    const holdPr = await productRequestService.createProductRequest(
      {
        requesterName: 'Case Manager',
        department: 'Operations',
        productName: 'Hold Test Item',
        quantity: 2,
        estimatedUnitPrice: 12000,
        priority: 'MEDIUM',
        requiredDate: '2026-12-30',
        businessJustification: 'Hold/Block verification',
      },
      [],
      cmUser,
      {},
    );
    await productRequestService.approveProductRequest(holdPr.id, 'TL forward', tlUser, {});
    const onHold = await productRequestService.holdProductRequest(holdPr.id, 'Awaiting Q1 budget confirmation', mgrUser, {});
    assert.equal(onHold.status, 'ON_HOLD');
    assert.equal(onHold.currentApprovalLevel, 'MANAGER');
    assert.equal(
      sentNotifications.some(
        (n) => n.user_id === cmUser.id && n.entity_id === holdPr.id && n.type === 'PRODUCT_REQUEST_ON_HOLD',
      ),
      true,
    );

    const resubmittedHold = await productRequestService.resubmitProductRequest(
      holdPr.id,
      { remarks: 'Budget confirmed' },
      [],
      cmUser,
      {},
    );
    assert.equal(resubmittedHold.status, 'PENDING_TEAM_LEAD');
    await productRequestService.approveProductRequest(holdPr.id, 'TL re-approved', tlUser, {});
    const blocked = await productRequestService.blockProductRequest(holdPr.id, 'Compliance hold violation', mgrUser, {});
    assert.equal(blocked.status, 'BLOCKED');
    assert.equal(blocked.currentApprovalLevel, null);
    await assert.rejects(
      () => productRequestService.approveProductRequest(holdPr.id, 'Try approve blocked', mgrUser, {}),
      (err) => err.statusCode === 400,
    );
    assert.equal(
      sentNotifications.some(
        (n) => n.user_id === cmUser.id && n.entity_id === holdPr.id && n.type === 'PRODUCT_REQUEST_BLOCKED',
      ),
      true,
    );

    // 5. Verify notification route, AppRoutes detail route, and ProductRequestsList approver guard
    const notifServiceSrc = fs.readFileSync(
      path.join(root, 'backend/src/modules/notifications/notification.service.js'),
      'utf8',
    );
    assert.match(notifServiceSrc, /\/product-requests\?id=/);
    const appRoutesSrc = fs.readFileSync(
      path.join(root, 'frontend/src/routes/AppRoutes.jsx'),
      'utf8',
    );
    assert.match(appRoutesSrc, /path="\/product-requests\/:id"/);
    const prListSrc = fs.readFileSync(
      path.join(root, 'frontend/src/pages/ProductRequests/ProductRequestsList.jsx'),
      'utf8',
    );
    assert.match(prListSrc, /useParams/);
    assert.match(prListSrc, /isAuthorizedPendingApprover/);
  } finally {
    prisma.$executeRawUnsafe = original.executeRawUnsafe;
    prisma.$queryRaw = original.queryRaw;
    prisma.user.findUnique = original.userFindUnique;
    prisma.user.findMany = original.userFindMany;
    prisma.productRequest.findMany = original.prFindMany;
    prisma.productRequest.count = original.prCount;
    prisma.productRequest.findUnique = original.prFindUnique;
    prisma.productRequest.create = original.prCreate;
    prisma.productRequest.update = original.prUpdate;
    prisma.approvalLog.create = original.approvalCreate;
    prisma.approvalLog.findMany = original.approvalFindMany;
    prisma.auditLog.create = original.auditCreate;
    prisma.notification.create = original.notificationCreate;
    prisma.notification.createMany = original.notificationCreateMany;
    prisma.paymentApproval.findMany = original.paFindMany;
    prisma.paymentApprovalHistory.findMany = original.paHistoryFindMany;
    prisma.invoice.findMany = original.invoiceFindMany;
    prisma.invoice.count = original.invoiceCount;
    prisma.payment.count = original.paymentCount;
    prisma.notification.findMany = original.notificationFindMany;
  }
});
