-- ERP card 047a (rules B-491–B-499b): «Отчёт производства за смену» — one document takes the materials off the warehouse and brings what the workshop made
-- of them, at its planned price; what was cut off comes back as goods of its own batch.

-- 0. «Məhsul» — a kind of goods of its own: what the workshop makes stands on 204.01 (rule B-492).
ALTER TABLE "products" DROP CONSTRAINT "products_erp_kind_check";
ALTER TABLE "products" ADD CONSTRAINT "products_erp_kind_check" CHECK ("erpKind" IS NULL OR "erpKind" IN ('goods', 'materials', 'services', 'product'));
CREATE OR REPLACE FUNCTION acc_program_account(p_role TEXT, p_group TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_role = 'money' THEN CASE WHEN p_group = 'cash' THEN '221.01' ELSE '223.01' END ELSE (
    SELECT own.code FROM (VALUES
      ('stock', 'goods', '205.01'), ('inputVat', 'goods', '241.03'), ('income', 'goods', '601.01.1'), ('expense', 'goods', '701.01'), ('saleVat', 'goods', '701.05.1'),
      ('stock', 'materials', '201.01'), ('inputVat', 'materials', '241.03'),
      ('inputVat', 'services', '241.04'), ('income', 'services', '601.01.1'), ('expense', 'services', '701.01'), ('saleVat', 'services', '701.05.1'),
      ('stock', 'product', '204.01'), ('inputVat', 'product', '241.03'), ('income', 'product', '601.01.1'), ('expense', 'product', '701.01'), ('saleVat', 'product', '701.05.1'),
      ('supplier', '', '531.01'), ('advanceOut', '', '243.01'), ('customer', '', '211.01'), ('advanceIn', '', '543.01')
    ) AS own(role, kind, code)
    WHERE own.role = p_role AND own.kind IN ('', COALESCE(NULLIF(p_group, ''), 'goods'))) END
$$;

-- 1. The document: the account the costs are gathered on, the order of the workshop it closes.
ALTER TABLE "erp_documents" ADD COLUMN "productionOrderId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_production_order_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "production_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_production_check"
  CHECK (("productionOrderId" IS NULL OR "kind" = 'production')
         AND ("kind" <> 'production' OR "counterpartyId" IS NULL AND "contractId" IS NULL AND "costAccount" IS NOT NULL AND ("state" <> 'posted' OR "warehouseId" IS NOT NULL)));
CREATE INDEX "erp_documents_production_order_idx" ON "erp_documents"("productionOrderId") WHERE "productionOrderId" IS NOT NULL;
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_cost_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check" CHECK (((("costAccount" IS NULL) OR (kind = ANY (ARRAY['requisition', 'writeoff', 'surplus', 'production', 'bank_in', 'bank_out', 'cash_in', 'cash_out', 'vat_writeoff'])) OR ((kind = 'debt_adjustment') AND (operation = 'writeoff'))) AND (("costItemId" IS NULL) OR (kind = ANY (ARRAY['requisition', 'writeoff', 'bank_in', 'bank_out', 'cash_in', 'cash_out', 'vat_writeoff'])) OR ((kind = 'debt_adjustment') AND (operation = 'writeoff')))));

-- 2. Its lines: what was made, what went into it, what came back; the group the costs are gathered by, the thing a material went into, and how much the
--    composition says should have gone.
ALTER TABLE "erp_document_lines" ADD COLUMN "part" TEXT;
ALTER TABLE "erp_document_lines" ADD COLUMN "itemGroupId" TEXT;
ALTER TABLE "erp_document_lines" ADD COLUMN "madeItemId" TEXT;
ALTER TABLE "erp_document_lines" ADD COLUMN "normQuantity" DECIMAL(15,3);
ALTER TABLE "erp_document_lines" ADD COLUMN "specId" TEXT;
ALTER TABLE "erp_document_lines" ADD COLUMN "specVersion" INTEGER;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_part_check"
  CHECK (("part" IS NULL AND "madeItemId" IS NULL AND "normQuantity" IS NULL AND "specId" IS NULL OR COALESCE("part" IN ('product', 'material', 'waste'), false))
         AND ("part" IS DISTINCT FROM 'product' OR "madeItemId" IS NULL) AND ("specId" IS NULL OR "part" = 'product') AND ("specVersion" IS NULL OR "specId" IS NOT NULL) AND COALESCE("normQuantity", 0) >= 0);

-- 3. What it says to the books: made at the planned price, materials by FIFO, what came back with a minus — as the program writes it (rule B-496).
ALTER TABLE "erp_facts" ADD COLUMN "itemGroupId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ADD COLUMN "madeItemId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check" CHECK ((kind = ANY (ARRAY['purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense', 'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff', 'return.vat', 'return.vatExpense', 'return.owed', 'return.cost', 'return.supplierVat', 'return.difference', 'return.debt', 'return.advance', 'return.restore', 'vat.restore', 'vat.writeoff', 'opening.supplier', 'opening.supplierAdvance', 'opening.customer', 'opening.customerAdvance', 'opening.inputVat', 'opening.splitVat', 'opening.money', 'opening.budget', 'opening.budgetOver', 'production.output', 'production.material', 'production.waste'])));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check" CHECK ((((account = '') AND ("costItemId" = '')) OR (kind = ANY (ARRAY['sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'vat.restore', 'vat.writeoff', 'purchase.service', 'adjust.writeoff'])) OR (kind ~~ 'payment.%') OR (kind ~~ 'receipt.%') OR (kind ~~ 'return.%') OR (kind ~~ 'production.%') OR (kind = ANY (ARRAY['opening.inputVat', 'opening.splitVat', 'opening.budget', 'opening.budgetOver']))));

-- 4. A material that came back stands below zero among the facts of an ordinary posting.
CREATE OR REPLACE FUNCTION erp_money_line_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  head RECORD;
BEGIN
  SELECT p."kind", p."txid", p."documentId", d."kind" AS document_kind INTO head
    FROM public."erp_postings" p JOIN public."erp_documents" d ON d."organizationId" = p."organizationId" AND d."id" = p."documentId"
   WHERE p."organizationId" = NEW."organizationId" AND p."id" = NEW."postingId";
  IF NOT FOUND OR head."txid" <> pg_current_xact_id() OR NEW."txid" <> pg_current_xact_id() THEN
    RAISE EXCEPTION 'A line of % is taken only to a posting of its own transaction', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF head."documentId" <> NEW."documentId" THEN
    RAISE EXCEPTION 'A line of % names another document than its posting', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."amount" < 0 OR COALESCE((to_jsonb(NEW) ->> 'vat')::numeric, 0) < 0) AND head."kind" NOT IN ('storno', 'document_storno', 'cost_adjustment', 'return')
     AND NOT (TG_TABLE_NAME = 'erp_facts' AND to_jsonb(NEW) ->> 'kind' = 'production.waste')
     AND NOT (TG_TABLE_NAME = 'erp_settlements' AND head.document_kind IN ('bank_in', 'bank_out', 'cash_in', 'cash_out', 'receipt', 'sale', 'debt_adjustment'))
     AND NOT (TG_TABLE_NAME = 'erp_vat_events' AND to_jsonb(NEW) ->> 'event' <> 'charged' AND head.document_kind IN ('bank_out', 'cash_out', 'bank_in', 'cash_in', 'receipt', 'debt_adjustment', 'vat_offset')) THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

-- 5. What the goods cost: as before; a production report both takes and brings.
CREATE OR REPLACE FUNCTION erp_posting_value_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric; v_moved numeric; v_facts bigint; v_all bigint;
BEGIN
  SELECT COALESCE(SUM(CASE "kind" WHEN 'production.waste' THEN -"amount" ELSE "amount" END) FILTER (WHERE "kind" IN ('purchase.goods', 'surplus.goods', 'opening.goods', 'production.output', 'production.waste')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'return.cost', 'production.material')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'transfer.goods'), 0),
         COUNT(*) FILTER (WHERE "kind" IN ('surplus.goods', 'opening.goods', 'writeoff.cost', 'requisition.cost')), COUNT(*)
    INTO v_goods, v_cost, v_moved, v_facts, v_all FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF NOT EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    IF EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'production.output', 'production.material', 'production.waste')) THEN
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
  IF (v_kind IN ('receipt', 'surplus', 'opening', 'receipt_correction', 'production') AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer', 'writeoff', 'requisition', 'customer_return', 'supplier_return', 'production') AND v_out <> v_cost)
     OR (v_kind = 'transfer' AND v_in <> v_out) OR (v_kind = 'operation' AND (v_out <> v_cost OR v_in <> v_goods + v_moved)) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$function$;

-- 6. The entries, with the group the costs of the workshop stand under. The answer has one column more, so both functions are made anew.
ALTER TABLE "acc_pinned_entries" ADD COLUMN "itemGroupId" TEXT;
DROP FUNCTION acc_reflection(TEXT, DATE, DATE, TEXT);
DROP FUNCTION acc_reflection_live(TEXT, DATE, DATE, TEXT);
CREATE FUNCTION acc_reflection_live(p_org text, p_from date, p_to date, p_document text DEFAULT NULL::text)
 RETURNS TABLE("documentId" text, "legalEntityId" text, date timestamp without time zone, kind text, "itemId" text, "itemKind" text, amount numeric, quantity numeric, "debitRole" text, "creditRole" text, debit text, credit text, "layerId" text, "costItemId" text, "vatRate" text, "placeId" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, "itemGroupId" text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('purchase.service', 'ownCost', 'supplier', false, false, 'debit'),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit'),
    ('return.cost', 'claim', 'stock', false, true, 'debit'),
    ('production.output', 'stock', 'ownCost', true, false, 'credit'), ('production.material', 'ownCost', 'stock', false, true, 'debit'), ('production.waste', 'ownCost', 'stock', false, true, 'debit')),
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
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId", ''
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') ELSE '' END AS item_kind, SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost' OR f."kind" LIKE 'opening.%' AND f."kind" <> 'opening.goods')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                 ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                 ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat'),
                 ('opening.supplier', 'opening', 'supplier'), ('opening.supplierAdvance', 'advanceOut', 'opening'), ('opening.customer', 'customer', 'opening'), ('opening.customerAdvance', 'opening', 'advanceIn'),
                 ('opening.inputVat', 'counter', 'opening'), ('opening.splitVat', 'counter', 'opening'), ('opening.money', 'money', 'opening'), ('opening.budget', 'opening', 'budgetVat'), ('opening.budgetOver', 'budgetVat', 'opening')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$function$;
CREATE FUNCTION acc_reflection(p_org text, p_from date, p_to date, p_document text DEFAULT NULL::text)
 RETURNS TABLE("documentId" text, "legalEntityId" text, date timestamp without time zone, kind text, "itemId" text, "itemKind" text, amount numeric, quantity numeric, "debitRole" text, "creditRole" text, debit text, credit text, "layerId" text, "costItemId" text, "vatRate" text, "placeId" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, "itemGroupId" text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT r."documentId", r."legalEntityId", r."date", r."kind", r."itemId", r."itemKind", r."amount", r."quantity", r."debitRole", r."creditRole", r."debit", r."credit", r."layerId", r."costItemId", r."vatRate", r."placeId", r."otherPlaceId", r."contractId", r."settlementDocumentId", r."cashFlowItemId", r."otherContractId", r."otherDocumentId", r."itemGroupId"
    FROM public.acc_reflection_live(p_org, p_from, p_to, p_document) r
   WHERE NOT EXISTS (SELECT 1 FROM public."acc_pinned_months" m WHERE m."organizationId" = p_org AND m."legalEntityId" = r."legalEntityId" AND m."month" = date_trunc('month', r."date")::date)
  UNION ALL
  SELECT e."documentId", e."legalEntityId", e."date", e."kind", e."itemId", e."itemKind", e."amount", e."quantity", e."debitRole", e."creditRole", e."debit", e."credit", e."layerId", e."costItemId", e."vatRate", e."placeId", e."otherPlaceId", e."contractId", e."settlementDocumentId", e."cashFlowItemId", e."otherContractId", e."otherDocumentId", e."itemGroupId"
    FROM public."acc_pinned_entries" e
   WHERE e."organizationId" = p_org AND e."date" >= p_from AND e."date" < p_to + 1 AND (p_document IS NULL OR e."documentId" = p_document)
$function$;
CREATE OR REPLACE FUNCTION acc_pin_months(p_org text, p_entity text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  upto DATE;
  begins DATE;
  made INTEGER;
BEGIN
  SELECT MAX(b."until") INTO upto FROM public."erp_change_bans" b WHERE b."organizationId" = p_org AND b."legalEntityId" = p_entity AND b."scope" = 'all' AND b."section" IN ('', 'accounting');
  DELETE FROM public."acc_pinned_months" m WHERE m."organizationId" = p_org AND m."legalEntityId" = p_entity AND (upto IS NULL OR (m."month" + interval '1 month' - interval '1 day')::date > upto);
  IF upto IS NULL THEN RETURN 0; END IF;
  SELECT date_trunc('month', MIN(f."date"))::date INTO begins FROM public."erp_facts" f WHERE f."organizationId" = p_org AND f."legalEntityId" = p_entity;
  IF begins IS NULL THEN RETURN 0; END IF;
  WITH fresh AS (
    INSERT INTO public."acc_pinned_months" ("organizationId", "legalEntityId", "month")
    SELECT p_org, p_entity, one::date FROM generate_series(begins::timestamp, date_trunc('month', upto)::timestamp, interval '1 month') one
     WHERE (one + interval '1 month' - interval '1 day')::date <= upto
    ON CONFLICT DO NOTHING RETURNING "month"
  )
  INSERT INTO public."acc_pinned_entries" ("organizationId", "month", "lineNo", "documentId", "legalEntityId", "date", "kind", "itemId", "itemKind", "amount", "quantity", "debitRole", "creditRole", "debit", "credit", "layerId", "costItemId", "vatRate", "placeId", "otherPlaceId", "contractId", "settlementDocumentId", "cashFlowItemId", "otherContractId", "otherDocumentId", "itemGroupId")
  SELECT p_org, fresh."month", row_number() OVER (PARTITION BY fresh."month" ORDER BY r."date", r."documentId", r."kind")::integer, r."documentId", r."legalEntityId", r."date", r."kind", r."itemId", r."itemKind", r."amount", r."quantity", r."debitRole", r."creditRole", r."debit", r."credit", r."layerId", r."costItemId", r."vatRate", r."placeId", r."otherPlaceId", r."contractId", r."settlementDocumentId", r."cashFlowItemId", r."otherContractId", r."otherDocumentId", r."itemGroupId"
    FROM fresh CROSS JOIN LATERAL public.acc_reflection_live(p_org, fresh."month", (fresh."month" + interval '1 month' - interval '1 day')::date) r
   WHERE r."legalEntityId" = p_entity;
  GET DIAGNOSTICS made = ROW_COUNT;
  RETURN made;
END;
$function$;
