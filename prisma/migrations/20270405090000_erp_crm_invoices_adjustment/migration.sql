-- ERP card 036 (rules CH-04, CH-04a, CH-05, CH-07a, CH-08, CH-09, R-05–R-08, R-06a, A-46b): an invoice of the CRM is paid by a payment of the books, a
-- supplier's service comes by «Поступление», debts and advances close one another by «Корректировка долга», and «Акт сверки» is kept.

-- «Счет на оплату» of the money that came for an invoice, and the payment of the CRM that was taken before the first sale (rules CH-04, CH-08).
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_invoice_kind_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_invoice_kind_check" CHECK ("invoiceId" IS NULL OR "kind" IN ('sale', 'bank_in', 'cash_in'));
ALTER TABLE "erp_documents" ADD COLUMN "takesPaymentId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_takes_payment_check" CHECK ("takesPaymentId" IS NULL OR "kind" IN ('bank_in', 'cash_in'));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_takes_payment_fkey" FOREIGN KEY ("takesPaymentId") REFERENCES "invoice_payments"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_documents_takes_payment_key" ON "erp_documents" ("takesPaymentId") WHERE "takesPaymentId" IS NOT NULL AND "state" <> 'marked';

-- The payment of the CRM a document of the books stands behind: it is taken off in the document, not in the CRM.
ALTER TABLE "invoice_payments" ADD COLUMN "erpDocumentId" TEXT;
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_erp_document_fkey"
  FOREIGN KEY ("organizationId", "erpDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "invoice_payments_erp_document_key" ON "invoice_payments" ("organizationId", "erpDocumentId") WHERE "erpDocumentId" IS NOT NULL;

-- «Поступление» with the operation «Услуги (акт)», and the supplier's bill of the CRM it was made from: one bill — one document (rule CH-09).
ALTER TABLE "erp_documents" ADD COLUMN "billId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_bill_check" CHECK ("billId" IS NULL OR "kind" = 'receipt' AND "operation" = 'services');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_bill_fkey" FOREIGN KEY ("billId") REFERENCES "bills"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_documents_bill_key" ON "erp_documents" ("billId") WHERE "billId" IS NOT NULL AND "state" <> 'marked';

ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check"
  CHECK (CASE WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
              WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
              WHEN "kind" = 'debt_adjustment' THEN COALESCE("operation" IN ('customer_advances', 'supplier_advances', 'debts', 'writeoff'), false)
              WHEN "kind" = 'receipt' THEN "operation" IS NULL OR "operation" IN ('goods', 'services')
              ELSE "operation" IS NULL OR "operation" = 'goods' END);
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_cost_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check"
  CHECK (("costAccount" IS NULL OR "kind" IN ('requisition', 'writeoff', 'surplus', 'bank_in', 'bank_out', 'cash_in', 'cash_out') OR "kind" = 'debt_adjustment' AND "operation" = 'writeoff')
         AND ("costItemId" IS NULL OR "kind" IN ('requisition', 'writeoff', 'bank_in', 'bank_out', 'cash_in', 'cash_out') OR "kind" = 'debt_adjustment' AND "operation" = 'writeoff'));

-- The lines of «Корректировка долга»: what is taken and what it closes, each on the document of its settlement.
CREATE TABLE "erp_adjustment_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "part" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "debtKind" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "settlementDocumentId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "erp_adjustment_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_adjustment_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_adjustment_lines_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "erp_adjustment_lines_part_check" CHECK ("part" IN ('taken', 'closed') AND "side" IN ('customer', 'supplier') AND "debtKind" IN ('debt', 'advance'))
);
ALTER TABLE "erp_adjustment_lines" ADD CONSTRAINT "erp_adjustment_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_adjustment_lines" ADD CONSTRAINT "erp_adjustment_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_adjustment_lines" ADD CONSTRAINT "erp_adjustment_lines_contract_fkey"
  FOREIGN KEY ("organizationId", "contractId") REFERENCES "erp_contracts"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_adjustment_lines" ADD CONSTRAINT "erp_adjustment_lines_settlement_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_adjustment_lines_once_key" ON "erp_adjustment_lines" ("organizationId", "documentId", "side", "debtKind", "contractId", "settlementDocumentId");
CREATE INDEX "erp_adjustment_lines_settlement_idx" ON "erp_adjustment_lines" ("organizationId", "settlementDocumentId");

-- «Акт сверки расчетов»: the period, what stood then between the two, and what the other side has.
CREATE TABLE "erp_reconciliations" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    "side" TEXT,
    "agreed" BOOLEAN NOT NULL DEFAULT false,
    "opening" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "theirs" DECIMAL(18,2),
    "lines" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "erp_reconciliations_pkey" PRIMARY KEY ("organizationId", "documentId"),
    CONSTRAINT "erp_reconciliations_side_check" CHECK ("side" IS NULL OR "side" IN ('customer', 'supplier')),
    CONSTRAINT "erp_reconciliations_period_check" CHECK ("dateFrom" <= "dateTo"),
    CONSTRAINT "erp_reconciliations_lines_check" CHECK (jsonb_typeof("lines") = 'array')
);
ALTER TABLE "erp_reconciliations" ADD CONSTRAINT "erp_reconciliations_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_reconciliations" ADD CONSTRAINT "erp_reconciliations_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $rls$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['erp_adjustment_lines', 'erp_reconciliations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON public.%I
      USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
      WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)$p$, t);
  END LOOP;
