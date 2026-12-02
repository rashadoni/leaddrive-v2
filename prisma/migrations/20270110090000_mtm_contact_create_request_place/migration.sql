-- A new doctor's workplace is no longer free text alone (owner 2026-12-02):
-- the agent picks a clinic of the base, or names a new place with its street
-- or the point where he stands. Also where his phone stood when he sent it,
-- for the manager who decides. All optional: an old request reads as before.
ALTER TABLE "mtm_contact_create_requests"
  ADD COLUMN "requestedCustomerId" TEXT,
  ADD COLUMN "placeLatitude" DOUBLE PRECISION,
  ADD COLUMN "placeLongitude" DOUBLE PRECISION,
  ADD COLUMN "requesterLatitude" DOUBLE PRECISION,
  ADD COLUMN "requesterLongitude" DOUBLE PRECISION;
