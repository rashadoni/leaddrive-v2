-- ERP card 047h (rules B-641–B-650): «Оборудование» — a thing the company works with is taken into the books, wears out month by month into the costs of whoever works
-- with it, and leaves them when it breaks, is lost or is sold.

-- 0. «Avadanlıq» — a kind of goods of its own: what is bought to work with stands on 113.02.3.1 until it begins to work, and its VAT on 241.01.
ALTER TABLE "products" DROP CONSTRAINT "products_erp_kind_check";
ALTER TABLE "products" ADD CONSTRAINT "products_erp_kind_check" CHECK ("erpKind" IS NULL OR "erpKind" IN ('goods', 'materials', 'services', 'product', 'equipment'));
CREATE OR REPLACE FUNCTION acc_program_account(p_role TEXT, p_group TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_role = 'money' THEN CASE WHEN p_group = 'cash' THEN '221.01' ELSE '223.01' END ELSE (
    SELECT own.code FROM (VALUES
      ('stock', 'goods', '205.01'), ('inputVat', 'goods', '241.03'), ('income', 'goods', '601.01.1'), ('expense', 'goods', '701.01'), ('saleVat', 'goods', '701.05.1'),
      ('stock', 'materials', '201.01'), ('inputVat', 'materials', '241.03'),
      ('inputVat', 'services', '241.04'), ('income', 'services', '601.01.1'), ('expense', 'services', '701.01'), ('saleVat', 'services', '701.05.1'),
      ('stock', 'product', '204.01'), ('inputVat', 'product', '241.03'), ('income', 'product', '601.01.1'), ('expense', 'product', '701.01'), ('saleVat', 'product', '701.05.1'),
      ('stock', 'equipment', '113.02.3.1'), ('inputVat', 'equipment', '241.01'), ('income', 'equipment', '611.10'), ('expense', 'equipment', '731.10'), ('saleVat', 'equipment', '731.10'),
      ('supplier', '', '531.01'), ('advanceOut', '', '243.01'), ('customer', '', '211.01'), ('advanceIn', '', '543.01')
    ) AS own(role, kind, code)
    WHERE own.role = p_role AND own.kind IN ('', COALESCE(NULLIF(p_group, ''), 'goods'))) END
$$;

-- 1. The two documents: a thing taken into the books — off the warehouse, or one that was there before them — and the thing that leaves. "basedOnId" of the
--    second is the first; a thing leaves once.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK (
  CASE WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
       WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
       WHEN "kind" = 'debt_adjustment' THEN COALESCE("operation" IN ('customer_advances', 'supplier_advances', 'debts', 'writeoff'), false)
       WHEN "kind" = 'opening_balance' THEN COALESCE("operation" IN ('suppliers', 'customers', 'vat', 'advances_vat', 'sales_vat', 'money', 'budget'), false)
       WHEN "kind" = 'month_operation' THEN COALESCE("operation" IN ('cost_adjustment', 'wear', 'output_cost'), false)
       WHEN "kind" = 'asset_in' THEN COALESCE("operation" IN ('warehouse', 'owned'), false)
       WHEN "kind" = 'asset_out' THEN COALESCE("operation" IN ('broken', 'lost', 'sold'), false)
       WHEN "kind" = 'receipt' THEN "operation" IS NULL OR "operation" IN ('goods', 'services')
       ELSE "operation" IS NULL OR "operation" = 'goods' END);
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_asset_check" CHECK (
  ("kind" <> 'asset_in' OR "counterpartyId" IS NULL AND "contractId" IS NULL AND "basedOnId" IS NULL AND ("operation" = 'warehouse') = ("warehouseId" IS NOT NULL))
  AND ("kind" <> 'asset_out' OR "counterpartyId" IS NULL AND "contractId" IS NULL AND "basedOnId" IS NOT NULL AND ("operation" = 'sold') = ("warehouseId" IS NOT NULL)));
CREATE UNIQUE INDEX "erp_documents_asset_out_key" ON "erp_documents"("organizationId", "basedOnId") WHERE "kind" = 'asset_out' AND "state" <> 'marked';