END;
$rls$;

-- A service is a cost on the account of its line. A correction of debts has two settlements in one entry: the second stands beside the first.
ALTER TABLE "erp_facts" ADD COLUMN "otherContractId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ADD COLUMN "otherDocumentId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_other_document_check"
  CHECK (("otherDocumentId" <> '') = ("kind" IN ('adjust.advance', 'adjust.advanceOut', 'adjust.debts')) AND ("otherContractId" <> '') = ("otherDocumentId" <> ''));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check"
  CHECK ("kind" IN ('purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods',
                    'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense',
                    'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back',
                    'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check"
  CHECK ("account" = '' AND "costItemId" = ''
         OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'purchase.service', 'adjust.writeoff')
         OR "kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%');

-- A correction takes from the debts and the advances in its own ordinary posting, as an invoice and a payment do.
CREATE OR REPLACE FUNCTION erp_money_line_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
     AND NOT (TG_TABLE_NAME = 'erp_settlements' AND head.document_kind IN ('bank_in', 'bank_out', 'cash_in', 'cash_out', 'receipt', 'sale', 'debt_adjustment'))
     AND NOT (TG_TABLE_NAME = 'erp_vat_events' AND to_jsonb(NEW) ->> 'event' <> 'charged' AND head.document_kind IN ('bank_out', 'cash_out', 'bank_in', 'cash_in', 'receipt', 'debt_adjustment')) THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- The entries of the open days: as before, with a supplier's service and with the debts that close one another.
DROP FUNCTION acc_ledger(TEXT, DATE, DATE);
DROP FUNCTION acc_reflection(TEXT, DATE, DATE, TEXT);
CREATE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT, "costItemId" TEXT, "vatRate" TEXT,
               "placeId" TEXT, "otherPlaceId" TEXT, "contractId" TEXT, "settlementDocumentId" TEXT, "cashFlowItemId" TEXT, "otherContractId" TEXT, "otherDocumentId" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('purchase.service', 'ownCost', 'supplier', false, false, 'debit'),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", p."erpKind"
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', '', '', '', ''
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
  UNION ALL
  SELECT c."documentId", c."legalEntityId", c."date"::timestamp, c."kind", NULL, '', c.amount, NULL, r.debit_role, r.credit_role,
         CASE r.debit_role
           WHEN 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."otherPlaceId", c.day))
                                  ELSE COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day)) END
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", SUM(f."amount") AS amount
            FROM public."erp_facts" f
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

CREATE FUNCTION acc_ledger(p_org TEXT, p_from DATE, p_to DATE)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "debit" TEXT, "credit" TEXT, "amount" NUMERIC, "manual" BOOLEAN)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r."documentId", r."legalEntityId", r."date", r."debit", r."credit", r."amount", false
    FROM public.acc_reflection(p_org, p_from, p_to) r WHERE r."debit" IS NOT NULL AND r."credit" IS NOT NULL
  UNION ALL
  SELECT e."documentId", e."legalEntityId", e."date"::timestamp, e."debit", e."credit", SUM(e."amount"), e."manual"
    FROM public."acc_entries" e
   WHERE e."organizationId" = p_org AND e."date" >= p_from AND e."date" < p_to + 1
   GROUP BY e."documentId", e."legalEntityId", e."date", e."debit", e."credit", e."manual" HAVING SUM(e."amount") <> 0
$$;

