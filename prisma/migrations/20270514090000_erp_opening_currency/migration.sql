-- ERP card 047q (rules D-13.10–D-13.13): a balance entered in foreign currency. '' — manats, as everywhere in the books; `amount` stays in manats, whatever the rate says.
ALTER TABLE "erp_opening_lines" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_opening_lines" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
-- Money in a bank, and what we owe a supplier or gave him ahead: he has no VAT here, that is paid at the customs.
ALTER TABLE "erp_opening_lines" ADD CONSTRAINT "erp_opening_lines_currency_check" CHECK ("currencyAmount" >= 0 AND CASE WHEN "currency" = '' THEN "currencyAmount" = 0
  ELSE "currency" ~ '^[A-Z]{3}$' AND "currency" <> 'AZN' AND ("bankAccountId" IS NOT NULL OR "debtKind" IS NOT NULL) AND "vat" = 0 AND NOT "includesVat" AND NOT "wholeVat" END);
