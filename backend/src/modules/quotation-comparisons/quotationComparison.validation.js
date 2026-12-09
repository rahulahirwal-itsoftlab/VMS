import { z } from 'zod';
import {
  COMPARISON_STATUS,
  QUOTATION_ALLOWED_CURRENCIES,
} from './quotationComparison.constants.js';

const uuidParam = z.string().uuid('Invalid identifier format.');

const numberInput = (schema) =>
  z.preprocess((val) => {
    if (val === '' || val === null || val === undefined) return undefined;
    const numeric = Number(val);
    return Number.isFinite(numeric) ? numeric : Number.NaN;
  }, schema);

const boolInput = z.preprocess((val) => {
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === '1' || val === 1) return true;
  if (val === 'false' || val === '0' || val === 0 || val === '' || val === undefined || val === null) {
    return false;
  }
  return Boolean(val);
}, z.boolean());

const jsonOrValue = (schema) =>
  z.preprocess((val) => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return [];
      try {
        return JSON.parse(trimmed);
      } catch {
        return val;
      }
    }
    return val;
  }, schema);

export const listComparisonsSchema = z.object({
  query: z.object({
    page: numberInput(z.number().int().min(1)).optional().default(1),
    limit: numberInput(z.number().int().min(1).max(100)).optional().default(10),
    search: z.string().trim().optional(),
    department: z.string().trim().optional(),
    status: z.enum(['', ...Object.values(COMPARISON_STATUS)]).optional(),
    startDate: z.string().trim().optional(),
    endDate: z.string().trim().optional(),
  }),
});

export const comparisonIdSchema = z.object({
  params: z.object({
    id: uuidParam,
  }),
});

export const quotationParamSchema = z.object({
  params: z.object({
    id: uuidParam,
    quotationId: uuidParam,
  }),
});

export const supportingDocParamSchema = z.object({
  params: z.object({
    id: uuidParam,
    docId: z.string().trim().min(1),
  }),
});

export const quotationLineItemSchema = z.object({
  lineNumber: numberInput(z.number().int().min(1)).optional(),
  itemName: z.string({ required_error: 'Item name is required.' }).trim().min(1, 'Item name is required.').max(200),
  description: z.string().trim().max(1000).optional().or(z.literal('')),
  specifications: z.string().trim().max(1000).optional().or(z.literal('')),
  unit: z.string().trim().max(40).optional().or(z.literal('')),
  quantity: numberInput(
    z.number({ invalid_type_error: 'Quantity must be a valid number.' })
      .positive('Quantity must be greater than zero.'),
  ),
  unitPrice: numberInput(
    z.number({ invalid_type_error: 'Unit price must be a valid number.' })
      .nonnegative('Unit price cannot be negative.'),
  ),
  discount: numberInput(
    z.number({ invalid_type_error: 'Discount must be a valid number.' })
      .nonnegative('Discount cannot be negative.'),
  ).optional().default(0),
  gstRate: numberInput(
    z.number({ invalid_type_error: 'GST rate must be a valid number.' })
      .min(0, 'GST rate cannot be negative.')
      .max(100, 'GST rate cannot exceed 100%.'),
  ).optional().default(0),
  deliveryCharges: numberInput(
    z.number({ invalid_type_error: 'Delivery charges must be a valid number.' })
      .nonnegative('Delivery charges cannot be negative.'),
  ).optional().default(0),
  otherCharges: numberInput(
    z.number({ invalid_type_error: 'Other charges must be a valid number.' })
      .nonnegative('Other charges cannot be negative.'),
  ).optional().default(0),
  isMissing: boolInput.optional().default(false),
  specDifference: z.string().trim().max(500).optional().or(z.literal('')),
  isIncomplete: boolInput.optional().default(false),
});

export const createComparisonSchema = z.object({
  body: z.object({
    productRequestId: z.string({ required_error: 'Purchase Request is required.' }).uuid('Invalid Purchase Request ID.'),
    comparisonRemarks: z.string().trim().max(2000).optional().or(z.literal('')),
    currency: z.enum(QUOTATION_ALLOWED_CURRENCIES).optional().default('INR'),
  }),
});

