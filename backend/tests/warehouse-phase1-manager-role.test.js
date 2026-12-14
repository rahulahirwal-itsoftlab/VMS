import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import bcrypt from 'bcryptjs';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { ROLES, ROLE_LABELS } from '../src/zodSchema/auth.model.js';
import {
  PERMISSION_KEYS,
  ROLE_PERMISSIONS,
  getPermissionsForRole,
  normalizeRoleKey,
} from '../src/modules/auth/role-permissions.js';
import {
  ROLES as FE_ROLES,
  ROLE_LABELS as FE_ROLE_LABELS,
  ROLE_PERMISSIONS as FE_ROLE_PERMISSIONS,
  canAccessPath,
  normalizeRoleKey as feNormalizeRoleKey,
} from '../../frontend/src/config/permissions.js';
import { getDashboardPathForRole } from '../../frontend/src/config/roleDashboard.js';
import { formatRoleLabel } from '../../frontend/src/utils/displayFormatters.js';

const invokeApp = ({ method = 'GET', url, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const chunks = [];
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    const serialized = body !== null && body !== undefined ? JSON.stringify(body) : null;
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
    if (serialized) req.push(serialized);
    req.push(null);
    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

const IDS = {
  ADMIN: '11111111-1111-4111-8111-000000000001',
  CM: '11111111-1111-4111-8111-000000000002',
  TL: '11111111-1111-4111-8111-000000000003',
  MGR: '11111111-1111-4111-8111-000000000004',
  FH: '11111111-1111-4111-8111-000000000005',
  WH: '11111111-1111-4111-8111-000000000006',
  WH_MAIN: '22222222-2222-4222-8222-000000000001',
  WH_DEST: '22222222-2222-4222-8222-000000000002',
  ITEM_1: '33333333-3333-4333-8333-000000000001',
  INW_1: '44444444-4444-4444-8444-000000000001',
  OUT_1: '55555555-5555-4555-8555-000000000001',
  TRF_1: '66666666-6666-4666-8666-000000000001',
  ADJ_1: '77777777-7777-4777-8777-000000000001',
  MOV_1: '88888888-8888-4888-8888-000000000001',
};

const signToken = (user) => generateAuthTokens(user.id, user.role).accessToken;

describe('Warehouse Phase 1 + Warehouse Manager Role Verification', () => {
  let usersById;
  let originalPrismaMethods;
  let passwordHash;

  beforeEach(async () => {
    passwordHash = await bcrypt.hash('TestPass@123', 4);
    const makeUser = (id, email, role, first_name, last_name) => ({
      id,
      email,
      password: passwordHash,
      role,
      first_name,
      last_name,
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
      activated_at: new Date('2026-01-01T00:00:00Z'),
      password_set_at: new Date('2026-01-01T00:00:00Z'),
      failed_login_attempts: 0,
      locked_until: null,
      refresh_token: null,
    });

    usersById = {
      [IDS.ADMIN]: makeUser(IDS.ADMIN, 'admin@vms.test', ROLES.SUPER_ADMIN, 'Admin', 'User'),
      [IDS.CM]: makeUser(IDS.CM, 'cm@vms.test', ROLES.CASE_MANAGER, 'Case', 'Manager'),
      [IDS.TL]: makeUser(IDS.TL, 'tl@vms.test', ROLES.TEAM_LEAD, 'Team', 'Lead'),
      [IDS.MGR]: makeUser(IDS.MGR, 'mgr@vms.test', ROLES.MANAGER, 'Ops', 'Manager'),
      [IDS.FH]: makeUser(IDS.FH, 'fh@vms.test', ROLES.FINANCE_HEAD, 'Finance', 'Head'),
      [IDS.WH]: makeUser(IDS.WH, 'warehouse@vms.com', ROLES.WAREHOUSE, 'Warehouse', 'Manager'),
    };

    originalPrismaMethods = {
      userFindUnique: prisma.user.findUnique,
      userFindFirst: prisma.user.findFirst,
      userUpdate: prisma.user.update,
      userSessionCreate: prisma.userSession.create,
      userSessionFindFirst: prisma.userSession.findFirst,
      userSessionDeleteMany: prisma.userSession.deleteMany,
      auditLogCreate: prisma.auditLog.create,
      warehouseFindMany: prisma.warehouse.findMany,
      warehouseCount: prisma.warehouse.count,
      warehouseFindFirst: prisma.warehouse.findFirst,
      warehouseCreate: prisma.warehouse.create,
      warehouseFindUnique: prisma.warehouse.findUnique,
      inventoryItemFindMany: prisma.inventoryItem.findMany,
      inventoryItemCount: prisma.inventoryItem.count,
      inventoryItemFindFirst: prisma.inventoryItem.findFirst,
      inventoryItemFindUnique: prisma.inventoryItem.findUnique,
      inventoryItemCreate: prisma.inventoryItem.create,
      warehouseStockFindMany: prisma.warehouseStock.findMany,
      warehouseStockCount: prisma.warehouseStock.count,
      stockInwardFindMany: prisma.stockInward.findMany,
      stockInwardCount: prisma.stockInward.count,
      stockOutwardFindMany: prisma.stockOutward.findMany,
      stockOutwardCount: prisma.stockOutward.count,
      stockTransferFindMany: prisma.stockTransfer.findMany,
      stockTransferCount: prisma.stockTransfer.count,
      stockAdjustmentFindMany: prisma.stockAdjustment.findMany,
      stockAdjustmentCount: prisma.stockAdjustment.count,
      stockMovementFindMany: prisma.stockMovement.findMany,
      stockMovementCount: prisma.stockMovement.count,
      notificationFindMany: prisma.notification.findMany,
      notificationCount: prisma.notification.count,
      vendorFindMany: prisma.vendor.findMany,
      purchaseOrderFindMany: prisma.purchaseOrder.findMany,
      invoiceFindMany: prisma.invoice.findMany,
      executeRawUnsafe: prisma.$executeRawUnsafe,
      grnFindMany: prisma.goodsReceiptNote.findMany,
      grnCount: prisma.goodsReceiptNote.count,
    };

    prisma.user.findUnique = async ({ where }) => usersById[where?.id] || null;
    prisma.user.findFirst = async ({ where }) =>
      Object.values(usersById).find(
        (u) =>
          (!where?.id || u.id === where.id) &&
          (!where?.email || u.email === where.email) &&
          u.deleted_at === null,
      ) || null;
    prisma.user.update = async ({ where, data }) => {
      if (usersById[where.id]) {
        usersById[where.id] = { ...usersById[where.id], ...data };
      }
      return usersById[where.id];
    };
    prisma.userSession.create = async () => ({ id: 'sess-1' });
    prisma.userSession.findFirst = async () => null;
    prisma.userSession.deleteMany = async () => ({ count: 1 });
    prisma.auditLog.create = async ({ data }) => ({ id: 'aud-1', ...data });

    const sampleWh = {
      id: IDS.WH_MAIN,
      code: 'WH-001',
      name: 'Central Hub',
      city: 'Bengaluru',
      status: 'ACTIVE',
      is_active: true,
      deleted_at: null,
      stocks: [{ total_quantity: 20, available_quantity: 18 }],
    };
    const sampleItem = { id: IDS.ITEM_1, item_code: 'ITM-100', item_name: 'Office Desk', category: 'Furniture', unit: 'PCS', unit_price: 5000, status: 'ACTIVE', is_active: true, deleted_at: null };
    const sampleStock = {
      id: 'stk-1',
      warehouse_id: IDS.WH_MAIN,
      item_id: IDS.ITEM_1,
      total_quantity: 20,
      available_quantity: 18,
      reserved_quantity: 2,
      damaged_quantity: 0,
      status: 'IN_STOCK',
      warehouse: sampleWh,
      item: sampleItem,
    };

    prisma.warehouse.findMany = async () => [sampleWh];
    prisma.warehouse.count = async () => 1;
    prisma.warehouse.findFirst = async ({ where }) => (where?.code === 'WH-001' ? sampleWh : null);
    prisma.warehouse.findUnique = async ({ where }) => (where?.id === IDS.WH_MAIN ? sampleWh : null);
    prisma.warehouse.create = async ({ data }) => ({ id: IDS.WH_DEST, ...data, created_at: new Date(), updated_at: new Date() });
    prisma.inventoryItem.findMany = async () => [sampleItem];
    prisma.inventoryItem.count = async () => 1;
    prisma.inventoryItem.findFirst = async () => null;
    prisma.inventoryItem.findUnique = async () => null;
    prisma.inventoryItem.create = async ({ data }) => ({ id: IDS.ITEM_1, ...data, created_at: new Date() });
    prisma.warehouseStock.findMany = async () => [sampleStock];
    prisma.warehouseStock.count = async () => 1;
    prisma.stockInward.findMany = async () => [];
    prisma.stockInward.count = async () => 0;
    prisma.stockOutward.findMany = async () => [];
    prisma.stockOutward.count = async () => 0;
    prisma.stockTransfer.findMany = async () => [];
    prisma.stockTransfer.count = async () => 0;
    prisma.stockAdjustment.findMany = async () => [];
    prisma.stockAdjustment.count = async () => 0;
    prisma.stockMovement.findMany = async () => [];
    prisma.stockMovement.count = async () => 0;
    prisma.notification.findMany = async () => [];
    prisma.notification.count = async () => 0;
    prisma.vendor.findMany = async () => [];
    prisma.purchaseOrder.findMany = async () => [];
    prisma.invoice.findMany = async () => [];
    prisma.$executeRawUnsafe = async () => 0;
    prisma.goodsReceiptNote.findMany = async () => [];
    prisma.goodsReceiptNote.count = async () => 0;
  });

  afterEach(() => {
    prisma.user.findUnique = originalPrismaMethods.userFindUnique;
    prisma.user.findFirst = originalPrismaMethods.userFindFirst;
    prisma.user.update = originalPrismaMethods.userUpdate;
    prisma.userSession.create = originalPrismaMethods.userSessionCreate;
    prisma.userSession.findFirst = originalPrismaMethods.userSessionFindFirst;
    prisma.userSession.deleteMany = originalPrismaMethods.userSessionDeleteMany;
    prisma.auditLog.create = originalPrismaMethods.auditLogCreate;
    prisma.warehouse.findMany = originalPrismaMethods.warehouseFindMany;
    prisma.warehouse.count = originalPrismaMethods.warehouseCount;
    prisma.warehouse.findFirst = originalPrismaMethods.warehouseFindFirst;
    prisma.warehouse.findUnique = originalPrismaMethods.warehouseFindUnique;
    prisma.warehouse.create = originalPrismaMethods.warehouseCreate;
    prisma.inventoryItem.findMany = originalPrismaMethods.inventoryItemFindMany;
    prisma.inventoryItem.count = originalPrismaMethods.inventoryItemCount;
    prisma.inventoryItem.findFirst = originalPrismaMethods.inventoryItemFindFirst;
    prisma.inventoryItem.findUnique = originalPrismaMethods.inventoryItemFindUnique;
    prisma.inventoryItem.create = originalPrismaMethods.inventoryItemCreate;
    prisma.warehouseStock.findMany = originalPrismaMethods.warehouseStockFindMany;
    prisma.warehouseStock.count = originalPrismaMethods.warehouseStockCount;
    prisma.stockInward.findMany = originalPrismaMethods.stockInwardFindMany;
    prisma.stockInward.count = originalPrismaMethods.stockInwardCount;
    prisma.stockOutward.findMany = originalPrismaMethods.stockOutwardFindMany;
    prisma.stockOutward.count = originalPrismaMethods.stockOutwardCount;
    prisma.stockTransfer.findMany = originalPrismaMethods.stockTransferFindMany;
    prisma.stockTransfer.count = originalPrismaMethods.stockTransferCount;
    prisma.stockAdjustment.findMany = originalPrismaMethods.stockAdjustmentFindMany;
    prisma.stockAdjustment.count = originalPrismaMethods.stockAdjustmentCount;
    prisma.stockMovement.findMany = originalPrismaMethods.stockMovementFindMany;
    prisma.stockMovement.count = originalPrismaMethods.stockMovementCount;
    prisma.notification.findMany = originalPrismaMethods.notificationFindMany;
    prisma.notification.count = originalPrismaMethods.notificationCount;
    prisma.vendor.findMany = originalPrismaMethods.vendorFindMany;
    prisma.purchaseOrder.findMany = originalPrismaMethods.purchaseOrderFindMany;
    prisma.invoice.findMany = originalPrismaMethods.invoiceFindMany;
    prisma.$executeRawUnsafe = originalPrismaMethods.executeRawUnsafe;
    prisma.goodsReceiptNote.findMany = originalPrismaMethods.grnFindMany;
    prisma.goodsReceiptNote.count = originalPrismaMethods.grnCount;
  });

  it('maps WAREHOUSE consistently to "Warehouse Manager" across backend and frontend without duplicate roles', () => {
    assert.equal(ROLES.WAREHOUSE, 'WAREHOUSE');
    assert.equal(FE_ROLES.WAREHOUSE, 'WAREHOUSE');
    assert.equal(ROLE_LABELS[ROLES.WAREHOUSE], 'Warehouse Manager');
    assert.equal(FE_ROLE_LABELS[FE_ROLES.WAREHOUSE], 'Warehouse Manager');
    assert.equal(normalizeRoleKey('WAREHOUSE_MANAGER'), ROLES.WAREHOUSE);
    assert.equal(feNormalizeRoleKey('WAREHOUSE_MANAGER'), FE_ROLES.WAREHOUSE);
    assert.equal(formatRoleLabel('WAREHOUSE'), 'Warehouse Manager');
    assert.equal(formatRoleLabel('WAREHOUSE_MANAGER'), 'Warehouse Manager');
    assert.equal(getDashboardPathForRole(ROLES.WAREHOUSE), '/warehouse');
    assert.equal(getDashboardPathForRole('WAREHOUSE_MANAGER'), '/warehouse');

    // Frontend/backend permissions parity
    assert.deepEqual(
      [...ROLE_PERMISSIONS[ROLES.WAREHOUSE]].sort(),
      [...FE_ROLE_PERMISSIONS[FE_ROLES.WAREHOUSE]].sort(),
    );

    // Ensure future Phase 2/3/4 UI routes remain inaccessible / not in ROUTE_PERMISSIONS
    const whUser = { role: ROLES.WAREHOUSE, permissions: getPermissionsForRole(ROLES.WAREHOUSE) };
    assert.equal(canAccessPath(whUser, '/warehouse'), true);
    assert.equal(canAccessPath(whUser, '/warehouse/stock'), true);
    assert.equal(canAccessPath(whUser, '/warehouse/receipt-documents'), true);
    assert.equal(canAccessPath(whUser, '/notifications'), true);
    assert.equal(canAccessPath(whUser, '/users'), false);
    assert.equal(canAccessPath(whUser, '/audit-logs'), false);
    assert.equal(canAccessPath(whUser, '/vendors'), false);
  });

  it('authenticates Warehouse Manager via real JWT login, enforces selectedRole, and supports logout', async () => {
    const loginOk = await invokeApp({
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'warehouse@vms.com',
        password: 'TestPass@123',
        selectedRole: ROLES.WAREHOUSE,
      },
    });
    assert.equal(loginOk.status, 200);
    assert.equal(loginOk.body.data.user.role, ROLES.WAREHOUSE);
    assert.ok(loginOk.body.data.accessToken);
    assert.ok(loginOk.body.data.user.permissions.includes(PERMISSION_KEYS.VIEW_WAREHOUSE));
    assert.ok(!loginOk.body.data.user.permissions.includes(PERMISSION_KEYS.MANAGE_USERS));

    // Wrong role selected for Warehouse user -> 403 mentioning selected role
    const wrongRole = await invokeApp({
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'warehouse@vms.com',
        password: 'TestPass@123',
        selectedRole: ROLES.FINANCE_HEAD,
      },
    });
    assert.equal(wrongRole.status, 403);
    assert.match(wrongRole.body.message, /Finance Head portal/i);

    // Case Manager trying to sign into Warehouse Manager portal -> 403 mentioning Warehouse Manager
    const cmIntoWh = await invokeApp({
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'cm@vms.test',
        password: 'TestPass@123',
        selectedRole: ROLES.WAREHOUSE,
      },
    });
    assert.equal(cmIntoWh.status, 403);
    assert.match(cmIntoWh.body.message, /Warehouse Manager portal/i);

    // Wrong password always returns 401
    const badPwd = await invokeApp({
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'warehouse@vms.com',
        password: 'WrongPassword@99',
        selectedRole: ROLES.WAREHOUSE,
      },
    });
    assert.equal(badPwd.status, 401);

    // Profile & Logout work with real JWT
    const profileRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/auth/profile',
      headers: { authorization: `Bearer ${loginOk.body.data.accessToken}` },
    });
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.body.data.role, ROLES.WAREHOUSE);

    const logoutRes = await invokeApp({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${loginOk.body.data.accessToken}` },
      body: { refreshToken: loginOk.body.data.refreshToken },
    });
    assert.equal(logoutRes.status, 200);
  });

  it('rejects unauthenticated and x-warehouse-demo requests and exposes Phase 1 endpoints to Warehouse Manager', async () => {
    const demoBypass = await invokeApp({
      method: 'GET',
      url: '/api/v1/warehouse/dashboard/summary',
      headers: { 'x-warehouse-demo': 'true' },
    });
    assert.equal(demoBypass.status, 401);

    const whToken = signToken(usersById[IDS.WH]);
    const phase1Gets = [
      '/api/v1/warehouse/dashboard/summary',
      '/api/v1/warehouse/warehouses',
      '/api/v1/warehouse/items',
      '/api/v1/warehouse/stock',
      '/api/v1/warehouse/inward',
      '/api/v1/warehouse/outward',
      '/api/v1/warehouse/transfers',
      '/api/v1/warehouse/adjustments',
      '/api/v1/warehouse/movements',
      '/api/v1/warehouse/reports?reportType=CURRENT_STOCK',
      '/api/v1/receipt-documents',
      '/api/v1/notifications',
    ];

    for (const url of phase1Gets) {
      const res = await invokeApp({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${whToken}` },
      });
      assert.equal(res.status, 200, `Expected 200 for ${url}, got ${res.status}: ${JSON.stringify(res.body)}`);
    }

    // Item Master CRUD allowed for Warehouse Manager
    const itemCreate = await invokeApp({
      method: 'POST',
      url: '/api/v1/warehouse/items',
      headers: { authorization: `Bearer ${whToken}` },
      body: { item_code: 'ITM-200', item_name: 'Ergonomic Chair', category: 'Furniture', uom: 'PCS', unit_price: 4500 },
    });
    assert.equal(itemCreate.status, 201);

    // Warehouse Master CRUD remains restricted to Super Admin
    const whCreateAsWh = await invokeApp({
      method: 'POST',
      url: '/api/v1/warehouse/warehouses',
      headers: { authorization: `Bearer ${whToken}` },
      body: { code: 'WH-NEW', name: 'New Annex Warehouse', city: 'Mumbai' },
    });
    assert.equal(whCreateAsWh.status, 403);

    const adminToken = signToken(usersById[IDS.ADMIN]);
    const whCreateAsAdmin = await invokeApp({
      method: 'POST',
      url: '/api/v1/warehouse/warehouses',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { code: 'WH-NEW', name: 'New Annex Warehouse', city: 'Mumbai' },
    });
    assert.equal(whCreateAsAdmin.status, 201);
  });

  it('prevents Warehouse Manager from Admin, Finance Head, or future Phase 2/3/4 privileges', async () => {
    const whToken = signToken(usersById[IDS.WH]);
    const fhToken = signToken(usersById[IDS.FH]);

    const forbiddenForWh = [
      { method: 'GET', url: '/api/v1/users' },
      { method: 'GET', url: '/api/v1/audit-logs' },
      { method: 'GET', url: '/api/v1/vendors' },
      { method: 'GET', url: '/api/v1/purchase-orders' },
      { method: 'GET', url: '/api/v1/invoices' },
      { method: 'POST', url: `/api/v1/warehouse/transfers/${IDS.TRF_1}/approve` },
      { method: 'POST', url: `/api/v1/warehouse/adjustments/${IDS.ADJ_1}/approve` },
    ];

    for (const reqCfg of forbiddenForWh) {
      const res = await invokeApp({
        ...reqCfg,
        headers: { authorization: `Bearer ${whToken}` },
      });
      assert.equal(res.status, 403, `Expected 403 for ${reqCfg.method} ${reqCfg.url}, got ${res.status}`);
    }

    // Finance Head cannot access Warehouse endpoints
    const fhOnWh = await invokeApp({
      method: 'GET',
      url: '/api/v1/warehouse/stock',
      headers: { authorization: `Bearer ${fhToken}` },
    });
    assert.equal(fhOnWh.status, 403);

    // Future Phase 2/3/4 endpoints remain disabled (404)
    for (const disabledUrl of ['/api/v1/warehouse/thresholds', '/api/v1/warehouse/alerts']) {
      const res = await invokeApp({
        method: 'GET',
        url: disabledUrl,
        headers: { authorization: `Bearer ${whToken}` },
      });
      assert.equal(res.status, 404, `Disabled future endpoint ${disabledUrl} should return 404, got ${res.status}`);
    }
  });

  it('returns "Warehouse Manager" in /api/v1/lookups/roles for Admin user creation', async () => {
    const adminToken = signToken(usersById[IDS.ADMIN]);
    const res = await invokeApp({
      method: 'GET',
      url: '/api/v1/lookups/roles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    const whRole = res.body.data.find((r) => r.value === ROLES.WAREHOUSE);
    assert.ok(whRole, 'WAREHOUSE role should be included in /lookups/roles for SUPER_ADMIN');
    assert.equal(whRole.name, 'Warehouse Manager');
  });

  it('removes Warehouse sidebar, routes, and backend API access from Case Manager while preserving Receipt Documents and procurement', async () => {
    const sidebarSrc = fs.readFileSync(
      path.resolve(process.cwd(), '../frontend/src/components/layout/Sidebar.jsx'),
      'utf8',
    );
    const cmNavBlock = sidebarSrc.slice(
      sidebarSrc.indexOf('const CASE_MANAGER_NAVIGATION = ['),
      sidebarSrc.indexOf('const TEAM_LEAD_NAVIGATION = ['),
    );
    assert.ok(cmNavBlock.length > 0);
    assert.doesNotMatch(cmNavBlock, /\/warehouse/);
    assert.doesNotMatch(cmNavBlock, /VIEW_WAREHOUSE/);
    assert.match(cmNavBlock, /\/receipt-documents/);
    assert.match(cmNavBlock, /\/product-requests/);
    assert.match(cmNavBlock, /\/compare-quotations/);
    assert.match(cmNavBlock, /\/purchase-orders/);
    assert.match(cmNavBlock, /\/invoices/);
    assert.match(cmNavBlock, /\/vendors/);
    assert.match(cmNavBlock, /\/notifications/);

    const cmUser = { role: ROLES.CASE_MANAGER, permissions: getPermissionsForRole(ROLES.CASE_MANAGER) };
    const forbiddenWhPaths = [
      '/warehouse',
      '/warehouse/warehouses',
      '/warehouse/items',
      '/warehouse/stock',
      '/warehouse/inward',
      '/warehouse/outward',
      '/warehouse/transfers',
      '/warehouse/adjustments',
      '/warehouse/movements',
      '/warehouse/reports',
      '/warehouse/receipt-documents',
      '/warehouse/receipt-documents/new',
      '/warehouse/receipt-documents/create',
    ];
    for (const p of forbiddenWhPaths) {
      assert.equal(canAccessPath(cmUser, p), false, `Case Manager must be denied ${p}`);
    }

    const allowedCmPaths = [
      '/dashboard',
      '/vendors',
      '/product-requests',
      '/compare-quotations',
      '/purchase-orders',
      '/receipt-documents',
      '/receipt-documents/new',
      '/receipt-documents/create',
      '/invoices',
      '/three-way-matching',
      '/payments',
      '/notifications',
    ];
    for (const p of allowedCmPaths) {
      assert.equal(canAccessPath(cmUser, p), true, `Case Manager must keep access to ${p}`);
    }

    const cmToken = signToken(usersById[IDS.CM]);
    const blockedWhApis = [
      { method: 'GET', url: '/api/v1/warehouse/dashboard/summary' },
      { method: 'GET', url: '/api/v1/warehouse/warehouses' },
      { method: 'GET', url: '/api/v1/warehouse/items' },
      { method: 'GET', url: '/api/v1/warehouse/stock' },
      { method: 'GET', url: '/api/v1/warehouse/inward' },
      { method: 'POST', url: '/api/v1/warehouse/inward' },
      { method: 'GET', url: '/api/v1/warehouse/outward' },
      { method: 'POST', url: '/api/v1/warehouse/outward' },
      { method: 'GET', url: '/api/v1/warehouse/transfers' },
      { method: 'POST', url: '/api/v1/warehouse/transfers' },
      { method: 'GET', url: '/api/v1/warehouse/adjustments' },
      { method: 'POST', url: '/api/v1/warehouse/adjustments' },
      { method: 'GET', url: '/api/v1/warehouse/movements' },
      { method: 'GET', url: '/api/v1/warehouse/reports?reportType=CURRENT_STOCK' },
    ];
    for (const cfg of blockedWhApis) {
      const res = await invokeApp({
        ...cfg,
        headers: { authorization: `Bearer ${cmToken}` },
      });
      assert.equal(res.status, 403, `Expected 403 for Case Manager on ${cfg.method} ${cfg.url}, got ${res.status}`);
    }

    // Case Manager retains Receipt Documents APIs & active receiving warehouse list
    const rdRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/receipt-documents',
      headers: { authorization: `Bearer ${cmToken}` },
    });
    assert.equal(rdRes.status, 200);

    const rdWhRes = await invokeApp({
      method: 'GET',
      url: '/api/v1/receipt-documents/warehouses',
      headers: { authorization: `Bearer ${cmToken}` },
    });
    assert.equal(rdWhRes.status, 200);
    assert.equal(rdWhRes.body.data.length, 1);
  });
});