-- 2. The card of the thing: the id is of the document that took it in. What it costs is what the document wrote; how it wears — by terms, each from its month.
CREATE TABLE "erp_assets" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "responsible" TEXT NOT NULL DEFAULT '',
    "itemId" TEXT,
    "quantity" DECIMAL(15,3) NOT NULL DEFAULT 1,
    "cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "openedWear" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "costAccount" TEXT NOT NULL,
    "wearAccount" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_assets_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_assets_kind_check" CHECK ("kind" IN ('machine', 'vehicle', 'computer', 'building', 'other')),
    CONSTRAINT "erp_assets_sums_check" CHECK ("quantity" > 0 AND "cost" >= 0 AND "openedWear" >= 0 AND "openedWear" <= "cost" AND length("name") BETWEEN 1 AND 200),
    CONSTRAINT "erp_assets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_assets_document_fkey" FOREIGN KEY ("organizationId", "id") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_assets_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_assets_legal_entity_idx" ON "erp_assets"("organizationId", "legalEntityId");
-- "txid" — a word said after the closing of a month makes the wear of it «Необходимо повторить».
CREATE TABLE "erp_asset_terms" (
    "organizationId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "fromMonth" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL,
    "place" TEXT NOT NULL,
    "costAccount" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL DEFAULT '',
    "authorId" TEXT NOT NULL DEFAULT '',
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_asset_terms_pkey" PRIMARY KEY ("organizationId", "assetId", "fromMonth"),
    CONSTRAINT "erp_asset_terms_check" CHECK (EXTRACT(DAY FROM "fromMonth") = 1 AND "method" IN ('balance', 'linear') AND "percent" > 0 AND "percent" <= 100 AND "place" IN ('making', 'office', 'sales') AND "costAccount" <> ''),
    CONSTRAINT "erp_asset_terms_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_asset_terms_asset_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "erp_assets"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
DO $$
DECLARE book TEXT;
BEGIN
  FOREACH book IN ARRAY ARRAY['erp_assets', 'erp_asset_terms'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', book);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', book);
    EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org())', book);
  END LOOP;
END $$;

