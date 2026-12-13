-- Planogram: what a shelf really holds (owner, 2026-12-13: height, depth,
-- automatic layout and the share of the shelf taken from his LeadShelf, with
-- its mistakes left out).
--
-- * mtm_shelf_products — depth of a pack, its brand, «a main product»;
-- * mtm_planograms — depth of the shelves, the department or brand it is for
--   (a shelf's height lies beside its packs, in the JSON);
-- * mtm_planogram_versions — the depth it was published with, frozen as the rest;
-- * mtm_planogram_checks — packs of competitors on the photo and own packs
--   outside the plan: both or neither, so a share is never half counted.
--
-- Only columns the previous build neither reads nor has to fill.

SET lock_timeout = '3s';

ALTER TABLE "mtm_shelf_products"
  ADD COLUMN "depthMm" INTEGER,
  ADD COLUMN "brand" TEXT,
  ADD COLUMN "isKey" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "mtm_shelf_products" ADD CONSTRAINT "mtm_shelf_products_depth_check"
  CHECK ("depthMm" IS NULL OR "depthMm" BETWEEN 10 AND 1000);

ALTER TABLE "mtm_planograms"
  ADD COLUMN "depthMm" INTEGER,
  ADD COLUMN "section" TEXT;
ALTER TABLE "mtm_planograms" ADD CONSTRAINT "mtm_planograms_depth_check"
  CHECK ("depthMm" IS NULL OR "depthMm" BETWEEN 100 AND 1500);

ALTER TABLE "mtm_planogram_versions" ADD COLUMN "depthMm" INTEGER;

ALTER TABLE "mtm_planogram_checks"
  ADD COLUMN "rivalFacings" INTEGER,
  ADD COLUMN "extraOwnFacings" INTEGER;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_share_check" CHECK (
  ("rivalFacings" IS NULL AND "extraOwnFacings" IS NULL)
  OR ("rivalFacings" IS NOT NULL AND "extraOwnFacings" IS NOT NULL
      AND "rivalFacings" BETWEEN 0 AND 2000 AND "extraOwnFacings" BETWEEN 0 AND 2000)
);

CREATE OR REPLACE FUNCTION "mtm_planogram_versions_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."planogramId", NEW."number", NEW."name", NEW."widthMm", NEW."depthMm", NEW."shelves", NEW."facings", NEW."productCount", NEW."publishedAt")
     IS DISTINCT FROM
     (OLD."planogramId", OLD."number", OLD."name", OLD."widthMm", OLD."depthMm", OLD."shelves", OLD."facings", OLD."productCount", OLD."publishedAt")
  THEN
    RAISE EXCEPTION 'a published planogram version cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
