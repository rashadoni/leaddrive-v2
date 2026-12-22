-- ERP card 012, the deploy's tenant cascade check: a table of the tenant keeps exactly one foreign key that names
-- "organizationId" — the one that goes with the organization (prisma/verification/
-- tenant-delete-cascade-artifact-state.sql). The keys from a product to its folder and its item group named
-- ("organizationId", …) as the books' own tables do, and "products" is one of the checked tables: the release of
-- 2026-12-22 stopped on them after this migration's predecessor was applied. They are made again on the id alone.
-- A folder's and a group's id is unique by itself (a uuid or a cuid); that the folder is the product's own company's
-- the application checks when it writes (src/lib/erp/nomenclature-store.ts, checkLinks).
-- The deploy checks the same before it migrates, so production got these statements by hand first; written to
-- run again over that without a change.
SET LOCAL lock_timeout = '3s';

ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_erp_folder_fkey";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_erp_nomenclature_group_fkey";

CREATE UNIQUE INDEX IF NOT EXISTS "erp_item_folders_id_key" ON "erp_item_folders"("id");
CREATE UNIQUE INDEX IF NOT EXISTS "erp_nomenclature_groups_id_key" ON "erp_nomenclature_groups"("id");

ALTER TABLE "products" ADD CONSTRAINT "products_erp_folder_fkey"
  FOREIGN KEY ("folderId") REFERENCES "erp_item_folders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "products" ADD CONSTRAINT "products_erp_nomenclature_group_fkey"
  FOREIGN KEY ("nomenclatureGroupId") REFERENCES "erp_nomenclature_groups"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
