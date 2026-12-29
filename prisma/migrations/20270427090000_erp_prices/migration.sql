-- ERP card 047g (rules B-631–B-638): «Цены: опт и розница». Kinds of a sale price, new prices from a day, who buys at which kind.
-- The retail price stays the CRM product's own: its kind has the id "retail", and a change of it writes products.price on its day.
CREATE TABLE "erp_price_kinds" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "basis" TEXT NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "step" DECIMAL(5,2) NOT NULL DEFAULT 0.01,
    "position" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_price_kinds_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_price_kinds_basis_check" CHECK ("basis" IN ('retail', 'purchase', 'hand')),
    CONSTRAINT "erp_price_kinds_percent_check" CHECK ("percent" >= 0 AND ("basis" <> 'retail' OR "percent" <= 90)),
    CONSTRAINT "erp_price_kinds_step_check" CHECK ("step" IN (0.01, 0.05, 0.10, 0.50, 1.00)),
    CONSTRAINT "erp_price_kinds_retail_check" CHECK ("id" <> 'retail' OR ("basis" = 'hand' AND "closedAt" IS NULL)),
    CONSTRAINT "erp_price_kinds_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "erp_price_kinds_name_key" ON "erp_price_kinds" ("organizationId", lower("name")) WHERE "closedAt" IS NULL;

-- «Новые цены»: one press, from one day.
CREATE TABLE "erp_price_changes" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "kindId" TEXT NOT NULL,
    "fromOn" DATE NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- The retail prices of it were written into the products on this moment; of another kind it stays empty.
    "appliedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "canceledById" TEXT,

    CONSTRAINT "erp_price_changes_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_price_changes_canceled_check" CHECK ("canceledAt" IS NULL OR "appliedAt" IS NULL),
    CONSTRAINT "erp_price_changes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_price_changes_kind_fkey" FOREIGN KEY ("organizationId", "kindId") REFERENCES "erp_price_kinds"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_price_changes_due_idx" ON "erp_price_changes" ("organizationId", "fromOn") WHERE "appliedAt" IS NULL AND "canceledAt" IS NULL AND "kindId" = 'retail';

-- An empty price takes the item's own one away: the rule of the kind counts again.
CREATE TABLE "erp_prices" (
    "organizationId" TEXT NOT NULL,
    "changeId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "price" DECIMAL(15,2),
    "was" DECIMAL(15,2),

    CONSTRAINT "erp_prices_pkey" PRIMARY KEY ("organizationId", "changeId", "itemId"),
    CONSTRAINT "erp_prices_price_check" CHECK ("price" IS NULL OR "price" > 0),
    CONSTRAINT "erp_prices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_prices_change_fkey" FOREIGN KEY ("organizationId", "changeId") REFERENCES "erp_price_changes"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_prices_item_fkey" FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_prices_item_idx" ON "erp_prices" ("organizationId", "itemId");

-- What the goods were bought for when a person last looked at their price: dearer than this is news, and «Оставить» ends it.
CREATE TABLE "erp_price_looks" (
    "organizationId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "purchase" DECIMAL(15,2) NOT NULL,
    "lookedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lookedById" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "erp_price_looks_pkey" PRIMARY KEY ("organizationId", "itemId"),
    CONSTRAINT "erp_price_looks_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_price_looks_item_fkey" FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- At which kind a customer buys; no row — at the retail price.
CREATE TABLE "erp_customer_prices" (
    "organizationId" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "kindId" TEXT NOT NULL,
    "sinceAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorId" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "erp_customer_prices_pkey" PRIMARY KEY ("organizationId", "counterpartyId"),
    CONSTRAINT "erp_customer_prices_kind_check" CHECK ("kindId" <> 'retail'),
    CONSTRAINT "erp_customer_prices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_customer_prices_kind_fkey" FOREIGN KEY ("organizationId", "kindId") REFERENCES "erp_price_kinds"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_customer_prices_counterparty_fkey" FOREIGN KEY ("organizationId", "counterpartyId") REFERENCES "companies"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_customer_prices_kind_idx" ON "erp_customer_prices" ("organizationId", "kindId");

DO $$
DECLARE one TEXT;
BEGIN
  FOREACH one IN ARRAY ARRAY['erp_price_kinds', 'erp_price_changes', 'erp_prices', 'erp_price_looks', 'erp_customer_prices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', one);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', one);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org())', one);
  END LOOP;
END $$;

-- «Не продавать дешевле закупки»: whoever does not see what the goods were bought for may not go below it.
ALTER TABLE "erp_posting_settings" ADD COLUMN "guardLoss" BOOLEAN NOT NULL DEFAULT false;
