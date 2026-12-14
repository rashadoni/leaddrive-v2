-- How a deal's line is paid, when it came from a quote («CRM, 20 users, every month»): the quote's line says it,
-- and it may differ from the catalog product or have no product at all. Null — read from the product, as before.
ALTER TABLE "deal_line_items" ADD COLUMN "billingPeriod" TEXT;
ALTER TABLE "deal_line_items" ADD CONSTRAINT "deal_line_items_billing_period_check"
  CHECK ("billingPeriod" IS NULL OR "billingPeriod" IN ('once', 'month', 'year'));
