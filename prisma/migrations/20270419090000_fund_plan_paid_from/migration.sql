-- «Ayrılmış pul»: a purchase paid from its envelope is not saved for again (src/lib/finance/envelopes/plan.ts, `standing`).
-- When a paid envelope is given a new aim, what was paid before that moment is not counted towards it.
--
-- Additive: a nullable column the previous build neither reads nor writes.
ALTER TABLE "fund_plans" ADD COLUMN "paidFrom" TIMESTAMP(3);
