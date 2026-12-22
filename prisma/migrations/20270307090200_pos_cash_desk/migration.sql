-- «Kassa» — the cash desk (src/lib/pos, docs/module-plans/trial-and-pos.md, stage 1): the cashier's
-- shift, the receipts (sales and returns) and the products' barcodes. The receipt is not a fiscal
-- document: an e-kassa device is stage 2.
--
-- The tables name their organization by id with the cascade here and no relation in schema.prisma:
-- the schema's description is at V8's string limit (CLAUDE.md, «У Organization нельзя добавлять колонки»).
-- A barcode names its product by id alone, with no foreign key: `products` is one of the tables of the
-- deploy's tenant cascade check, and nothing here may add a key to it.

CREATE TABLE "pos_shifts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "openedById" TEXT NOT NULL,
    "openedByName" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openingCash" DECIMAL(12,2) NOT NULL,
    "closedById" TEXT,
    "closedByName" TEXT,
    "closedAt" TIMESTAMP(3),
    "expectedCash" DECIMAL(12,2),
    "countedCash" DECIMAL(12,2),
    "closeNote" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_shifts_number_key" ON "pos_shifts"("organizationId", "number");
CREATE INDEX "pos_shifts_cashier_idx" ON "pos_shifts"("organizationId", "openedById", "closedAt");

CREATE TABLE "pos_sales" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "refundOfId" TEXT,
    "lines" JSONB NOT NULL,
    "currency" TEXT NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "vatPct" DECIMAL(5,2) NOT NULL,
    "vatAmount" DECIMAL(12,2) NOT NULL,
    "cashAmount" DECIMAL(12,2) NOT NULL,
    "cardAmount" DECIMAL(12,2) NOT NULL,
    "cashGiven" DECIMAL(12,2),
    "contactId" TEXT,
    "customerName" TEXT,
    "loyaltyPurchaseId" TEXT,
    "pointsEarned" INTEGER,
    "reason" TEXT,
    "cashierId" TEXT NOT NULL,
    "cashierName" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_sales_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_sales_number_key" ON "pos_sales"("organizationId", "number");
CREATE UNIQUE INDEX "pos_sales_request_key" ON "pos_sales"("organizationId", "requestKey");
CREATE INDEX "pos_sales_shift_idx" ON "pos_sales"("organizationId", "shiftId");
CREATE INDEX "pos_sales_refund_idx" ON "pos_sales"("organizationId", "refundOfId");

CREATE TABLE "pos_barcodes" (
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_barcodes_pkey" PRIMARY KEY ("organizationId", "code")
);
CREATE INDEX "pos_barcodes_product_idx" ON "pos_barcodes"("organizationId", "productId");

-- What the rows may say, whoever writes them
-- A cashier has one open shift: the drawer is one, and a sale must know which shift it belongs to.
CREATE UNIQUE INDEX "pos_shifts_one_open_key" ON "pos_shifts"("organizationId", "openedById") WHERE "closedAt" IS NULL;

ALTER TABLE "pos_shifts"
  ADD CONSTRAINT "pos_shifts_number_check" CHECK ("number" > 0),
  ADD CONSTRAINT "pos_shifts_opening_check" CHECK ("openingCash" >= 0),
  -- Closed means all of it: who, what the drawer should have held and what was counted.
  ADD CONSTRAINT "pos_shifts_closed_whole_check" CHECK (
    ("closedAt" IS NULL AND "closedById" IS NULL AND "expectedCash" IS NULL AND "countedCash" IS NULL)
    OR ("closedAt" IS NOT NULL AND "closedById" IS NOT NULL AND "expectedCash" IS NOT NULL AND "countedCash" IS NOT NULL AND "countedCash" >= 0)
  );

ALTER TABLE "pos_sales"
  ADD CONSTRAINT "pos_sales_number_check" CHECK ("number" > 0),
  ADD CONSTRAINT "pos_sales_kind_check" CHECK ("kind" IS NOT NULL AND "kind" IN ('sale', 'refund')),
  -- A return names the receipt it returns; a sale names none.
  ADD CONSTRAINT "pos_sales_refund_names_check" CHECK (("kind" = 'refund') = ("refundOfId" IS NOT NULL)),
  ADD CONSTRAINT "pos_sales_lines_check" CHECK (jsonb_typeof("lines") = 'array' AND jsonb_array_length("lines") > 0),
  -- The receipt is paid whole: cash and card make the total, neither is negative.
  ADD CONSTRAINT "pos_sales_paid_whole_check" CHECK (
    "total" > 0 AND "cashAmount" >= 0 AND "cardAmount" >= 0 AND "cashAmount" + "cardAmount" = "total"
  ),
  ADD CONSTRAINT "pos_sales_given_check" CHECK ("cashGiven" IS NULL OR "cashGiven" >= "cashAmount"),
  ADD CONSTRAINT "pos_sales_vat_check" CHECK ("vatPct" >= 0 AND "vatPct" <= 100 AND "vatAmount" >= 0 AND "vatAmount" <= "total");

ALTER TABLE "pos_barcodes"
  ADD CONSTRAINT "pos_barcodes_code_check" CHECK ("code" ~ '^[0-9A-Za-z._-]{4,64}$');

-- A receipt is not rewritten: what was sold, for how much and by whom stays as it was rung up.
-- Only the points the sale earned may be written afterwards (the loyalty till answers after the sale).
CREATE FUNCTION pos_sales_keep_receipt() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- The organization itself is going: its receipts go with it.
    IF pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organizationId") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'A cash desk receipt is not deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'loyaltyPurchaseId' - 'pointsEarned') IS DISTINCT FROM (to_jsonb(OLD) - 'loyaltyPurchaseId' - 'pointsEarned') THEN
    RAISE EXCEPTION 'A cash desk receipt is not rewritten' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_sales_keep_receipt_trigger
  BEFORE UPDATE OR DELETE ON "pos_sales"
  FOR EACH ROW EXECUTE FUNCTION pos_sales_keep_receipt();

-- Each row belongs to its organization and goes with it
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_sales" ADD CONSTRAINT "pos_sales_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_barcodes" ADD CONSTRAINT "pos_barcodes_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_shifts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "pos_sales" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_sales" FORCE ROW LEVEL SECURITY;
ALTER TABLE "pos_barcodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_barcodes" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_shifts"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));
CREATE POLICY tenant_isolation ON "pos_sales"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));
CREATE POLICY tenant_isolation ON "pos_barcodes"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));