-- 3. What it says to the books: the thing off the warehouse at what it cost, or against 000 when it was there before; its wear; what was worn and what was not when
--    it leaves. "otherDocumentId" — the thing.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check" CHECK ((kind = ANY (ARRAY['purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense', 'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff', 'return.vat', 'return.vatExpense', 'return.owed', 'return.cost', 'return.supplierVat', 'return.difference', 'return.debt', 'return.advance', 'return.restore', 'vat.restore', 'vat.writeoff', 'opening.supplier', 'opening.supplierAdvance', 'opening.customer', 'opening.customerAdvance', 'opening.inputVat', 'opening.splitVat', 'opening.money', 'opening.budget', 'opening.budgetOver', 'production.output', 'production.material', 'production.waste', 'asset.taken', 'asset.back', 'asset.opening', 'asset.openingWear', 'asset.wear', 'asset.wearOff', 'asset.rest'])));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check" CHECK ((((account = '') AND ("costItemId" = '')) OR (kind = ANY (ARRAY['sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'vat.restore', 'vat.writeoff', 'purchase.service', 'adjust.writeoff'])) OR (kind ~~ 'payment.%') OR (kind ~~ 'receipt.%') OR (kind ~~ 'return.%') OR (kind ~~ 'production.%') OR (kind ~~ 'asset.%') OR (kind = ANY (ARRAY['opening.inputVat', 'opening.splitVat', 'opening.budget', 'opening.budgetOver']))));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_place_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_place_check"
  CHECK (("placeId" <> '') = ("kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" IN ('transfer.money', 'opening.money'))
         AND ("otherPlaceId" <> '') = ("kind" = 'transfer.money') AND ("placeAccount" = '' OR "placeId" <> '' OR "kind" IN ('vat.writeoff', 'vat.offset', 'vat.restore') OR "kind" LIKE 'asset.%') AND ("kind" <> 'vat.writeoff' OR "placeAccount" <> '')
         AND ("kind" NOT IN ('asset.openingWear', 'asset.wear', 'asset.wearOff', 'asset.rest') OR "placeAccount" <> ''));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_other_document_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_other_document_check"
  CHECK (("otherDocumentId" <> '') = ("kind" IN ('adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'return.vat', 'return.owed', 'return.advance') OR "kind" LIKE 'asset.%' AND "kind" NOT IN ('asset.taken', 'asset.back'))
         AND ("otherContractId" <> '') = ("otherDocumentId" <> '' AND "kind" NOT LIKE 'asset.%'));

-- 4. What a thing cost the warehouse, and what it brings back when it is to be sold, are the same sums in the entries.
CREATE OR REPLACE FUNCTION public.erp_posting_value_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric; v_moved numeric; v_facts bigint; v_all bigint;
BEGIN
  SELECT COALESCE(SUM(CASE "kind" WHEN 'production.waste' THEN -"amount" ELSE "amount" END) FILTER (WHERE "kind" IN ('purchase.goods', 'surplus.goods', 'opening.goods', 'production.output', 'production.waste', 'asset.back')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'return.cost', 'production.material', 'asset.taken')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'transfer.goods'), 0),
         COUNT(*) FILTER (WHERE "kind" IN ('surplus.goods', 'opening.goods', 'writeoff.cost', 'requisition.cost')), COUNT(*)
    INTO v_goods, v_cost, v_moved, v_facts, v_all FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF NOT EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    -- A month whose products came out at the very price they were planned at: the costs of their group and the costs of everything weigh each other out.
    IF NOT (NEW."kind" IN ('cost_adjustment', 'storno') AND v_goods = 0 AND v_cost = 0) AND EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'production.output', 'production.material', 'production.waste', 'asset.taken', 'asset.back')) THEN
      RAISE EXCEPTION 'The cost of posting % left no batch', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
    END IF;
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT "legalEntityId", "itemId", CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END AS quantity FROM public."wh_stock_moves" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id"
      UNION ALL
      SELECT "legalEntityId", "itemId", CASE "direction" WHEN 'in' THEN -"quantity" ELSE "quantity" END FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id"
    ) both_books GROUP BY "legalEntityId", "itemId" HAVING SUM(quantity) <> 0
  ) THEN
    RAISE EXCEPTION 'The value of posting % moves other goods than its warehouses', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  SELECT "kind" INTO v_kind FROM public."erp_documents" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."documentId";
  -- A document posted before its facts were kept has none to take back: the storno of its value alone passes.
  IF NEW."kind" = 'storno' AND v_facts = 0 AND v_kind IN ('surplus', 'opening', 'writeoff', 'requisition') OR v_kind = 'operation' AND v_all = 0 THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0), COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)
    INTO v_in, v_out FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF (v_kind IN ('receipt', 'surplus', 'opening', 'receipt_correction', 'production', 'asset_out') AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer', 'writeoff', 'requisition', 'customer_return', 'supplier_return', 'production', 'asset_in') AND v_out <> v_cost)
     OR (v_kind = 'transfer' AND v_in <> v_out) OR (v_kind = 'operation' AND (v_out <> v_cost OR v_in <> v_goods + v_moved)) OR (v_kind = 'month_operation' AND (v_in <> v_goods OR v_out <> v_cost)) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$$;

-- 5. The entries: as before, with the things.
CREATE OR REPLACE FUNCTION acc_reflection_live(p_org text, p_from date, p_to date, p_document text DEFAULT NULL::text)
 RETURNS TABLE("documentId" text, "legalEntityId" text, date timestamp without time zone, kind text, "itemId" text, "itemKind" text, amount numeric, quantity numeric, "debitRole" text, "creditRole" text, debit text, credit text, "layerId" text, "costItemId" text, "vatRate" text, "placeId" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, "itemGroupId" text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('purchase.service', 'ownCost', 'supplier', false, false, 'debit'),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit'),
    ('return.cost', 'claim', 'stock', false, true, 'debit'),
    ('production.output', 'stock', 'ownCost', true, false, 'credit'), ('production.material', 'ownCost', 'stock', false, true, 'debit'), ('production.waste', 'ownCost', 'stock', false, true, 'debit'),
    ('asset.taken', 'ownCost', 'stock', false, true, 'debit'), ('asset.back', 'stock', 'ownCost', true, false, 'credit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           f."settlementDocumentId", f."itemGroupId", COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", f."settlementDocumentId", f."itemGroupId", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact.day, fact."account" AS own, r.*
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  account AS (
    SELECT side.*,
           CASE side.own_side WHEN 'debit' THEN NULLIF(side.own, '')
             ELSE public.acc_account_for(p_org, side.debit_role, side.entity, CASE WHEN side.debit_of_goods THEN side.item_kind ELSE '' END, side.day) END AS debit,
           CASE WHEN side.own_side <> 'credit' THEN public.acc_account_for(p_org, side.credit_role, side.entity, CASE WHEN side.credit_of_goods THEN side.item_kind ELSE '' END, side.day)
             WHEN side.own = '' AND side.kind = 'sale.vat' THEN public.acc_split_vat_account(p_org, side.entity, side.day)
             ELSE NULLIF(side.own, '') END AS credit
      FROM side
  ),
  moved AS (
    SELECT m."documentId", m."itemId", m."date", SUM(m."quantity") AS quantity
      FROM public."wh_stock_moves" m
     WHERE m."organizationId" = p_org AND m."date" >= p_from AND m."date" < p_to + 1 AND (p_document IS NULL OR m."documentId" = p_document)
     GROUP BY m."documentId", m."itemId", m."date"
  )
  SELECT fact."documentId", fact."legalEntityId", fact."date"::timestamp, fact."kind", fact."itemId", fact.item_kind, fact.amount,
         CASE WHEN fact."kind" = 'purchase.goods' THEN moved.quantity ELSE NULLIF(fact.quantity, 0) END,
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', fact."settlementDocumentId", '', '', '', fact."itemGroupId"
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
  UNION ALL
  SELECT c."documentId", c."legalEntityId", c."date"::timestamp, c."kind", NULL, c.item_kind, c.amount, NULL, r.debit_role, r.credit_role,
         CASE r.debit_role
           WHEN 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."otherPlaceId", c.day))
                                  ELSE COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day)) END
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'opening' THEN '000'
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           -- «Претензии поставщикам»: the program's own account, as it stands in the form of a return (rule V-04).
           WHEN 'claim' THEN '177.02.1'
           WHEN 'saleVat' THEN public.acc_account_for(p_org, 'saleVat', c."legalEntityId", c.item_kind, c.day)
           WHEN 'inputVat' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day))
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'returnVat' THEN NULLIF(c."account", '')
           WHEN 'opening' THEN '000'
           -- «Списание НДС»: «Счёт НДС» is the document's own, as «Счёт дебета» is (rules P-14, P-14a).
           WHEN 'ownVat' THEN NULLIF(c."placeAccount", '')
           WHEN 'ownIncome' THEN NULLIF(c."account", '')
           WHEN 'claim' THEN '177.02.1'
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           -- «Зачёт НДС» takes the VAT off the account the invoice put it on: by its goods and the rules of its own day (rules P-05, P-08).
           WHEN 'inputVat' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day))
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId", c."itemGroupId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') ELSE '' END AS item_kind, CASE WHEN f."kind" LIKE 'asset.%' THEN f."itemGroupId" ELSE '' END AS "itemGroupId", SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost' OR f."kind" LIKE 'asset.%' AND f."kind" NOT IN ('asset.taken', 'asset.back') OR f."kind" LIKE 'opening.%' AND f."kind" <> 'opening.goods')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                 ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                 ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat'),
                 ('opening.supplier', 'opening', 'supplier'), ('opening.supplierAdvance', 'advanceOut', 'opening'), ('opening.customer', 'customer', 'opening'), ('opening.customerAdvance', 'opening', 'advanceIn'),
                 ('opening.inputVat', 'counter', 'opening'), ('opening.splitVat', 'counter', 'opening'), ('opening.money', 'money', 'opening'), ('opening.budget', 'opening', 'budgetVat'), ('opening.budgetOver', 'budgetVat', 'opening'),
                 -- Both accounts of a thing the company works with are its own (card 047h): what it costs, what it has worn, whose expense that is.
                 ('asset.opening', 'counter', 'opening'), ('asset.openingWear', 'opening', 'ownVat'), ('asset.wear', 'counter', 'ownVat'), ('asset.wearOff', 'counter', 'ownVat'), ('asset.rest', 'counter', 'ownVat')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

