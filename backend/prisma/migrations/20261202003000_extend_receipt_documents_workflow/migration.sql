-- Extend goods_receipt_notes and goods_receipt_items for Receipt Document workflow and inventory integration
ALTER TABLE "goods_receipt_notes"
  ADD COLUMN IF NOT EXISTS "warehouse_id" TEXT,
  ADD COLUMN IF NOT EXISTS "department" TEXT,
  ADD COLUMN IF NOT EXISTS "requested_by" TEXT,
  ADD COLUMN IF NOT EXISTS "vendor_invoice_no" TEXT,
  ADD COLUMN IF NOT EXISTS "delivery_reference" TEXT,
  ADD COLUMN IF NOT EXISTS "goods_condition" TEXT DEFAULT 'GOOD_CONDITION',
  ADD COLUMN IF NOT EXISTS "supporting_documents" JSONB,
  ADD COLUMN IF NOT EXISTS "required_approval_role" TEXT,
  ADD COLUMN IF NOT EXISTS "assigned_approver_id" TEXT,
  ADD COLUMN IF NOT EXISTS "submitted_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "reviewed_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rejected_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approval_remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "return_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "updated_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "inventory_posting_status" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "inventory_posted_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "inventory_error" TEXT,
  ADD COLUMN IF NOT EXISTS "stock_inward_id" TEXT;

CREATE INDEX IF NOT EXISTS "goods_receipt_notes_warehouse_id_idx" ON "goods_receipt_notes"("warehouse_id");
CREATE INDEX IF NOT EXISTS "goods_receipt_notes_status_idx" ON "goods_receipt_notes"("status");
CREATE INDEX IF NOT EXISTS "goods_receipt_notes_assigned_approver_id_idx" ON "goods_receipt_notes"("assigned_approver_id");
CREATE INDEX IF NOT EXISTS "goods_receipt_notes_inventory_posting_status_idx" ON "goods_receipt_notes"("inventory_posting_status");

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_warehouse_id_fkey"
    FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_assigned_approver_id_fkey"
    FOREIGN KEY ("assigned_approver_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_submitted_by_id_fkey"
    FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_reviewed_by_id_fkey"
    FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_approved_by_id_fkey"
    FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_rejected_by_id_fkey"
    FOREIGN KEY ("rejected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_updated_by_id_fkey"
    FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "goods_receipt_items"
  ADD COLUMN IF NOT EXISTS "item_code" TEXT,
  ADD COLUMN IF NOT EXISTS "unit" TEXT DEFAULT 'PCS',
  ADD COLUMN IF NOT EXISTS "inventory_item_id" TEXT,
  ADD COLUMN IF NOT EXISTS "previously_received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pending_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "item_condition" TEXT DEFAULT 'GOOD_CONDITION',
  ADD COLUMN IF NOT EXISTS "inspection_remarks" TEXT;

CREATE INDEX IF NOT EXISTS "goods_receipt_items_inventory_item_id_idx" ON "goods_receipt_items"("inventory_item_id");

DO $$ BEGIN
  ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_inventory_item_id_fkey"
    FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "receipt_attachments" (
  "id" TEXT NOT NULL,
  "goods_receipt_note_id" TEXT NOT NULL,
  "purchase_order_id" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "original_file_name" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "storage_path" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "file_size" INTEGER NOT NULL,
  "uploaded_by_id" TEXT,
  "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "receipt_attachments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "receipt_attachments_goods_receipt_note_id_idx" ON "receipt_attachments"("goods_receipt_note_id");
CREATE INDEX IF NOT EXISTS "receipt_attachments_purchase_order_id_idx" ON "receipt_attachments"("purchase_order_id");
CREATE INDEX IF NOT EXISTS "receipt_attachments_category_idx" ON "receipt_attachments"("category");

DO $$ BEGIN
  ALTER TABLE "receipt_attachments" ADD CONSTRAINT "receipt_attachments_goods_receipt_note_id_fkey"
    FOREIGN KEY ("goods_receipt_note_id") REFERENCES "goods_receipt_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "receipt_attachments" ADD CONSTRAINT "receipt_attachments_purchase_order_id_fkey"
    FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "receipt_attachments" ADD CONSTRAINT "receipt_attachments_uploaded_by_id_fkey"
    FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
