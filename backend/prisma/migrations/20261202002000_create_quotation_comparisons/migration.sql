-- Sequence for quotation comparison numbers
CREATE SEQUENCE IF NOT EXISTS quotation_comparison_number_seq START WITH 1 INCREMENT BY 1;

-- Quotation comparisons linked to existing Product Requests, Vendors, Users, and Purchase Orders
CREATE TABLE IF NOT EXISTS "quotation_comparisons" (
  "id" TEXT NOT NULL,
  "comparison_number" TEXT NOT NULL,
  "product_request_id" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "requester_name" TEXT,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "recommended_vendor_id" TEXT,
  "recommended_quotation_id" TEXT,
  "recommended_amount" DECIMAL(14,2),
  "selection_reason" TEXT,
  "comparison_remarks" TEXT,
  "supporting_documents" JSONB,
  "recommended_by_id" TEXT,
  "recommended_at" TIMESTAMP(3),
  "required_approval_role" TEXT,
  "assigned_approver_id" TEXT,
  "submitted_by_id" TEXT,
  "submitted_at" TIMESTAMP(3),
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "rejected_by_id" TEXT,
  "rejected_at" TIMESTAMP(3),
  "approval_remarks" TEXT,
  "rejection_reason" TEXT,
  "return_reason" TEXT,
  "generated_po_id" TEXT,
  "po_generated_at" TIMESTAMP(3),
  "created_by_id" TEXT,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quotation_comparisons_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "quotation_comparisons_comparison_number_key" ON "quotation_comparisons"("comparison_number");
CREATE INDEX IF NOT EXISTS "quotation_comparisons_product_request_id_idx" ON "quotation_comparisons"("product_request_id");
CREATE INDEX IF NOT EXISTS "quotation_comparisons_status_idx" ON "quotation_comparisons"("status");
CREATE INDEX IF NOT EXISTS "quotation_comparisons_department_idx" ON "quotation_comparisons"("department");
CREATE INDEX IF NOT EXISTS "quotation_comparisons_assigned_approver_id_idx" ON "quotation_comparisons"("assigned_approver_id");
CREATE INDEX IF NOT EXISTS "quotation_comparisons_created_by_id_idx" ON "quotation_comparisons"("created_by_id");

-- Vendor quotations attached to a comparison
CREATE TABLE IF NOT EXISTS "vendor_quotations" (
  "id" TEXT NOT NULL,
  "comparison_id" TEXT NOT NULL,
  "vendor_id" TEXT NOT NULL,
  "quotation_number" TEXT NOT NULL,
  "quotation_date" TIMESTAMP(3) NOT NULL,
  "valid_until" TIMESTAMP(3) NOT NULL,
  "payment_terms" TEXT NOT NULL,
  "delivery_timeline" TEXT NOT NULL,
  "delivery_days" INTEGER,
  "warranty" TEXT,
  "warranty_months" INTEGER,
  "remarks" TEXT,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "discount_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "taxable_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "gst_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "delivery_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "other_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "grand_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "pdf_file_name" TEXT,
  "pdf_original_name" TEXT,
  "pdf_file_path" TEXT,
  "pdf_mime_type" TEXT,
  "pdf_file_size" INTEGER,
  "pdf_uploaded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vendor_quotations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "vendor_quotations_comparison_id_vendor_id_key" ON "vendor_quotations"("comparison_id", "vendor_id");
CREATE INDEX IF NOT EXISTS "vendor_quotations_comparison_id_idx" ON "vendor_quotations"("comparison_id");
CREATE INDEX IF NOT EXISTS "vendor_quotations_vendor_id_idx" ON "vendor_quotations"("vendor_id");
CREATE INDEX IF NOT EXISTS "vendor_quotations_quotation_number_idx" ON "vendor_quotations"("quotation_number");

-- Line items per vendor quotation
CREATE TABLE IF NOT EXISTS "quotation_line_items" (
  "id" TEXT NOT NULL,
  "quotation_id" TEXT NOT NULL,
  "line_number" INTEGER NOT NULL DEFAULT 1,
  "item_name" TEXT NOT NULL,
  "description" TEXT,
  "specifications" TEXT,
  "unit" TEXT,
  "quantity" DECIMAL(14,3) NOT NULL,
  "unit_price" DECIMAL(14,2) NOT NULL,
  "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "taxable_amount" DECIMAL(14,2) NOT NULL,
  "gst_rate" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "gst_amount" DECIMAL(14,2) NOT NULL,
  "delivery_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "other_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "final_amount" DECIMAL(14,2) NOT NULL,
  "is_missing" BOOLEAN NOT NULL DEFAULT false,
  "spec_difference" TEXT,
  "is_incomplete" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quotation_line_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "quotation_line_items_quotation_id_idx" ON "quotation_line_items"("quotation_id");

-- Purchase Order link columns
ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "quotation_comparison_id" TEXT;
ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "selected_quotation_id" TEXT;
CREATE INDEX IF NOT EXISTS "purchase_orders_quotation_comparison_id_idx" ON "purchase_orders"("quotation_comparison_id");

-- Foreign Keys
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotation_comparisons_product_request_id_fkey') THEN
    ALTER TABLE "quotation_comparisons" ADD CONSTRAINT "quotation_comparisons_product_request_id_fkey"
      FOREIGN KEY ("product_request_id") REFERENCES "product_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotation_comparisons_recommended_vendor_id_fkey') THEN
    ALTER TABLE "quotation_comparisons" ADD CONSTRAINT "quotation_comparisons_recommended_vendor_id_fkey"
      FOREIGN KEY ("recommended_vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotation_comparisons_created_by_id_fkey') THEN
    ALTER TABLE "quotation_comparisons" ADD CONSTRAINT "quotation_comparisons_created_by_id_fkey"
      FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendor_quotations_comparison_id_fkey') THEN
    ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_comparison_id_fkey"
      FOREIGN KEY ("comparison_id") REFERENCES "quotation_comparisons"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendor_quotations_vendor_id_fkey') THEN
    ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_vendor_id_fkey"
      FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotation_line_items_quotation_id_fkey') THEN
    ALTER TABLE "quotation_line_items" ADD CONSTRAINT "quotation_line_items_quotation_id_fkey"
      FOREIGN KEY ("quotation_id") REFERENCES "vendor_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_quotation_comparison_id_fkey') THEN
    ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_quotation_comparison_id_fkey"
      FOREIGN KEY ("quotation_comparison_id") REFERENCES "quotation_comparisons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_selected_quotation_id_fkey') THEN
    ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_selected_quotation_id_fkey"
      FOREIGN KEY ("selected_quotation_id") REFERENCES "vendor_quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
