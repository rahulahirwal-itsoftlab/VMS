import express from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import authorize from '../../middleware/authorize.middleware.js';
import validate from '../../middleware/validate.middleware.js';
import prisma from '../../config/prisma.js';
import warehouseController from './warehouse.controller.js';
import {
  createWarehouseSchema,
  updateWarehouseSchema,
  createItemSchema,
  updateItemSchema,
  createInwardSchema,
  createOutwardSchema,
  createTransferSchema,
  approveTransferSchema,
  rejectTransferSchema,
  dispatchTransferSchema,
  receiveTransferSchema,
  cancelTransferSchema,
  requestAdjustmentSchema,
  approveAdjustmentSchema,
  rejectAdjustmentSchema,
  paginationQuerySchema,
  reportQuerySchema,
  idParamSchema,
} from './warehouse.validation.js';
import { attachPermissions, PERMISSION_KEYS } from '../auth/role-permissions.js';
import { ROLES } from '../../zodSchema/index.js';

const router = express.Router();

const ALL_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.CASE_MANAGER,
  ROLES.FINANCE_HEAD,
];

const ADMIN_ONLY = [
  PERMISSION_KEYS.MANAGE_WAREHOUSES,
  ROLES.SUPER_ADMIN,
];

const ITEM_MANAGE_ROLES = [
  PERMISSION_KEYS.MANAGE_ITEMS,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
];

const INWARD_OUTWARD_ROLES = [
  PERMISSION_KEYS.MANAGE_STOCK_INWARD,
  PERMISSION_KEYS.MANAGE_STOCK_OUTWARD,
  ROLES.SUPER_ADMIN,
  ROLES.TEAM_LEAD,
  ROLES.CASE_MANAGER,
];

const TRANSFER_CREATE_ROLES = [
  PERMISSION_KEYS.CREATE_STOCK_TRANSFER,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.CASE_MANAGER,
];

const TRANSFER_APPROVE_ROLES = [
  PERMISSION_KEYS.APPROVE_STOCK_TRANSFER,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
];

const TRANSFER_DISPATCH_RECEIVE_ROLES = [
  PERMISSION_KEYS.DISPATCH_STOCK_TRANSFER,
  PERMISSION_KEYS.RECEIVE_STOCK_TRANSFER,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
  ROLES.TEAM_LEAD,
];

const ADJUSTMENT_REQUEST_ROLES = [
  PERMISSION_KEYS.REQUEST_STOCK_ADJUSTMENT,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.CASE_MANAGER,
];

const ADJUSTMENT_APPROVE_ROLES = [
  PERMISSION_KEYS.APPROVE_STOCK_ADJUSTMENT,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
];

const REPORT_ROLES = [
  PERMISSION_KEYS.VIEW_WAREHOUSE_REPORTS,
  ROLES.SUPER_ADMIN,
  ROLES.MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.FINANCE_HEAD,
];

// Demo authentication fallback for static warehouse demo login
const warehouseAuth = async (req, res, next) => {
  // If authorization Bearer token is provided, verify via standard protect
  if (req.headers.authorization || req.cookies?.vms_access_token) {
    return protect(req, res, next);
  }

  // If static demo header is present or request comes to warehouse without Bearer token
  if (req.headers['x-warehouse-demo'] === 'true') {
    try {
      const adminUser = await prisma.user.findFirst({
        where: { role: 'SUPER_ADMIN', status: 'ACTIVE', deleted_at: null },
        select: { id: true, email: true, role: true, first_name: true, last_name: true, status: true },
      });
      if (adminUser) {
        req.user = attachPermissions(adminUser);
        req.isWarehouseDemo = true;
        return next();
      }
    } catch {
      // fallback to protect
    }
  }

  return protect(req, res, next);
};

// All warehouse routes require authentication (or demo static auth)
router.use(warehouseAuth);

// ─── Dashboard ────────────────────────────────────────────────────────────────
router.get('/dashboard/summary', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), warehouseController.getDashboardSummary);

