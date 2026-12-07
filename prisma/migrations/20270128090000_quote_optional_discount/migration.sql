-- A discount on the quote's optional block (owner 2026-12-07, on his first quote for a customer:
-- «скидка тут только на главные продукты, на дополнительные нет»).
--
-- The monthly, yearly and one-time blocks each had a discount; the block «at the customer's wish»
-- had none, so an option could only be made cheaper line by line, in money.
--
-- A percent, as the recurring blocks take: options are paid in different ways (once, per month),
-- so one amount would have no single meaning. It lowers the price each option shows — options are
-- still counted in no total of the quote and do not enter the contract.
--
-- Additive only: an existing quote has no such discount and reads exactly as it did.

SET lock_timeout = '3s';

ALTER TABLE "quotes"
  ADD COLUMN "optionalDiscountPct" DECIMAL(5, 2);

ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_optional_discount_pct_check"
    CHECK ("optionalDiscountPct" IS NULL OR ("optionalDiscountPct" >= 0 AND "optionalDiscountPct" <= 100));
