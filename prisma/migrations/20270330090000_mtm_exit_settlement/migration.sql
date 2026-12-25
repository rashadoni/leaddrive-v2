-- Personnel → «Son haqq-hesab»: the sums of a final settlement (owner 2026-12-25, step 2 of
-- docs/module-plans/hr-pay-and-orders.md; src/lib/mtm/final-settlement.ts).
--
--   mtm_employment_exits.settlement — what a person who leaves is paid: the form it was counted with and the sums, sealed;
--     who saved it and when. It is counted again as often as the accountant asks: the order itself is still not rewritten.
--
-- Additive: three nullable columns, a CHECK that every present row passes, and the guard that knows them. The previous
-- build neither reads nor writes any of it.
ALTER TABLE "mtm_employment_exits"
  ADD COLUMN "settlement" TEXT,
  ADD COLUMN "settledBy" TEXT,
  ADD COLUMN "settledAt" TIMESTAMP(3);
ALTER TABLE "mtm_employment_exits"
  -- Sealed, never readable sums; and whose they are is always known.
  ADD CONSTRAINT "mtm_employment_exits_settlement_check" CHECK ("settlement" IS NULL OR (length("settlement") > 0 AND "settlement" !~ '^\s*[{[]')),
  ADD CONSTRAINT "mtm_employment_exits_settled_check" CHECK (("settlement" IS NULL) = ("settledAt" IS NULL) AND ("settlement" IS NULL) = ("settledBy" IS NULL));

CREATE OR REPLACE FUNCTION "mtm_employment_exit_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['handover', 'paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason', 'settlement', 'settledBy', 'settledAt'])
     <> (to_jsonb(OLD) - ARRAY['handover', 'paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason', 'settlement', 'settledBy', 'settledAt']) THEN
    RAISE EXCEPTION 'An order of leaving is not rewritten';
  END IF;
  IF (OLD."signedAt" IS NOT NULL AND NEW."signedAt" IS DISTINCT FROM OLD."signedAt")
     OR (OLD."appliedAt" IS NOT NULL AND NEW."appliedAt" IS DISTINCT FROM OLD."appliedAt")
     OR (OLD."cancelledAt" IS NOT NULL AND NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt") THEN
    RAISE EXCEPTION 'An order of leaving is signed, applied and cancelled once';
  END IF;
  RETURN NEW;
END $$;