// ─── Warehouse Master ─────────────────────────────────────────────────────────
router
  .route('/warehouses')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listWarehouses)
  .post(authorize(ADMIN_ONLY), validate(createWarehouseSchema), warehouseController.createWarehouse);

router
  .route('/warehouses/:id')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getWarehouseById)
  .put(authorize(ADMIN_ONLY), validate(updateWarehouseSchema), warehouseController.updateWarehouse);

// ─── Item Master ──────────────────────────────────────────────────────────────
router
  .route('/items')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listItems)
  .post(authorize(ITEM_MANAGE_ROLES), validate(createItemSchema), warehouseController.createItem);

router
  .route('/items/:id')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getItemById)
  .put(authorize(ITEM_MANAGE_ROLES), validate(updateItemSchema), warehouseController.updateItem);

// ─── Stock Inventory ──────────────────────────────────────────────────────────
router.get('/stock', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStocks);

// ─── Stock Inward ─────────────────────────────────────────────────────────────
router
  .route('/inward')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStockInwards)
  .post(authorize(INWARD_OUTWARD_ROLES), validate(createInwardSchema), warehouseController.createStockInward);

router.get('/inward/:id', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getStockInwardById);

// ─── Stock Outward ────────────────────────────────────────────────────────────
router
  .route('/outward')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStockOutwards)
  .post(authorize(INWARD_OUTWARD_ROLES), validate(createOutwardSchema), warehouseController.createStockOutward);

router.get('/outward/:id', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getStockOutwardById);

// ─── Stock Transfers ──────────────────────────────────────────────────────────
router
  .route('/transfers')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStockTransfers)
  .post(authorize(TRANSFER_CREATE_ROLES), validate(createTransferSchema), warehouseController.createStockTransfer);

router.get('/transfers/:id', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getStockTransferById);
router.post('/transfers/:id/approve', authorize(TRANSFER_APPROVE_ROLES), validate(approveTransferSchema), warehouseController.approveStockTransfer);
router.post('/transfers/:id/reject', authorize(TRANSFER_APPROVE_ROLES), validate(rejectTransferSchema), warehouseController.rejectStockTransfer);
router.post('/transfers/:id/dispatch', authorize(TRANSFER_DISPATCH_RECEIVE_ROLES), validate(dispatchTransferSchema), warehouseController.dispatchStockTransfer);
router.post('/transfers/:id/receive', authorize(TRANSFER_DISPATCH_RECEIVE_ROLES), validate(receiveTransferSchema), warehouseController.receiveStockTransfer);
router.post('/transfers/:id/cancel', authorize(TRANSFER_CREATE_ROLES), validate(cancelTransferSchema), warehouseController.cancelStockTransfer);

// ─── Stock Adjustments ────────────────────────────────────────────────────────
router
  .route('/adjustments')
  .get(authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStockAdjustments)
  .post(authorize(ADJUSTMENT_REQUEST_ROLES), validate(requestAdjustmentSchema), warehouseController.requestStockAdjustment);

router.get('/adjustments/:id', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(idParamSchema), warehouseController.getStockAdjustmentById);
router.post('/adjustments/:id/approve', authorize(ADJUSTMENT_APPROVE_ROLES), validate(approveAdjustmentSchema), warehouseController.approveStockAdjustment);
router.post('/adjustments/:id/reject', authorize(ADJUSTMENT_APPROVE_ROLES), validate(rejectAdjustmentSchema), warehouseController.rejectStockAdjustment);

// ─── Stock Movements ──────────────────────────────────────────────────────────
router.get('/movements', authorize([PERMISSION_KEYS.VIEW_WAREHOUSE, ...ALL_ROLES]), validate(paginationQuerySchema), warehouseController.listStockMovements);

// ─── Reports ──────────────────────────────────────────────────────────────────
router.get('/reports', authorize(REPORT_ROLES), validate(reportQuerySchema), warehouseController.generateReport);

export default router;
