-- The ledger asks the rules of accounts once for a stretch of days a rule holds, not once for every entry (measured 2026-12-31: 1 411 calls for 981 facts, nine tenths of
-- the time of every report that reads the ledger). What an entry stands on is the same: `acc_account_for` still answers. Nothing is rewritten; only the function is replaced.
-- Nested loops are off inside it: the planner does not know how many entries a company has, and compared each with each (ten thousand facts: 1.05 s with them, 0.2 s without).
CREATE OR REPLACE FUNCTION public.acc_reflection_live(p_org text, p_from date, p_to date, p_document text DEFAULT NULL::text)
 RETURNS TABLE("documentId" text, "legalEntityId" text, date timestamp without time zone, kind text, "itemId" text, "itemKind" text, amount numeric, quantity numeric, "debitRole" text, "creditRole" text, debit text, credit text, "layerId" text, "costItemId" text, "vatRate" text, "placeId" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, "itemGroupId" text)
 LANGUAGE sql
 STABLE
 SET enable_nestloop TO off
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
    ('production.output', 'stock', 'ownCost', true, false, 'credit'), ('production.material', 'ownCost', 'stock', false, true, 'debit'), ('production.waste', 'ownCost', 'stock', false, true, 'debit'),
    ('asset.taken', 'ownCost', 'stock', false, true, 'debit'), ('asset.back', 'stock', 'ownCost', true, false, 'credit'),
    -- Bought by an employee with the money he was given (card 047i): the goods on the account of their kind, against him.
    ('accountable.goods', 'stock', 'ownCost', true, false, 'credit'),
    -- Paid at the border (card 047k): onto the same batch, against the customs' own account.
    ('customs.cost', 'stock', 'supplier', true, false, 'credit'),
    -- The VAT nobody takes, in what the goods cost (the rules of accounts, 12.14.4): off the account it waited on.
    ('vat.cost', 'stock', 'inputVat', true, false, 'credit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           f."settlementDocumentId", f."otherDocumentId", f."itemGroupId", f."currency", CASE WHEN f."kind" = 'purchase.vat' AND f."itemId" = '' THEN 'services' ELSE COALESCE(p."erpKind", 'goods') END AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", f."settlementDocumentId", f."otherDocumentId", f."itemGroupId", f."currency", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  -- The answer of the rules changes only on a day a rule begins: each question is asked once for such a stretch of days, not once for every entry.
  starts AS MATERIALIZED (SELECT DISTINCT a."validFrom" AS since FROM public."erp_account_rules" a WHERE a."organizationId" = p_org),
  -- The entries of goods, services and what is lost: which side is the document's own («ready»), and what the rules are asked for the other.
  goods AS (
    SELECT fact.*, r.debit_role, r.credit_role, COALESCE((SELECT MAX(s.since) FROM starts s WHERE s.since <= fact.day), '0001-01-01'::date) AS since,
           CASE WHEN r.own_side = 'debit' THEN NULLIF(fact."account", '') END AS debit_ready,
           CASE WHEN r.own_side <> 'debit' THEN r.debit_role END AS debit_asked, CASE WHEN r.debit_of_goods THEN fact.item_kind ELSE '' END AS debit_part,
           CASE WHEN r.own_side <> 'credit' THEN NULL WHEN fact."account" = '' AND fact."kind" = 'sale.vat' THEN public.acc_split_vat_account(p_org, fact."legalEntityId", fact.day)
             ELSE NULLIF(fact."account", '') END AS credit_ready,
           CASE WHEN r.own_side <> 'credit' THEN r.credit_role END AS credit_asked, CASE WHEN r.credit_of_goods THEN fact.item_kind ELSE '' END AS credit_part
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  -- The entries of money, of settlements and of VAT: for each side what is known without the rules («ready»), and what the rules are asked when it is not.
  said AS (
    SELECT c.*, r.debit_role, r.credit_role, COALESCE((SELECT MAX(s.since) FROM starts s WHERE s.since <= c.day), '0001-01-01'::date) AS since,
           CASE WHEN r.debit_role = 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
                WHEN r.debit_role = 'opening' THEN '000'
                -- «Претензии поставщикам»: the program's own account, as it stands in the form of a return (rule V-04).
                WHEN r.debit_role = 'claim' THEN '177.02.1'
                -- An offset has two sides of settlements: each by the rules of the day.
                WHEN r.debit_role IN ('customer', 'saleVat') THEN NULL
                -- Lost on a new rate: the account of the expense is the fact's own, the debt stands by the rules (card 047j).
                WHEN r.debit_role IN ('ownVat', 'inputVat') OR r.debit_role = 'money' AND c."kind" <> 'transfer.money' THEN NULLIF(c."placeAccount", '')
                ELSE NULLIF(c."account", '') END AS debit_ready,
           CASE WHEN r.debit_role NOT IN ('counter', 'ownVat', 'splitVat', 'budgetVat', 'opening', 'claim') THEN r.debit_role END AS debit_asked,
           CASE WHEN r.debit_role = 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN c."otherPlaceId" ELSE c."placeId" END
                WHEN r.debit_role IN ('saleVat', 'inputVat') THEN c.item_kind ELSE '' END AS debit_part,
           CASE WHEN c."kind" = 'adjust.writeoff' THEN NULL
                WHEN r.credit_role = 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
                WHEN r.credit_role = 'opening' THEN '000'
                WHEN r.credit_role = 'claim' THEN '177.02.1'
                -- «Списание НДС»: «Счёт НДС» is the document's own, as «Счёт дебета» is (rules P-14, P-14a).
                -- «Зачёт НДС» takes the VAT off the account the invoice put it on: by its goods and the rules of its own day (rules P-05, P-08).
                WHEN r.credit_role IN ('money', 'ownVat', 'inputVat') THEN NULLIF(c."placeAccount", '')
                ELSE NULLIF(c."account", '') END AS credit_ready,
           CASE WHEN c."kind" = 'adjust.writeoff' THEN 'customer'
                WHEN r.credit_role NOT IN ('counter', 'budgetVat', 'returnVat', 'opening', 'ownVat', 'ownIncome', 'claim', 'splitVat') THEN r.credit_role END AS credit_asked,
           CASE WHEN c."kind" = 'adjust.writeoff' THEN '' WHEN r.credit_role = 'money' THEN c."placeId" WHEN r.credit_role = 'inputVat' THEN c.item_kind ELSE '' END AS credit_part
      FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                   f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') WHEN f."kind" IN ('accountable.vat', 'accountable.vatLost') THEN CASE WHEN f."itemId" = '' THEN 'services' ELSE COALESCE(p."erpKind", 'goods') END ELSE '' END AS item_kind, CASE WHEN f."kind" LIKE 'asset.%' OR f."kind" = 'accountable.expense' THEN f."itemGroupId" ELSE '' END AS "itemGroupId", f."currency", SUM(f."amount") AS amount
              FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense', 'accountable.vat', 'accountable.vatLost') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
             WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost' OR f."kind" LIKE 'rate.%' OR f."kind" LIKE 'exchange.%' OR f."kind" IN ('customs.vat', 'customs.vatTaken') OR f."kind" LIKE 'asset.%' AND f."kind" NOT IN ('asset.taken', 'asset.back') OR f."kind" LIKE 'accountable.%' AND f."kind" <> 'accountable.goods' OR f."kind" LIKE 'opening.%' AND f."kind" <> 'opening.goods')
             GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 HAVING SUM(f."amount") <> 0) c
      JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'), ('payment.accountable', 'counter', 'money'),
                   ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'), ('receipt.accountable', 'money', 'counter'),
                   ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                   ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                   ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                   ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                   ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat'),
                   ('opening.supplier', 'opening', 'supplier'), ('opening.supplierAdvance', 'advanceOut', 'opening'), ('opening.customer', 'customer', 'opening'), ('opening.customerAdvance', 'opening', 'advanceIn'),
                   ('opening.inputVat', 'counter', 'opening'), ('opening.splitVat', 'counter', 'opening'), ('opening.money', 'money', 'opening'), ('opening.budget', 'opening', 'budgetVat'), ('opening.budgetOver', 'budgetVat', 'opening'),
                   -- Both accounts of a thing the company works with are its own (card 047h): what it costs, what it has worn, whose expense that is.
                   ('asset.opening', 'counter', 'opening'), ('asset.openingWear', 'opening', 'ownVat'), ('asset.wear', 'counter', 'ownVat'), ('asset.wearOff', 'counter', 'ownVat'), ('asset.rest', 'counter', 'ownVat'),
                   -- The report of an employee (card 047i): his account is the document's own; the VAT of what he bought goes to the costs at once.
                   ('accountable.vat', 'inputVat', 'counter'), ('accountable.vatLost', 'counter', 'inputVat'), ('accountable.expense', 'counter', 'ownVat'), ('accountable.supplier', 'supplier', 'ownVat'), ('accountable.supplierAdvance', 'advanceOut', 'ownVat'),
                   -- A new rate (card 047j): a gain is an income, a loss an expense; currency goes through the account of money on its way.
                   ('rate.moneyUp', 'money', 'counter'), ('rate.moneyDown', 'counter', 'money'), ('rate.debtUp', 'ownVat', 'supplier'), ('rate.debtDown', 'supplier', 'ownVat'), ('rate.advanceUp', 'advanceOut', 'ownVat'), ('rate.advanceDown', 'ownVat', 'advanceOut'),
                   ('exchange.out', 'counter', 'money'), ('exchange.in', 'money', 'counter'), ('exchange.gain', 'counter', 'ownVat'), ('exchange.loss', 'counter', 'ownVat'),
                   -- The VAT of the border (card 047k): 241.05 against the customs, and off the budget at once.
                   ('customs.vat', 'ownVat', 'supplier'), ('customs.vatTaken', 'budgetVat', 'ownVat')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
  ),
  answer AS MATERIALIZED (
    SELECT q.role, q.entity, q.part, q.since, public.acc_account_for(p_org, q.role, q.entity, q.part, q.since) AS code
      FROM (SELECT goods.debit_asked AS role, goods."legalEntityId" AS entity, goods.debit_part AS part, goods.since FROM goods WHERE goods.debit_asked IS NOT NULL
            UNION SELECT goods.credit_asked, goods."legalEntityId", goods.credit_part, goods.since FROM goods WHERE goods.credit_asked IS NOT NULL
            UNION SELECT said.debit_asked, said."legalEntityId", said.debit_part, said.since FROM said WHERE said.debit_ready IS NULL AND said.debit_asked IS NOT NULL
            UNION SELECT said.credit_asked, said."legalEntityId", said.credit_part, said.since FROM said WHERE said.credit_ready IS NULL AND said.credit_asked IS NOT NULL) q
  ),
  moved AS (
    SELECT m."documentId", m."itemId", m."date", SUM(m."quantity") AS quantity
      FROM public."wh_stock_moves" m
     WHERE m."organizationId" = p_org AND m."date" >= p_from AND m."date" < p_to + 1 AND (p_document IS NULL OR m."documentId" = p_document)
     GROUP BY m."documentId", m."itemId", m."date"
  )
  SELECT goods."documentId", goods."legalEntityId", goods."date"::timestamp, goods."kind", goods."itemId", goods.item_kind, goods.amount,
         CASE WHEN goods."kind" = 'purchase.goods' THEN moved.quantity ELSE NULLIF(goods.quantity, 0) END, goods.debit_role, goods.credit_role,
         CASE WHEN goods.debit_asked IS NULL THEN goods.debit_ready ELSE d.code END, CASE WHEN goods.credit_asked IS NULL THEN goods.credit_ready ELSE public.acc_in_currency(k.code, goods."currency") END,
         goods."layerId", goods."costItemId", goods."vatRate", '', '', '', goods."settlementDocumentId", '', '', goods."otherDocumentId", goods."itemGroupId"
    FROM goods
    LEFT JOIN answer d ON d.role = goods.debit_asked AND d.entity = goods."legalEntityId" AND d.part = goods.debit_part AND d.since = goods.since
    LEFT JOIN answer k ON k.role = goods.credit_asked AND k.entity = goods."legalEntityId" AND k.part = goods.credit_part AND k.since = goods.since
    LEFT JOIN moved ON moved."documentId" = goods."documentId" AND moved."itemId" = goods."itemId" AND moved."date" = goods."date"
  UNION ALL
  SELECT said."documentId", said."legalEntityId", said."date"::timestamp, said."kind", NULL, said.item_kind, said.amount, NULL, said.debit_role, said.credit_role,
         public.acc_in_currency(COALESCE(said.debit_ready, d.code), said."currency"), public.acc_in_currency(COALESCE(said.credit_ready, k.code), said."currency"),
         '', said."costItemId", said."vatRate", said."placeId", said."otherPlaceId", said."contractId", said."settlementDocumentId", said."cashFlowItemId", said."otherContractId", said."otherDocumentId", said."itemGroupId"
    FROM said
    LEFT JOIN answer d ON said.debit_ready IS NULL AND d.role = said.debit_asked AND d.entity = said."legalEntityId" AND d.part = said.debit_part AND d.since = said.since
    LEFT JOIN answer k ON said.credit_ready IS NULL AND k.role = said.credit_asked AND k.entity = said."legalEntityId" AND k.part = said.credit_part AND k.since = said.since
$function$;