export const updateComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    productRequestId: z.string().uuid('Invalid Purchase Request ID.').optional(),
    comparisonRemarks: z.string().trim().max(2000).optional().or(z.literal('')),
    currency: z.enum(QUOTATION_ALLOWED_CURRENCIES).optional(),
  }),
});

export const upsertQuotationSchema = z.object({
  params: z.object({
    id: uuidParam,
    quotationId: uuidParam.optional(),
  }),
  body: z.object({
    vendorId: z.string({ required_error: 'Vendor is required.' }).uuid('Invalid Vendor ID.'),
    quotationNumber: z.string().trim().max(120).optional().or(z.literal('')),
    quotationDate: z.preprocess(
      (val) => (val ? new Date(val) : undefined),
      z.date({ required_error: 'Quotation date is required.', invalid_type_error: 'Invalid quotation date.' }),
    ),
    validUntil: z.preprocess(
      (val) => (val ? new Date(val) : undefined),
      z.date({ required_error: 'Quotation validity date is required.', invalid_type_error: 'Invalid validity date.' }),
    ),
    paymentTerms: z.string({ required_error: 'Payment terms are required.' }).trim().min(1, 'Payment terms are required.').max(300),
    deliveryTimeline: z.string({ required_error: 'Delivery timeline is required.' }).trim().min(1, 'Delivery timeline is required.').max(200),
    deliveryDays: numberInput(z.number().int().min(0).max(3650)).optional(),
    warranty: z.string().trim().max(200).optional().or(z.literal('')),
    warrantyMonths: numberInput(z.number().int().min(0).max(600)).optional(),
    remarks: z.string().trim().max(2000).optional().or(z.literal('')),
    currency: z.enum(QUOTATION_ALLOWED_CURRENCIES).optional().default('INR'),
    items: jsonOrValue(
      z.array(quotationLineItemSchema).min(1, 'At least one quoted line item is required.'),
    ),
  }).refine(
    (data) => data.validUntil >= data.quotationDate,
    { message: 'Valid Until date cannot be earlier than Quotation Date.', path: ['validUntil'] },
  ),
});

export const recommendVendorSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    recommendedVendorId: z.string({ required_error: 'Recommended vendor is required.' }).uuid('Invalid recommended vendor ID.'),
    recommendedQuotationId: z.string({ required_error: 'Recommended quotation is required.' }).uuid('Invalid recommended quotation ID.'),
    selectionReason: z.string({ required_error: 'Selection reason is required.' }).trim().min(3, 'Selection reason must be at least 3 characters.').max(2000),
    comparisonRemarks: z.string().trim().max(2000).optional().or(z.literal('')),
  }),
});

export const submitComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    remarks: z.string().trim().max(1000).optional().default(''),
  }).optional().default({}),
});

export const approveComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    remarks: z.string().trim().max(1000).optional().default(''),
  }).optional().default({}),
});

export const rejectComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    rejectionReason: z
      .string({ required_error: 'Rejection reason is required.' })
      .trim()
      .min(3, 'Rejection reason must be at least 3 characters.')
      .max(1000),
  }),
});

export const holdComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    holdReason: z
      .string({ required_error: 'Hold reason is required.' })
      .trim()
      .min(3, 'Hold reason must be at least 3 characters.')
      .max(1000),
  }),
});

export const returnComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    returnReason: z
      .string({ required_error: 'Return reason is required.' })
      .trim()
      .min(3, 'Return reason must be at least 3 characters.')
      .max(1000),
  }),
});

export const cancelComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    remarks: z.string().trim().max(1000).optional().default(''),
  }).optional().default({}),
});

export const generatePoFromComparisonSchema = z.object({
  params: z.object({ id: uuidParam }),
  body: z.object({
    orderDate: z.string().trim().optional(),
    expectedDeliveryDate: z.string().trim().optional(),
    deliveryAddress: z.string().trim().max(1000).optional(),
    billingAddress: z.string().trim().max(1000).optional(),
    paymentTerms: z.string().trim().max(300).optional(),
    paymentType: z.enum(['ONE_TIME', 'INSTALLMENT']).optional().default('ONE_TIME'),
    installmentDurationMonths: numberInput(z.number().int().min(1).max(60)).optional(),
    notes: z.string().trim().max(2000).optional(),
  }).optional().default({}),
});
