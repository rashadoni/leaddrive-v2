-- «Hər ay» (owner 2026-12-28, docs/mockups/invoice-monthly): a schedule knows the days it passes over and the prices it
-- will have from a day on. Both are empty for every schedule there is: nothing changes until somebody presses.
ALTER TABLE "recurring_invoices"
  ADD COLUMN "skippedDays" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "nextPrices" JSONB;

-- COALESCE: a CHECK lets a NULL through, and a change without its day would hold from never.
ALTER TABLE "recurring_invoices"
  ADD CONSTRAINT "recurring_invoices_next_prices_check"
  CHECK ("nextPrices" IS NULL OR COALESCE(("nextPrices"->>'from') ~ '^\d{4}-\d{2}-\d{2}$' AND jsonb_typeof("nextPrices"->'prices') = 'object', false));
