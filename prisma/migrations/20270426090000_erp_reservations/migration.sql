-- ERP card 047f (rules B-621–B-628): «Отложить для клиента». Goods promised to a customer until a day, for a deal, a quote or an invoice of the CRM, or by hand.
CREATE TABLE "erp_reservations" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "dealId" TEXT,
    "quoteId" TEXT,
    "invoiceId" TEXT,
    "untilOn" DATE NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedById" TEXT,
    "toldFor" DATE,

    CONSTRAINT "erp_reservations_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_reservations_source_check" CHECK (num_nonnulls("dealId", "quoteId", "invoiceId") <= 1),
    CONSTRAINT "erp_reservations_released_check" CHECK ("releasedById" IS NULL OR "releasedAt" IS NOT NULL),
    CONSTRAINT "erp_reservations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservations_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservations_warehouse_fkey" FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "erp_warehouses"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservations_counterparty_fkey" FOREIGN KEY ("organizationId", "counterpartyId") REFERENCES "companies"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- One promise in force for a deal, a quote or an invoice: given again, it is the same one with new numbers and a new day.
CREATE UNIQUE INDEX "erp_reservations_deal_key" ON "erp_reservations" ("organizationId", "dealId") WHERE "releasedAt" IS NULL AND "dealId" IS NOT NULL;
CREATE UNIQUE INDEX "erp_reservations_quote_key" ON "erp_reservations" ("organizationId", "quoteId") WHERE "releasedAt" IS NULL AND "quoteId" IS NOT NULL;
CREATE UNIQUE INDEX "erp_reservations_invoice_key" ON "erp_reservations" ("organizationId", "invoiceId") WHERE "releasedAt" IS NULL AND "invoiceId" IS NOT NULL;
CREATE INDEX "erp_reservations_open_idx" ON "erp_reservations" ("organizationId", "untilOn") WHERE "releasedAt" IS NULL;

CREATE TABLE "erp_reservation_lines" (
    "organizationId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,

    CONSTRAINT "erp_reservation_lines_pkey" PRIMARY KEY ("organizationId", "reservationId", "itemId"),
    CONSTRAINT "erp_reservation_lines_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "erp_reservation_lines_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservation_lines_reservation_fkey" FOREIGN KEY ("organizationId", "reservationId") REFERENCES "erp_reservations"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservation_lines_item_fkey" FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_reservation_lines_item_idx" ON "erp_reservation_lines" ("organizationId", "itemId");

-- What a sale took of a promise. Written by the posting of the sale and gone with it: a cancelled sale gives the promise back.
CREATE TABLE "erp_reservation_takes" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,

    CONSTRAINT "erp_reservation_takes_pkey" PRIMARY KEY ("organizationId", "documentId", "reservationId", "itemId"),
    CONSTRAINT "erp_reservation_takes_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "erp_reservation_takes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservation_takes_document_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_reservation_takes_reservation_fkey" FOREIGN KEY ("organizationId", "reservationId") REFERENCES "erp_reservations"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_reservation_takes_reservation_idx" ON "erp_reservation_takes" ("organizationId", "reservationId");

DO $$
DECLARE one TEXT;
BEGIN
  FOREACH one IN ARRAY ARRAY['erp_reservations', 'erp_reservation_lines', 'erp_reservation_takes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', one);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', one);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org())', one);
  END LOOP;
END $$;

-- «Сколько дней держать» and «Счёт оплачен — отложить самому», from the day it was switched on: invoices paid before it are not taken up.
ALTER TABLE "erp_posting_settings"
    ADD COLUMN "reserveDays" INTEGER NOT NULL DEFAULT 14,
    ADD COLUMN "reservePaidSince" TIMESTAMP(3),
    ADD CONSTRAINT "erp_posting_settings_reserve_check" CHECK ("reserveDays" BETWEEN 1 AND 365);
