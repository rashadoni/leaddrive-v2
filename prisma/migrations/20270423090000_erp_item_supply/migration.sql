-- ERP card 047c (rules B-601–B-610): «Что скоро закончится?». What a person said about the stock of an item, and which item a line of a purchase request asks for.
CREATE TABLE "erp_item_supply" (
    "organizationId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "keepDays" INTEGER,
    "packSize" DECIMAL(15,3),
    "least" DECIMAL(15,3),
    "most" DECIMAL(15,3),
    "toldAt" TIMESTAMP(3),
    "authorId" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_item_supply_pkey" PRIMARY KEY ("organizationId", "itemId"),
    CONSTRAINT "erp_item_supply_keep_check" CHECK ("keepDays" IS NULL OR "keepDays" BETWEEN 1 AND 365),
    CONSTRAINT "erp_item_supply_pack_check" CHECK ("packSize" IS NULL OR "packSize" > 0),
    CONSTRAINT "erp_item_supply_limits_check" CHECK (("least" IS NULL) = ("most" IS NULL) AND ("most" IS NULL OR ("least" >= 0 AND "most" > 0 AND "most" >= "least"))),
    CONSTRAINT "erp_item_supply_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_item_supply_item_fkey" FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_item_supply" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_item_supply" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_item_supply" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- The item a line asks for. A line the workshop or a deal wrote before has none and is found by its name, as until now.
ALTER TABLE "purchase_request_items" ADD COLUMN IF NOT EXISTS "productId" TEXT;
CREATE INDEX IF NOT EXISTS "purchase_request_items_organizationId_productId_idx" ON "purchase_request_items" ("organizationId", "productId");
