import express from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import authorize from '../../middleware/authorize.middleware.js';
import validate from '../../middleware/validate.middleware.js';
import matchingController from './matching.controller.js';
import {
  startMatchingSchema,
  recalculateMatchSchema,
  matchIdSchema,
  invoiceIdParam,
  poIdParam,
  adminReviewSchema,
  adminRejectSchema,
  createGRNSchema,
  updateGRNSchema,
  createDeliveryChallanSchema,
  updateDeliveryChallanSchema,
  searchMatchesSchema,
} from './matching.validation.js';
import { ROLES } from '../../zodSchema/index.js';

const router = express.Router();

router.use(protect);

// ─── GRN Routes ───────────────────────────────────────────────────────────────

router.post(
  '/grn',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(createGRNSchema),
  matchingController.createGRN,
);

router.get(
  '/grn/by-po/:poId',
  authorize(Object.values(ROLES)),
  validate(poIdParam),
  matchingController.getGRNsByPurchaseOrder,
);

router.get(
  '/grn/:id',
  authorize(Object.values(ROLES)),
  validate(matchIdSchema),
  matchingController.getGRNById,
);

router.put(
  '/grn/:id',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(updateGRNSchema),
  matchingController.updateGRN,
);

router.delete('/grn/:id',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(matchIdSchema),
  matchingController.deleteGRN,
);

// ─── Delivery Challan Routes ──────────────────────────────────────────────────

router.post(
  '/delivery-challan',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(createDeliveryChallanSchema),
  matchingController.createDeliveryChallan,
);

router.get(
  '/delivery-challan/by-po/:poId',
  authorize(Object.values(ROLES)),
  validate(poIdParam),
  matchingController.getDeliveryChallansByPurchaseOrder,
);

router.get(
  '/delivery-challan/:id',
  authorize(Object.values(ROLES)),
  validate(matchIdSchema),
  matchingController.getDeliveryChallanById,
);

router.put(
  '/delivery-challan/:id',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(updateDeliveryChallanSchema),
  matchingController.updateDeliveryChallan,
);

router.delete(
  '/delivery-challan/:id',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(matchIdSchema),
  matchingController.deleteDeliveryChallan,
);

// ─── Three-Way Matching Routes ────────────────────────────────────────────────

router.post(
  '/start',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(startMatchingSchema),
  matchingController.startMatching,
);

router.post(
  '/:id/recalculate',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  validate(recalculateMatchSchema),
  matchingController.recalculateMatch,
);

router.get(
  '/pending-invoices',
  authorize([ROLES.CASE_MANAGER, ROLES.SUPER_ADMIN]),
  matchingController.getPendingInvoices,
);

router.get(
  '/',
  authorize([ROLES.SUPER_ADMIN, ROLES.CASE_MANAGER, ROLES.FINANCE_HEAD]),
  validate(searchMatchesSchema),
  matchingController.listMatches,
);

router.get(
  '/invoice/:invoiceId',
  authorize([ROLES.SUPER_ADMIN, ROLES.CASE_MANAGER, ROLES.FINANCE_HEAD]),
  validate(invoiceIdParam),
  matchingController.getMatchReportByInvoice,
);

router.get(
  '/:id',
  authorize([ROLES.SUPER_ADMIN, ROLES.CASE_MANAGER, ROLES.FINANCE_HEAD]),
  validate(matchIdSchema),
  matchingController.getMatchReport,
);

router.patch(
  '/:id/approve',
  authorize([ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN]),
  validate(adminReviewSchema),
  matchingController.adminApproveMatch,
);

router.patch(
  '/:id/reject',
  authorize([ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN]),
  validate(adminRejectSchema),
  matchingController.adminRejectMatch,
);

router.patch(
  '/:id/return',
  authorize([ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN]),
  validate(adminRejectSchema),
  matchingController.returnMatchForCorrection,
);

export default router;
