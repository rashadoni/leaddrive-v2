-- Products say how they are sold; a quote stands in blocks (owner 2026-12-05,
-- mockup «Продукты и КП с подпиской» — «Давай»).
--
-- A subscription per camera per month, a one-time setup and an optional
-- integration «by agreement» could not be written into one quote: a product was
-- a name and one price, and a quote was one sum.
--
-- Additive only. No row is rewritten: an existing product has no billing period
-- («not chosen», sells as a one-time line, as it did), an existing quote line is
-- `once`, an existing quote has no VAT, no term and no recurring discount — so
-- every quote written before this migration computes to the totals it has.

SET lock_timeout = '3s';

ALTER TABLE "products"
  ADD COLUMN "billingPeriod" TEXT,
  ADD COLUMN "priceMode" TEXT NOT NULL DEFAULT 'fixed',
  ADD COLUMN "priceTiers" JSONB,
  ADD COLUMN "optionalInQuote" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "products"
  ADD CONSTRAINT "products_billing_period_check"
    CHECK ("billingPeriod" IS NULL OR "billingPeriod" IN ('once', 'month', 'year')),
  ADD CONSTRAINT "products_price_mode_check"
    CHECK ("priceMode" IN ('fixed', 'tiered', 'on_request')),
  -- A price that depends on the quantity has steps to depend on.
  ADD CONSTRAINT "products_price_tiers_check"
    CHECK ("priceMode" <> 'tiered' OR ("priceTiers" IS NOT NULL AND jsonb_typeof("priceTiers") = 'array' AND jsonb_array_length("priceTiers") > 0));

ALTER TABLE "quote_line_items"
  ADD COLUMN "billingPeriod" TEXT NOT NULL DEFAULT 'once',
  ADD COLUMN "unit" TEXT,
  ADD COLUMN "optional" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "priceOnRequest" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "priceTiers" JSONB;

ALTER TABLE "quote_line_items"
  ADD CONSTRAINT "quote_line_items_billing_period_check"
    CHECK ("billingPeriod" IN ('once', 'month', 'year')),
  -- «By agreement» carries no price and is counted nowhere.
  ADD CONSTRAINT "quote_line_items_price_on_request_check"
    CHECK (NOT "priceOnRequest" OR ("optional" AND "lineTotal" = 0));

ALTER TABLE "quotes"
  ADD COLUMN "monthlyDiscountPct" DECIMAL(5, 2),
  ADD COLUMN "yearlyDiscountPct" DECIMAL(5, 2),
  ADD COLUMN "vatPct" DECIMAL(5, 2),
  ADD COLUMN "termMonths" INTEGER,
  ADD COLUMN "trialDays" INTEGER;

ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_monthly_discount_pct_check"
    CHECK ("monthlyDiscountPct" IS NULL OR ("monthlyDiscountPct" >= 0 AND "monthlyDiscountPct" <= 100)),
  ADD CONSTRAINT "quotes_yearly_discount_pct_check"
    CHECK ("yearlyDiscountPct" IS NULL OR ("yearlyDiscountPct" >= 0 AND "yearlyDiscountPct" <= 100)),
  ADD CONSTRAINT "quotes_vat_pct_check"
    CHECK ("vatPct" IS NULL OR ("vatPct" >= 0 AND "vatPct" <= 100)),
  ADD CONSTRAINT "quotes_term_months_check"
    CHECK ("termMonths" IS NULL OR ("termMonths" >= 1 AND "termMonths" <= 120)),
  ADD CONSTRAINT "quotes_trial_days_check"
    CHECK ("trialDays" IS NULL OR ("trialDays" >= 1 AND "trialDays" <= 365));
