import express from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import authorize from '../../middleware/authorize.middleware.js';
import validate from '../../middleware/validate.middleware.js';
import { PERMISSION_KEYS } from '../auth/role-permissions.js';
import { ROLES } from '../../zodSchema/index.js';
import quotationComparisonController from './quotationComparison.controller.js';
import {
  uploadQuotationPdf,
  uploadSupportingDocuments,
} from './quotationComparison.upload.js';
import {
  approveComparisonSchema,
  cancelComparisonSchema,
  comparisonIdSchema,
  createComparisonSchema,
  generatePoFromComparisonSchema,
  holdComparisonSchema,
  listComparisonsSchema,
  quotationParamSchema,
  recommendVendorSchema,
  rejectComparisonSchema,
  returnComparisonSchema,
  submitComparisonSchema,
  supportingDocParamSchema,
  updateComparisonSchema,
  upsertQuotationSchema,
} from './quotationComparison.validation.js';

const router = express.Router();

const VIEW_ACCESS = [
  PERMISSION_KEYS.VIEW_QUOTATION_COMPARISONS,
  ROLES.SUPER_ADMIN,
  ROLES.CASE_MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
];

const MANAGE_ACCESS = [
  PERMISSION_KEYS.MANAGE_QUOTATION_COMPARISONS,
  ROLES.SUPER_ADMIN,
  ROLES.CASE_MANAGER,
];

const APPROVAL_ACCESS = [
  PERMISSION_KEYS.APPROVE_QUOTATION_COMPARISONS,
  ROLES.SUPER_ADMIN,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
];

router.use(protect);

// Existing approval configuration & number generation lookups (non-ID routes BEFORE /:id)
router.get('/approval-config', authorize(VIEW_ACCESS), quotationComparisonController.getApprovalConfig);
router.get('/next-quotation-number', authorize(MANAGE_ACCESS), quotationComparisonController.getNextQuotationNumber);

router.get(
  '/',
  authorize(VIEW_ACCESS),
  validate(listComparisonsSchema),
  quotationComparisonController.list,
);

router.get(
  '/:id',
  authorize(VIEW_ACCESS),
  validate(comparisonIdSchema),
  quotationComparisonController.getById,
);

router.post(
  '/',
  authorize(MANAGE_ACCESS),
  validate(createComparisonSchema),
  quotationComparisonController.create,
);

router.put(
  '/:id',
  authorize(MANAGE_ACCESS),
  validate(updateComparisonSchema),
  quotationComparisonController.update,
);

router.post(
  '/:id/quotations',
  authorize(MANAGE_ACCESS),
  uploadQuotationPdf,
  validate(upsertQuotationSchema),
  quotationComparisonController.upsertQuotation,
);

router.put(
  '/:id/quotations/:quotationId',
  authorize(MANAGE_ACCESS),
  uploadQuotationPdf,
  validate(upsertQuotationSchema),
  quotationComparisonController.upsertQuotation,
);

router.delete(
  '/:id/quotations/:quotationId',
  authorize(MANAGE_ACCESS),
  validate(quotationParamSchema),
  quotationComparisonController.deleteQuotation,
);

router.post(
  '/:id/recommend',
  authorize(MANAGE_ACCESS),
  uploadSupportingDocuments,
  validate(recommendVendorSchema),
  quotationComparisonController.recommendVendor,
);

router.post(
  '/:id/submit',
  authorize(MANAGE_ACCESS),
  validate(submitComparisonSchema),
  quotationComparisonController.submit,
);

router.post(
  '/:id/review',
  authorize(APPROVAL_ACCESS),
  validate(comparisonIdSchema),
  quotationComparisonController.startReview,
);

router.post(
  '/:id/approve',
  authorize(APPROVAL_ACCESS),
  validate(approveComparisonSchema),
  quotationComparisonController.approve,
);

router.post(
  '/:id/reject',
  authorize(APPROVAL_ACCESS),
  validate(rejectComparisonSchema),
  quotationComparisonController.reject,
);

router.post(
  '/:id/hold',
  authorize(APPROVAL_ACCESS),
  validate(holdComparisonSchema),
  quotationComparisonController.hold,
);

router.post(
  '/:id/return',
  authorize(APPROVAL_ACCESS),
  validate(returnComparisonSchema),
  quotationComparisonController.returnForCorrection,
);

router.post(
  '/:id/cancel',
  authorize(MANAGE_ACCESS),
  validate(cancelComparisonSchema),
  quotationComparisonController.cancel,
);

router.post(
  '/:id/generate-po',
  authorize([PERMISSION_KEYS.MANAGE_PURCHASE_ORDERS, ROLES.SUPER_ADMIN, ROLES.CASE_MANAGER]),
  validate(generatePoFromComparisonSchema),
  quotationComparisonController.generatePurchaseOrder,
);

// Protected PDF preview & download routes (not publicly static-served)
router.get(
  '/:id/quotations/:quotationId/document',
  authorize(VIEW_ACCESS),
  validate(quotationParamSchema),
  quotationComparisonController.downloadQuotationDocument,
);

router.get(
  '/:id/supporting-documents/:docId',
  authorize(VIEW_ACCESS),
  validate(supportingDocParamSchema),
  quotationComparisonController.downloadSupportingDocument,
);

export default router;
