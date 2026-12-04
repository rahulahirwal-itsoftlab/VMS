import { z } from 'zod';
import {
  PRODUCT_REQUEST_PRIORITY,
  PRODUCT_REQUEST_STATUS,
} from './productRequest.constants.js';

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid Product Request ID format.'),
});

const numberInput = (schema) =>
  z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : Number(val)),
    schema,
  );

export const listProductRequestsSchema = z.object({
  query: z.object({
    page: numberInput(z.number().int().min(1)).optional().default(1),
    limit: numberInput(z.number().int().min(1).max(100)).optional().default(10),
    search: z.string().trim().optional(),
    department: z.string().trim().optional(),
    status: z.string().trim().optional(),
    priority: z.string().trim().optional(),
    startDate: z.string().trim().optional(),
    endDate: z.string().trim().optional(),
  }),
});

export const productRequestIdSchema = z.object({
  params: uuidParamSchema,
});

const requestBodySchema = z.object({
  requesterName: z.string().trim().min(1, 'Requester name is required.').max(120),
  requesterEmail: z.string().trim().email('Invalid requester email.').optional().or(z.literal('')),
  department: z.string().trim().min(1, 'Department is required.').max(120),
  productName: z.string().trim().min(1, 'Product name is required.').max(200),
  productCode: z.string().trim().max(80).optional().or(z.literal('')),
  productDescription: z.string().trim().max(2000).optional().or(z.literal('')),
  unit: z.string().trim().max(40).optional().or(z.literal('')),
  quantity: numberInput(
    z.number({ invalid_type_error: 'Quantity must be a valid number.' })
      .positive('Quantity must be greater than zero.'),
  ),
  estimatedUnitPrice: numberInput(
    z.number({ invalid_type_error: 'Estimated unit price must be a valid number.' })
      .nonnegative('Estimated unit price cannot be negative.'),
  ),
  currency: z.enum(['INR', 'USD', 'EUR']).optional().default('INR'),
  priority: z
    .enum([
      PRODUCT_REQUEST_PRIORITY.LOW,
      PRODUCT_REQUEST_PRIORITY.MEDIUM,
      PRODUCT_REQUEST_PRIORITY.HIGH,
      PRODUCT_REQUEST_PRIORITY.URGENT,
    ])
    .optional()
    .default(PRODUCT_REQUEST_PRIORITY.MEDIUM),
  requiredDate: z.preprocess(
    (val) => (val ? new Date(val) : undefined),
    z.date({ required_error: 'Required delivery date is required.', invalid_type_error: 'Invalid required date.' }),
  ),
  businessJustification: z.string().trim().min(3, 'Business justification is required.').max(2000),
  status: z.enum(Object.values(PRODUCT_REQUEST_STATUS)).optional(),
});

export const createProductRequestSchema = z.object({
  body: requestBodySchema,
});

export const resubmitProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: requestBodySchema.partial().extend({
    remarks: z.string().trim().max(1000).optional(),
  }),
});

export const approveProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    remarks: z.string().trim().max(1000).optional().default(''),
  }).optional().default({}),
});

export const rejectProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    rejectionReason: z
      .string({ required_error: 'Rejection reason is required.' })
      .trim()
      .min(3, 'Rejection reason must be at least 3 characters.')
      .max(1000),
  }),
});

export const clarifyProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    remarks: z
      .string({ required_error: 'Clarification note is required.' })
      .trim()
      .min(3, 'Clarification note must be at least 3 characters.')
      .max(1000),
  }),
});

export const holdProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    reason: z
      .string({ required_error: 'Hold reason is required.' })
      .trim()
      .min(3, 'Hold reason must be at least 3 characters.')
      .max(1000),
  }),
});

export const blockProductRequestSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    reason: z
      .string({ required_error: 'Block reason is required.' })
      .trim()
      .min(3, 'Block reason must be at least 3 characters.')
      .max(1000),
  }),
});