-- What a posting owes and is owed: as before; a service is charged as goods are, and a correction moves only debts.
CREATE OR REPLACE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD; v_cash RECORD;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('purchase.goods', 'purchase.service')), 0) AS goods, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0) AS goods_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.revenue'), 0) AS revenue, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.vat'), 0) AS revenue_vat,
         COALESCE(SUM(CASE "kind" WHEN 'vat.due' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" IN ('vat.due', 'vat.back')), 0) AS due,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.advance'), 0) AS set_in, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.advanceOut'), 0) AS set_out,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.debts'), 0) AS crossed, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.writeoff'), 0) AS lost, COUNT(*) FILTER (WHERE "kind" LIKE 'adjust.%') AS adjusted, COUNT(*) AS lines,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'advance.vat'), 0) AS advance_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('advance.customer', 'advance.supplier')), 0) AS taken,
         COALESCE(SUM(CASE WHEN "kind" LIKE 'receipt.%' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" LIKE 'receipt.%' OR "kind" LIKE 'payment.%'), 0) AS came
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'supplier'), 0) AS supplier,
         COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'customer'), 0) AS customer, COUNT(*) AS lines,
         COALESCE(SUM("amount") FILTER (WHERE "debtKind" = 'advance'), 0) AS advance,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'customer' AND "debtKind" = 'debt'), 0) AS customer_debt, COALESCE(SUM("amount") FILTER (WHERE "side" = 'customer' AND "debtKind" = 'advance'), 0) AS customer_advance,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'supplier' AND "debtKind" = 'debt'), 0) AS supplier_debt, COALESCE(SUM("amount") FILTER (WHERE "side" = 'supplier' AND "debtKind" = 'advance'), 0) AS supplier_advance
    INTO v_owed FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0) AS came, COUNT(*) AS lines
    INTO v_cash FROM public."erp_cash_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought, COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due_vat,
         COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'sale' AND "event" = 'paid'), 0) AS paid_by_customer, COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'settled'), 0) AS paid_to_supplier,
         COUNT(*) FILTER (WHERE "event" IN ('paid', 'settled')) AS paid_lines, COUNT(*) FILTER (WHERE "event" = 'recognized') AS due_lines
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF v_cash.lines > 0 THEN
    -- Paid to a supplier, the debt falls or the advance grows by what left; received from a customer, by what came.
    IF v_fact.came <> v_cash.came OR v_owed.lines > 0 AND v_owed.supplier - v_owed.customer <> v_cash.came OR v_fact.goods <> 0 OR v_fact.goods_vat <> 0 OR v_fact.revenue <> 0 OR v_fact.revenue_vat <> 0 THEN
      RAISE EXCEPTION 'The money of posting % does not agree with its settlements', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    -- What was paid off by cost and by VAT is what was paid off; what went to the budget is what the entries say went there. A payment posted
    -- before this card has neither, and its storno has none either.
    IF v_vat.bought <> 0 OR v_vat.bought_vat <> 0 OR v_vat.sold <> 0 OR v_vat.sold_vat <> 0 OR v_vat.due_lines > 0 AND v_vat.due_vat <> v_fact.due
       OR v_vat.paid_lines > 0 AND (v_vat.paid_by_customer <> -v_owed.customer OR v_vat.paid_to_supplier <> -v_owed.supplier) THEN
      RAISE EXCEPTION 'The VAT of posting % does not agree with its money', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Корректировка долга»: the debts and the advances fall by what the entries say, each on its own side; the VAT that was paid moves with them,
  -- a counter debt pays both invoices, and a debt written off is not paid (rules R-05, R-06a).
  IF v_fact.adjusted > 0 THEN
    IF v_fact.adjusted <> v_fact.lines OR v_owed.customer_debt <> -(v_fact.set_in + v_fact.crossed + v_fact.lost) OR v_owed.customer_advance <> -v_fact.set_in
       OR v_owed.supplier_debt <> -(v_fact.set_out + v_fact.crossed) OR v_owed.supplier_advance <> -v_fact.set_out
       OR v_vat.bought <> 0 OR v_vat.sold <> 0 OR v_vat.due_lines > 0 OR v_vat.paid_by_customer <> v_fact.crossed OR v_vat.paid_to_supplier <> v_fact.crossed THEN
      RAISE EXCEPTION 'The debts of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Счёт-фактура на аванс» charges the VAT of an advance once more, and does nothing else.
  IF v_fact.due <> 0 THEN
    IF v_fact.due <> v_vat.due_vat OR v_owed.lines > 0 OR v_vat.sold <> 0 OR v_vat.bought <> 0 OR v_fact.goods <> 0 OR v_fact.revenue <> 0 OR v_fact.taken <> 0 THEN
      RAISE EXCEPTION 'The VAT of posting % does not agree with its money', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- An invoice (cards 024–026) and the advance it takes (card 035): what it took from the advances is what its debt fell by; the VAT of the advance
  -- it brings back makes the debt larger, and leaves the invoice the rest of its own — or none, when the advance had more.
  IF v_fact.came <> 0 OR v_owed.advance <> -v_fact.taken OR v_owed.supplier <> v_fact.goods + v_fact.goods_vat OR v_vat.bought <> v_fact.goods OR v_vat.bought_vat <> v_fact.goods_vat
     OR v_owed.customer <> v_fact.revenue + (CASE WHEN v_vat.due_vat = 0 THEN v_fact.revenue_vat + v_fact.advance_vat ELSE 0 END)
     OR v_fact.revenue_vat <> (CASE WHEN v_vat.sold_vat >= 0 THEN GREATEST(v_vat.sold_vat - v_fact.advance_vat, 0) ELSE LEAST(v_vat.sold_vat - v_fact.advance_vat, 0) END) OR v_fact.revenue <> v_vat.sold + v_vat.due_vat
     OR (v_vat.due <> 0 OR v_vat.due_vat <> 0) AND (v_vat.due <> v_vat.sold OR v_vat.due_vat <> v_vat.sold_vat) OR v_vat.paid_by_customer <> 0 OR v_vat.paid_to_supplier <> 0 THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;