-- 6. The wear among the operations of a month. "txid" — which transaction carried the operation out: the wear written by it is not «after» it.
ALTER TABLE "erp_month_operations" ADD COLUMN "txid" xid8 NOT NULL DEFAULT pg_current_xact_id();
ALTER TABLE "erp_month_operations" DROP CONSTRAINT "erp_month_operations_operation_check";
ALTER TABLE "erp_month_operations" ADD CONSTRAINT "erp_month_operations_operation_check"
  CHECK ("operation" IN ('repost', 'cost_adjustment', 'wear', 'output_cost') AND ("operation" = 'repost') = ("documentId" IS NULL));
ALTER TABLE "erp_month_runs" DROP CONSTRAINT "erp_month_runs_month_check";
ALTER TABLE "erp_month_runs" ADD CONSTRAINT "erp_month_runs_month_check"
  CHECK (EXTRACT(DAY FROM "month") = 1 AND ("operation" IS NULL OR "operation" IN ('repost', 'cost_adjustment', 'wear', 'output_cost')) AND jsonb_typeof("problems") = 'array');

-- 7. The trial goes with its things; the ones that were there before the books stay with the opening balances.
CREATE OR REPLACE FUNCTION public.erp_erase_trial(entity text, keep_opening boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  org TEXT := public.erp_require_org();
  now_state TEXT;
  doomed TEXT[];
  made INTEGER;
BEGIN
  SELECT e."state" INTO now_state FROM public."erp_legal_entities" e WHERE e."organizationId" = org AND e."id" = entity FOR UPDATE;
  IF now_state IS NULL THEN
    RAISE EXCEPTION 'Organization % is not here', entity USING ERRCODE = 'no_data_found';
  END IF;
  IF now_state <> 'setup' THEN
    RAISE EXCEPTION 'Organization % works already; its books are not erased', entity USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_trial_only_in_setup';
  END IF;
  PERFORM 1 FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity ORDER BY d."id" FOR UPDATE;
  SELECT COALESCE(array_agg(d."id"), '{}'), COUNT(*) FILTER (WHERE d."kind" NOT IN ('settlement', 'month_operation')) INTO doomed, made
    FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity AND NOT (keep_opening AND (d."kind" IN ('opening', 'opening_balance', 'settlement') OR d."kind" = 'asset_in' AND d."operation" = 'owned'));
  PERFORM set_config('app.erp_trial_reset', entity, true);

  -- The closings of the trial go with its documents: a month begins open.
  DELETE FROM public."erp_change_bans" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_change_ban_log" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."acc_pinned_months" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_figures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_signatures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_goods_tolerances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_vat_filings" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_balances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_unfinished_work" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_runs" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_operations" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;

  DELETE FROM public."acc_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_facts" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_settlements" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_events" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_cash_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."wh_stock_moves" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."wh_value_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_eqaime_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_posting_receipts" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_postings" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  UPDATE public."invoice_payments" x SET "erpDocumentId" = NULL WHERE x."organizationId" = org AND x."erpDocumentId" = ANY(doomed);
  -- The lines that name the document of another line go before the documents: a card of settlement is held by the rows that stand on it.
  DELETE FROM public."erp_opening_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_payment_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_document_advances" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_adjustment_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_offset_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_writeoff_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_documents" d WHERE d."organizationId" = org AND d."id" = ANY(doomed);

  DELETE FROM public."wh_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."wh_balances" ("organizationId", "legalEntityId", "itemId", "warehouseId", "quantity")
  SELECT "organizationId", "legalEntityId", "itemId", "warehouseId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END)
    FROM public."wh_stock_moves" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3, 4;
  DELETE FROM public."wh_value_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."wh_value_balances" ("organizationId", "legalEntityId", "itemId", "costScopeId", "layerId", "quantity", "amount")
  SELECT "organizationId", "legalEntityId", "itemId", "costScopeId", "layerId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END), SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)
    FROM public."wh_value_entries" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3, 4, 5;
  DELETE FROM public."erp_cash_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."erp_cash_balances" ("organizationId", "legalEntityId", "bankAccountId", "amount")
  SELECT "organizationId", "legalEntityId", "bankAccountId", SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)
    FROM public."erp_cash_entries" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3;

  -- The numbers begin anew, after the documents that stayed.
  UPDATE public."erp_document_counters" c
     SET "last" = COALESCE((SELECT MAX(substring(d."number" FROM '([0-9]{1,6})$')::integer) FROM public."erp_documents" d
                             WHERE d."organizationId" = org AND d."legalEntityId" = entity AND d."kind" = c."kind" AND d."numberYear" = c."year"), 0)
   WHERE c."organizationId" = org AND c."legalEntityId" = entity;
  UPDATE public."erp_legal_entities" e SET "resetNumber" = e."resetNumber" + 1, "updatedAt" = CURRENT_TIMESTAMP WHERE e."organizationId" = org AND e."id" = entity;
  PERFORM set_config('app.erp_trial_reset', '', true);
  RETURN made;
END;
$$;
