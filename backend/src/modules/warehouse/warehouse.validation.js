import { z } from 'zod';
import {
  STOCK_STATUS,
  INWARD_CONDITION,
  OUTWARD_PURPOSE,
  ADJUSTMENT_REASON,
  REPORT_TYPES,
} from './warehouse.constants.js';

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid ID - must be a valid UUID'),
});

const numberInput = (schema) =>
  z.preprocess((value) => {
    if (value === '' || value === null || value === undefined) return undefined;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : Number.NaN;
  }, schema);

const optionalString = z.preprocess(
  (val) => (val === null || val === '' ? undefined : val),
  z.string().trim().optional(),
);

// ─── Warehouse Schemas ────────────────────────────────────────────────────────

export const createWarehouseSchema = z.object({
  body: z.object({
    code: z.string().trim().min(2, 'Warehouse code must be at least 2 characters').toUpperCase(),
    name: z.string().trim().min(2, 'Warehouse name is required'),
    address: optionalString,
    city: optionalString,
    state: optionalString,
    country: optionalString.default('India'),
    zip_code: optionalString,
    contact_person: optionalString,
    contact_email: z.preprocess((val) => (val === '' ? undefined : val), z.string().email('Invalid email address').optional()),
    contact_phone: optionalString,
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  }),
});

export const updateWarehouseSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    code: z.string().trim().min(2).toUpperCase().optional(),
    name: z.string().trim().min(2).optional(),
    address: optionalString,
    city: optionalString,
    state: optionalString,
    country: optionalString,
    zip_code: optionalString,
    contact_person: optionalString,
    contact_email: z.preprocess((val) => (val === '' ? undefined : val), z.string().email().optional()),
    contact_phone: optionalString,
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  }),
});

// ─── Item Schemas ─────────────────────────────────────────────────────────────

export const createItemSchema = z.object({
  body: z.object({
    item_code: z.string().trim().min(2, 'SKU/Item Code is required').toUpperCase(),
    item_name: z.string().trim().min(2, 'Item name is required'),
    category: z.string().trim().min(1, 'Category is required'),
    description: optionalString,
    uom: z.string().trim().default('PCS'),
    minimum_stock_level: numberInput(z.number().min(0, 'Minimum stock level must be >= 0').default(0)),
    reorder_level: numberInput(z.number().min(0, 'Reorder level must be >= 0').default(0)),
    unit_price: numberInput(z.number().min(0, 'Unit price must be >= 0').optional().default(0)),
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  }),
});

export const updateItemSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    item_code: z.string().trim().min(2).toUpperCase().optional(),
    item_name: z.string().trim().min(2).optional(),
    category: z.string().trim().min(1).optional(),
    description: optionalString,
    uom: z.string().trim().optional(),
    minimum_stock_level: numberInput(z.number().min(0).optional()),
    reorder_level: numberInput(z.number().min(0).optional()),
    unit_price: numberInput(z.number().min(0).optional()),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  }),
});

// ─── Stock Inward Schemas ─────────────────────────────────────────────────────

export const createInwardSchema = z.object({
  body: z.object({
    warehouse_id: z.string().uuid('Valid warehouse ID is required'),
    vendor_id: optionalString,
    purchase_order_id: optionalString,
    goods_receipt_note_id: optionalString,
    received_date: z.preprocess((val) => (val ? new Date(val) : new Date()), z.date().optional()),
    received_condition: z.enum(Object.values(INWARD_CONDITION)).default(INWARD_CONDITION.GOOD),
    remarks: optionalString,
    document_url: optionalString,
    items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        quantity: numberInput(z.number().positive('Quantity must be greater than 0')),
        unit_price: numberInput(z.number().min(0).optional()),
        batch_number: optionalString,
        expiry_date: z.preprocess((val) => (val ? new Date(val) : undefined), z.date().optional()),
        remarks: optionalString,
      })
    ).min(1, 'At least one item is required for stock inward'),
  }),
});

// ─── Stock Outward Schemas ────────────────────────────────────────────────────

