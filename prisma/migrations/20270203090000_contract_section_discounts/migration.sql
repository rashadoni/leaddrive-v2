-- A contract in two parts (owner 2026-12-08, mock «Договор из разовой и ежемесячной части», «Давай»): a price
-- protocol's one-time and monthly sections each carry their own discount, as a quote's blocks do
-- (src/lib/cpq/blocks.ts), and the protocol prints it as a row under the section — «Endirim 8 %». Every reader of
-- the protocol's money (a share's invoice, the monthly invoice, «Выставить счёт», the text and the PDF) takes it
-- from here (src/lib/clm/payment-schedule.ts `sectionTotals`). Additive: null — no discount, as every protocol so far.
ALTER TABLE "contract_documents" ADD COLUMN "oneTimeDiscountPct" DECIMAL(5,2);
ALTER TABLE "contract_documents" ADD COLUMN "monthlyDiscountPct" DECIMAL(5,2);

-- A discount is more than nothing and at most everything, and only a price protocol has one.
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_section_discount_check" CHECK (
    ("oneTimeDiscountPct" IS NULL OR ("oneTimeDiscountPct" > 0 AND "oneTimeDiscountPct" <= 100))
    AND ("monthlyDiscountPct" IS NULL OR ("monthlyDiscountPct" > 0 AND "monthlyDiscountPct" <= 100))
    AND (("oneTimeDiscountPct" IS NULL AND "monthlyDiscountPct" IS NULL) OR "kind" = 'price_protocol')
  );
