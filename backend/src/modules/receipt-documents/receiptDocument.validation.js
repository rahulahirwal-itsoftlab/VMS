import { z } from 'zod';
import {
  ATTACHMENT_CATEGORY_LIST,
  GOODS_CONDITION_LIST,
} from './receiptDocument.constants.js';

const optionalTrimmedString = (max = 500) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : String(v).trim()),
    z.string().max(max).optional(),
  );

const nonNegativeNumber = z.coerce
  .number()
  .finite()
  .min(0, 'Value must be 0 or greater');

export const receiptItemInputSchema = z.object({
  id: z.string().uuid().optional(),
  item_code: optionalTrimmedString(100),
  item_name: z.string().trim().min(1, 'Item name is required').max(255),
  description: optionalTrimmedString(1000),
  unit: optionalTrimmedString(50).default('PCS'),
  inventory_item_id: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : String(v)),
    z.string().uuid().optional(),
  ),
  ordered_quantity: nonNegativeNumber,
  received_quantity: nonNegativeNumber,
  accepted_quantity: nonNegativeNumber.default(0),
  rejected_quantity: nonNegativeNumber.default(0),
  damaged_quantity: nonNegativeNumber.default(0),
  defective_quantity: nonNegativeNumber.default(0),
  unit_price: nonNegativeNumber.default(0),
  gst_amount: nonNegativeNumber.default(0),
  item_condition: z.enum(GOODS_CONDITION_LIST).default('GOOD_CONDITION'),
  inspection_remarks: optionalTrimmedString(1000),
  remarks: optionalTrimmedString(1000),
});

export const createReceiptDocumentSchema = z.object({
  purchaseOrderId: z.string().uuid('Valid Purchase Order ID is required'),
  warehouseId: z.string().uuid('Valid Receiving Warehouse is required'),
  receiptDate: z.string().optional(),
  deliveryDate: z.string().optional(),
  receivedBy: optionalTrimmedString(255),
  deliveryChallanNo: optionalTrimmedString(120),
  deliveryChallanId: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : String(v)),
    z.string().uuid().optional(),
  ),
  vendorInvoiceNo: optionalTrimmedString(120),
  deliveryReference: optionalTrimmedString(255),
  goodsCondition: z.enum(GOODS_CONDITION_LIST).default('GOOD_CONDITION'),
  department: optionalTrimmedString(150),
  requestedBy: optionalTrimmedString(150),
  remarks: optionalTrimmedString(2000),
  submitImmediately: z.coerce.boolean().optional().default(false),
  items: z.array(receiptItemInputSchema).min(1, 'At least one receipt line item is required'),
});

export const updateReceiptDocumentSchema = createReceiptDocumentSchema.partial({
  purchaseOrderId: true,
  warehouseId: true,
  items: true,
});

export const listReceiptDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: optionalTrimmedString(150),
  vendorId: z.string().uuid().optional(),
  department: optionalTrimmedString(150),
  warehouseId: z.string().uuid().optional(),
  status: optionalTrimmedString(60),
  purchaseOrderId: z.string().uuid().optional(),
  dateFrom: optionalTrimmedString(40),
  dateTo: optionalTrimmedString(40),
});

export const verifyApproveReceiptSchema = z.object({
  remarks: optionalTrimmedString(2000),
  items: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        item_name: optionalTrimmedString(255),
        accepted_quantity: nonNegativeNumber,
        rejected_quantity: nonNegativeNumber.default(0),
        damaged_quantity: nonNegativeNumber.default(0),
        defective_quantity: nonNegativeNumber.default(0),
        item_condition: z.enum(GOODS_CONDITION_LIST).optional(),
        inspection_remarks: optionalTrimmedString(1000),
      }),
    )
    .optional(),
});

export const verifyRejectReceiptSchema = z.object({
  reason: z.string().trim().min(3, 'Rejection reason must be at least 3 characters').max(2000),
  remarks: optionalTrimmedString(2000),
});

export const verifyReturnReceiptSchema = z.object({
  reason: z.string().trim().min(3, 'Return reason must be at least 3 characters').max(2000),
  remarks: optionalTrimmedString(2000),
});

export const verifyHoldReceiptSchema = z.object({
  reason: z.string().trim().min(3, 'Hold reason must be at least 3 characters').max(2000),
  remarks: optionalTrimmedString(2000),
});

export const cancelReceiptSchema = z.object({
  reason: optionalTrimmedString(1000),
});

export const uploadAttachmentBodySchema = z.object({
  category: z.enum(ATTACHMENT_CATEGORY_LIST).default('SUPPORTING_DOCUMENT'),
});