export const createOutwardSchema = z.object({
  body: z.object({
    warehouse_id: z.string().uuid('Valid warehouse ID is required'),
    issue_date: z.preprocess((val) => (val ? new Date(val) : new Date()), z.date().optional()),
    receiving_department: optionalString,
    receiving_person: optionalString,
    purpose: z.enum(Object.values(OUTWARD_PURPOSE)).default(OUTWARD_PURPOSE.INTERNAL_USE),
    remarks: optionalString,
    items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        quantity: numberInput(z.number().positive('Quantity must be greater than 0')),
        remarks: optionalString,
      })
    ).min(1, 'At least one item is required for stock outward'),
  }),
});

// ─── Stock Transfer Schemas ───────────────────────────────────────────────────

export const createTransferSchema = z.object({
  body: z.object({
    source_warehouse_id: z.string().uuid('Valid source warehouse is required'),
    destination_warehouse_id: z.string().uuid('Valid destination warehouse is required'),
    required_date: z.preprocess((val) => (val ? new Date(val) : undefined), z.date().optional()),
    reason: optionalString,
    remarks: optionalString,
    items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        requested_quantity: numberInput(z.number().positive('Requested quantity must be greater than 0')),
        remarks: optionalString,
      })
    ).min(1, 'At least one item is required for stock transfer'),
  }),
});

export const approveTransferSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    approved_items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        approved_quantity: numberInput(z.number().min(0, 'Approved quantity must be >= 0')),
      })
    ).optional(),
    remarks: optionalString,
  }),
});

export const rejectTransferSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    rejection_reason: z.string().trim().min(3, 'Rejection reason is required'),
  }),
});

export const dispatchTransferSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    dispatched_items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        dispatched_quantity: numberInput(z.number().positive('Dispatched quantity must be > 0')),
      })
    ).optional(),
    remarks: optionalString,
  }),
});

export const receiveTransferSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    received_items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        received_quantity: numberInput(z.number().positive('Received quantity must be > 0')),
      })
    ).optional(),
    remarks: optionalString,
  }),
});

export const cancelTransferSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    cancellation_reason: z.string().trim().min(3, 'Cancellation reason is required'),
  }),
});

// ─── Stock Adjustment Schemas ─────────────────────────────────────────────────

export const requestAdjustmentSchema = z.object({
  body: z.object({
    warehouse_id: z.string().uuid('Valid warehouse ID is required'),
    reason: z.enum(Object.values(ADJUSTMENT_REASON)),
    remarks: optionalString,
    items: z.array(
      z.object({
        item_id: z.string().uuid('Valid item ID is required'),
        adjustment_quantity: numberInput(z.number()), // Can be positive or negative
        remarks: optionalString,
      })
    ).min(1, 'At least one item is required for adjustment'),
  }),
});

export const approveAdjustmentSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    remarks: optionalString,
  }),
});

export const rejectAdjustmentSchema = z.object({
  params: uuidParamSchema,
  body: z.object({
    rejection_reason: z.string().trim().min(3, 'Rejection reason is required'),
  }),
});

// ─── Query Schemas ────────────────────────────────────────────────────────────

export const paginationQuerySchema = z.object({
  query: z.object({
    page: numberInput(z.number().int().min(1).optional().default(1)),
    limit: numberInput(z.number().int().min(1).max(200).optional().default(20)),
    search: optionalString,
    status: optionalString,
    warehouse_id: optionalString,
    category: optionalString,
    item_id: optionalString,
    startDate: optionalString,
    endDate: optionalString,
    sortBy: optionalString.default('created_at'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

export const reportQuerySchema = z.object({
  query: z.object({
    reportType: z.enum(Object.values(REPORT_TYPES)),
    warehouse_id: optionalString,
    category: optionalString,
    item_id: optionalString,
    startDate: optionalString,
    endDate: optionalString,
    format: z.enum(['json', 'xlsx', 'csv']).default('json'),
  }),
});

export const idParamSchema = z.object({
  params: uuidParamSchema,
});
