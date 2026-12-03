-- «Архив» of the boards (owner, 2026-12-03): an archived board stays openable and is
-- listed on /boards/archive. isActive=false remains the archive itself; these two
-- columns only say who archived it and when. No backfill: a board archived before
-- today shows «в архиве раньше».
ALTER TABLE "divisions" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "divisions" ADD COLUMN "archivedById" TEXT;
ALTER TABLE "divisions" ADD CONSTRAINT "divisions_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
