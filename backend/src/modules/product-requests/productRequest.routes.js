import express from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import authorize from '../../middleware/authorize.middleware.js';
import validate from '../../middleware/validate.middleware.js';
import { PERMISSION_KEYS } from '../auth/role-permissions.js';
import { ROLES } from '../../zodSchema/index.js';
import productRequestController from './productRequest.controller.js';
import { uploadProductRequestAttachments } from './productRequest.upload.js';
import {
  approveProductRequestSchema,
  blockProductRequestSchema,
  clarifyProductRequestSchema,
  createProductRequestSchema,
  holdProductRequestSchema,
  listProductRequestsSchema,
  productRequestIdSchema,
  rejectProductRequestSchema,
  resubmitProductRequestSchema,
} from './productRequest.validation.js';

const router = express.Router();

const VIEW_ACCESS = [
  PERMISSION_KEYS.VIEW_PRODUCT_REQUESTS,
  ROLES.SUPER_ADMIN,
  ROLES.CASE_MANAGER,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
];

const CREATE_ACCESS = [
  PERMISSION_KEYS.MANAGE_PRODUCT_REQUESTS,
  ROLES.SUPER_ADMIN,
  ROLES.CASE_MANAGER,
];

const APPROVAL_ACCESS = [
  PERMISSION_KEYS.APPROVE_PRODUCT_REQUESTS,
  ROLES.SUPER_ADMIN,
  ROLES.TEAM_LEAD,
  ROLES.MANAGER,
  ROLES.FINANCE_HEAD,
];

router.use(protect);

router.get(
  '/',
  authorize(VIEW_ACCESS),
  validate(listProductRequestsSchema),
  productRequestController.list,
);

router.get(
  '/:id',
  authorize(VIEW_ACCESS),
  validate(productRequestIdSchema),
  productRequestController.getById,
);

router.post(
  '/',
  authorize(CREATE_ACCESS),
  uploadProductRequestAttachments.array('attachments', 5),
  validate(createProductRequestSchema),
  productRequestController.create,
);

router.put(
  '/:id/resubmit',
  authorize(CREATE_ACCESS),
  uploadProductRequestAttachments.array('attachments', 5),
  validate(resubmitProductRequestSchema),
  productRequestController.resubmit,
);

router.post(
  '/:id/approve',
  authorize(APPROVAL_ACCESS),
  validate(approveProductRequestSchema),
  productRequestController.approve,
);

router.post(
  '/:id/reject',
  authorize(APPROVAL_ACCESS),
  validate(rejectProductRequestSchema),
  productRequestController.reject,
);

router.post(
  '/:id/clarify',
  authorize(APPROVAL_ACCESS),
  validate(clarifyProductRequestSchema),
  productRequestController.requestClarification,
);

router.post(
  '/:id/hold',
  authorize(APPROVAL_ACCESS),
  validate(holdProductRequestSchema),
  productRequestController.hold,
);

router.post(
  '/:id/block',
  authorize(APPROVAL_ACCESS),
  validate(blockProductRequestSchema),
  productRequestController.block,
);

export default router;
