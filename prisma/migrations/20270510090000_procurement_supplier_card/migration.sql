-- «Təchizat», stage 5 (docs/module-plans/procurement-merge.md): what the company knows of a supplier — the decision to work with
-- them, their papers, the prices agreed with them — and how good the goods of an order were.
CREATE TABLE "procurement_suppliers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "decision" TEXT,
    "decisionReason" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "papersToken" TEXT,
    "papersLang" TEXT NOT NULL DEFAULT 'az',
    "papersAskedAt" TIMESTAMP(3),
    "papersAskedById" TEXT,
    "papersEmailedAt" TIMESTAMP(3),
    "papersOpenedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_suppliers_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_suppliers" ADD CONSTRAINT "procurement_suppliers_decision_check" CHECK (("decision" IS NULL AND "decidedAt" IS NULL) OR ("decision" IS NOT NULL AND "decision" IN ('approved', 'closed') AND "decidedAt" IS NOT NULL AND ("decision" <> 'closed' OR length(btrim(coalesce("decisionReason", ''))) > 0)));
ALTER TABLE "procurement_suppliers" ADD CONSTRAINT "procurement_suppliers_token_check" CHECK ("papersToken" IS NULL OR "papersToken" ~ '^[0-9a-f]{64}$');

CREATE TABLE "procurement_supplier_papers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "wantedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "bySupplier" BOOLEAN NOT NULL DEFAULT false,
    "validUntil" DATE,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "refusedReason" TEXT,
    "expiryToldAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_supplier_papers_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_supplier_papers" ADD CONSTRAINT "procurement_supplier_papers_shape_check" CHECK ("kind" IN ('registration', 'tax', 'licence', 'certificate', 'bank', 'contract', 'other') AND ("kind" <> 'other' OR length(btrim("name")) > 0) AND ("wantedAt" IS NOT NULL OR "sentAt" IS NOT NULL) AND ("acceptedAt" IS NULL OR ("sentAt" IS NOT NULL AND "refusedReason" IS NULL)));

CREATE TABLE "procurement_agreed_prices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "productId" TEXT,
    "price" DECIMAL(18,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "validUntil" DATE NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "procurement_agreed_prices_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_agreed_prices" ADD CONSTRAINT "procurement_agreed_prices_shape_check" CHECK ("price" > 0 AND length(btrim("name")) > 0 AND "currency" ~ '^[A-Z]{3}$');

ALTER TABLE "procurement_files" ADD COLUMN "paperId" TEXT;
ALTER TABLE "procurement_files" DROP CONSTRAINT "procurement_files_one_owner_check";
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_single_owner_check" CHECK (num_nonnulls("requestId", "inviteId", "quoteId", "orderId", "paperId") = 1);
-- One question when the goods are in: 1 — bad, 2 — so-so, 3 — good.
ALTER TABLE "purchase_orders" ADD COLUMN "qualityMark" INTEGER, ADD COLUMN "qualityNote" TEXT, ADD COLUMN "qualityAt" TIMESTAMP(3), ADD COLUMN "qualityById" TEXT;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_quality_check" CHECK ("qualityMark" IS NULL OR ("qualityMark" BETWEEN 1 AND 3 AND "qualityAt" IS NOT NULL));

CREATE UNIQUE INDEX "procurement_suppliers_organizationId_supplierId_key" ON "procurement_suppliers"("organizationId", "supplierId");
CREATE UNIQUE INDEX "procurement_suppliers_papersToken_key" ON "procurement_suppliers"("papersToken");
CREATE UNIQUE INDEX "procurement_supplier_papers_one_key" ON "procurement_supplier_papers"("organizationId", "supplierId", "kind", "name");
CREATE INDEX "procurement_supplier_papers_validUntil_idx" ON "procurement_supplier_papers"("validUntil");
CREATE INDEX "procurement_agreed_prices_organizationId_supplierId_idx" ON "procurement_agreed_prices"("organizationId", "supplierId");
-- One standing price of a thing with a supplier: a new one closes the former.
CREATE UNIQUE INDEX "procurement_agreed_prices_standing_key" ON "procurement_agreed_prices"("organizationId", "supplierId", lower("name"), coalesce(lower("unit"), '')) WHERE "closedAt" IS NULL;
CREATE INDEX "procurement_files_organizationId_paperId_idx" ON "procurement_files"("organizationId", "paperId");

ALTER TABLE "procurement_suppliers" ADD CONSTRAINT "procurement_suppliers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_supplier_papers" ADD CONSTRAINT "procurement_supplier_papers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_agreed_prices" ADD CONSTRAINT "procurement_agreed_prices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_suppliers" ADD CONSTRAINT "procurement_suppliers_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_supplier_papers" ADD CONSTRAINT "procurement_supplier_papers_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_agreed_prices" ADD CONSTRAINT "procurement_agreed_prices_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "procurement_supplier_papers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "procurement_suppliers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_suppliers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_suppliers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_supplier_papers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_supplier_papers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_supplier_papers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_agreed_prices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_agreed_prices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_agreed_prices"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
