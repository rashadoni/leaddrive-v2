-- ERP card 016 (scripts/erp/README.md): «Реализация» — goods leave a warehouse. The sale names the CRM invoice it is
-- made from («Счет на оплату») and any document the document it is made from; the book of quantities knows which way a
-- line goes; stock is held at zero by the whole correction, not by each half of it; a CRM invoice a posted sale names
-- is not deleted.
--
-- No Prisma relation to "organizations", "invoices" or between the documents: the foreign keys live here, so the
-- generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Счет на оплату» of a sale; the document this one was made from.
ALTER TABLE "erp_documents"
  ADD COLUMN "invoiceId" TEXT,
  ADD COLUMN "basedOnId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_invoice_kind_check" CHECK ("invoiceId" IS NULL OR "kind" = 'sale');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_based_on_check" CHECK ("basedOnId" IS NULL OR "basedOnId" <> "id");
-- The invoice's id is unique by itself; that it is the same tenant's the application checks when it writes
-- (src/lib/erp/documents-store.ts). A sale not posted lets its invoice go and stays.
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_invoice_fkey"
  FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_based_on_fkey"
  FOREIGN KEY ("organizationId", "basedOnId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_documents_invoice_idx" ON "erp_documents"("invoiceId");
CREATE INDEX "erp_documents_based_on_idx" ON "erp_documents"("organizationId", "basedOnId");

-- «Приход» or «Расход»: the quantity of an ordinary posting stays above zero, a storno repeats the line below zero.
ALTER TABLE "wh_stock_moves" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'in';
ALTER TABLE "wh_stock_moves" ADD CONSTRAINT "wh_stock_moves_direction_check" CHECK ("direction" IN ('in', 'out'));

-- The total follows the book, statement by statement, in the order of its keys. Whether it went below zero is asked
-- when the posting is whole (below): the storno of a corrected receipt alone takes away goods already sold.
CREATE OR REPLACE FUNCTION wh_balances_follow() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  org TEXT := public.erp_require_org();
BEGIN
  IF EXISTS (SELECT 1 FROM moved WHERE "organizationId" <> org) THEN
    RAISE EXCEPTION 'wh_stock_moves of another tenant' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public."wh_balances" ("organizationId", "legalEntityId", "itemId", "warehouseId", "quantity")
  SELECT "organizationId", "legalEntityId", "itemId", "warehouseId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END) FROM moved
   GROUP BY "organizationId", "legalEntityId", "itemId", "warehouseId"
   ORDER BY "organizationId", "legalEntityId", "itemId", "warehouseId"
  ON CONFLICT ("organizationId", "legalEntityId", "itemId", "warehouseId")
  DO UPDATE SET "quantity" = public."wh_balances"."quantity" + EXCLUDED."quantity";
  RETURN NULL;
END;
$$;

-- Stock is not written off below what is there unless «Разрешить списание запасов при отсутствии остатков» is on
-- (rule A-29; it cannot be yet). Asked at the end of the transaction, or when the posting asks for it at once
-- (SET CONSTRAINTS … IMMEDIATE), about the total as it stands then.
CREATE FUNCTION wh_balance_not_below_zero() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public."wh_balances" b
     WHERE b."organizationId" = NEW."organizationId" AND b."legalEntityId" = NEW."legalEntityId"
       AND b."itemId" = NEW."itemId" AND b."warehouseId" = NEW."warehouseId" AND b."quantity" < 0
  ) AND NOT COALESCE((SELECT "allowNegativeStock" FROM public."erp_posting_settings" WHERE "organizationId" = NEW."organizationId"), false) THEN
    RAISE EXCEPTION 'ERP_NEGATIVE_STOCK' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wh_balances_not_below_zero AFTER INSERT OR UPDATE ON "wh_balances"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wh_balance_not_below_zero();

-- A CRM invoice named by a posted «Реализация» stays; everything else of it may change. With the tenant it goes.
CREATE FUNCTION erp_invoice_of_posted_sale_stays() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."organizations" WHERE "id" = OLD."organizationId")
     AND EXISTS (SELECT 1 FROM public."erp_documents" WHERE "organizationId" = OLD."organizationId" AND "invoiceId" = OLD."id" AND "state" = 'posted') THEN
    RAISE EXCEPTION 'ERP_INVOICE_IN_POSTED_SALE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER erp_invoice_of_posted_sale_stays BEFORE DELETE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION erp_invoice_of_posted_sale_stays();
