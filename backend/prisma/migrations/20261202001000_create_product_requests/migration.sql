CREATE SEQUENCE IF NOT EXISTS product_request_number_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "product_requests" (
  "id" TEXT NOT NULL,
  "request_number" TEXT NOT NULL,
  "requester_id" TEXT,
  "requester_name" TEXT NOT NULL,
  "requester_email" TEXT,
  "department" TEXT NOT NULL,
  "product_name" TEXT NOT NULL,
  "product_code" TEXT,
  "product_description" TEXT,
  "unit" TEXT,
  "quantity" DECIMAL(14,3) NOT NULL,
  "ordered_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
  "estimated_unit_price" DECIMAL(14,2) NOT NULL,
  "total_estimated_amount" DECIMAL(14,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  "required_date" TIMESTAMP(3) NOT NULL,
  "request_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "business_justification" TEXT NOT NULL,
  "attachments" JSONB,
  "status" TEXT NOT NULL DEFAULT 'PENDING_TEAM_LEAD',
  "current_approval_level" TEXT DEFAULT 'TEAM_LEAD',
  "required_approval_role" TEXT NOT NULL DEFAULT 'TEAM_LEAD',
  "clarification_remarks" TEXT,
  "rejection_reason" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "rejected_by_id" TEXT,
  "rejected_at" TIMESTAMP(3),
  "created_by_id" TEXT,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "product_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "product_requests_request_number_key" ON "product_requests"("request_number");
CREATE INDEX IF NOT EXISTS "product_requests_status_idx" ON "product_requests"("status");
CREATE INDEX IF NOT EXISTS "product_requests_priority_idx" ON "product_requests"("priority");
CREATE INDEX IF NOT EXISTS "product_requests_department_idx" ON "product_requests"("department");
CREATE INDEX IF NOT EXISTS "product_requests_created_by_id_idx" ON "product_requests"("created_by_id");
CREATE INDEX IF NOT EXISTS "product_requests_request_date_idx" ON "product_requests"("request_date");

ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "product_request_id" TEXT;
CREATE INDEX IF NOT EXISTS "purchase_orders_product_request_id_idx" ON "purchase_orders"("product_request_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_requests_requester_id_fkey') THEN
    ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_requester_id_fkey"
      FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_requests_created_by_id_fkey') THEN
    ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_created_by_id_fkey"
      FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_requests_approved_by_id_fkey') THEN
    ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_approved_by_id_fkey"
      FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_requests_rejected_by_id_fkey') THEN
    ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_rejected_by_id_fkey"
      FOREIGN KEY ("rejected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_product_request_id_fkey') THEN
    ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_product_request_id_fkey"
      FOREIGN KEY ("product_request_id") REFERENCES "product_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
