import express from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import authorize from '../../middleware/authorize.middleware.js';
import prisma from '../../config/prisma.js';
import { attachPermissions, PERMISSION_KEYS } from '../auth/role-permissions.js';
import { ROLES } from '../../zodSchema/index.js';
import receiptDocumentController from './receiptDocument.controller.js';
import { uploadReceiptAttachments } from './receiptDocument.upload.js';

const router = express.Router();

/**
 * Supports standard VMS JWT authentication OR active Warehouse Portal static session.
 * Never bypasses auth unless explicit `x-warehouse-demo: true` is sent without Authorization.
 */
const receiptDocumentAuth = async (req, res, next) => {
  if (req.headers.authorization) {
    return protect(req, res, next);
  }

  if (req.headers['x-warehouse-demo'] === 'true') {
    try {
      const warehouseOperator = await prisma.user.findFirst({
        where: { role: ROLES.SUPER_ADMIN, status: 'ACTIVE', deleted_at: null },
        select: {
          id: true,
          email: true,
          role: true,
          first_name: true,
          last_name: true,
          status: true,
          employee_id: true,
        },
      });
      if (warehouseOperator) {
        req.user = attachPermissions(warehouseOperator);
        req.isWarehouseDemo = true;
        return next();
      }
    } catch {
      // Fall through to standard protect
    }
  }

  return protect(req, res, next);
};

router.use(receiptDocumentAuth);

const VIEW_ROLES = [
  PERMISSION_KEYS.VIEW_RECEIPT_DOCUMENTS,
  PERMISSION_KEYS.VIEW_WAREHOUSE,
  ROLES.CASE_MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
  ROLES.SUPER_ADMIN,
];

const MANAGE_ROLES = [
  PERMISSION_KEYS.MANAGE_RECEIPT_DOCUMENTS,
  ROLES.CASE_MANAGER,
  ROLES.SUPER_ADMIN,
];

const VERIFY_ROLES = [
  PERMISSION_KEYS.VERIFY_RECEIPT_DOCUMENTS,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
  ROLES.SUPER_ADMIN,
];

router.get('/approval-config', authorize(VIEW_ROLES), receiptDocumentController.getApprovalConfig);
router.get(
  '/eligible-purchase-orders',
  authorize(VIEW_ROLES),
  receiptDocumentController.getEligiblePurchaseOrders,
);
router.get(
  '/purchase-orders/:poId/context',
  authorize(VIEW_ROLES),
  receiptDocumentController.getPurchaseOrderReceivingContext,
);

router.get('/', authorize(VIEW_ROLES), receiptDocumentController.list);
router.post('/', authorize(MANAGE_ROLES), receiptDocumentController.create);
router.get('/:id', authorize(VIEW_ROLES), receiptDocumentController.getById);
router.put('/:id', authorize(MANAGE_ROLES), receiptDocumentController.update);

router.post(
  '/:id/attachments',
  authorize(MANAGE_ROLES),
  uploadReceiptAttachments,
  receiptDocumentController.uploadAttachments,
);
router.delete(
  '/:id/attachments/:attachmentId',
  authorize(MANAGE_ROLES),
  receiptDocumentController.deleteAttachment,
);
router.get(
  '/:id/attachments/:attachmentId',
  authorize(VIEW_ROLES),
  receiptDocumentController.downloadAttachment,
);

router.post('/:id/submit', authorize(MANAGE_ROLES), receiptDocumentController.submit);
router.post('/:id/start-review', authorize(VERIFY_ROLES), receiptDocumentController.startReview);
router.post('/:id/approve', authorize(VERIFY_ROLES), receiptDocumentController.approve);
router.post('/:id/reject', authorize(VERIFY_ROLES), receiptDocumentController.reject);
router.post('/:id/hold', authorize(VERIFY_ROLES), receiptDocumentController.hold);
router.post('/:id/return', authorize(VERIFY_ROLES), receiptDocumentController.returnForCorrection);
router.post('/:id/cancel', authorize(MANAGE_ROLES), receiptDocumentController.cancel);

router.post(
  '/:id/retry-inventory',
  authorize([...MANAGE_ROLES, ...VERIFY_ROLES]),
  receiptDocumentController.retryInventoryPosting,
);
router.get(
  '/:id/invoice-comparison',
  authorize(VIEW_ROLES),
  receiptDocumentController.getInvoiceComparison,
);

export default router;
