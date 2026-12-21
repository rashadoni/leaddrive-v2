-- ERP 006: drop the dead warehouse stub ("D7 Inventory Management") before the
-- first real warehouse table takes these names. Four tables, no screens, no
-- routes: warehouses, inventory_items, stock_movements, low_stock_alerts.
--
-- Proven empty on production before this change (2026-12-21 06:19 UTC, read-only
-- count: 0 rows in each of the four) and the owner said «Давай» to dropping
-- them. Nothing else references them: their only foreign keys point outward
-- (organizations, products, each other), so no other table needs an ALTER.
-- CASCADE takes their tenant_isolation policies, indexes and CHECKs with them.
--
-- One transaction with SET LOCAL lock_timeout: a lock wait rolls the whole drop
-- back instead of leaving half the stub. IF EXISTS keeps a retry safe:
--   npx prisma migrate resolve --rolled-back 20270228090000_drop_old_inventory_stub
-- then redeploy.

BEGIN;
SET LOCAL lock_timeout = '3s';

DROP TABLE IF EXISTS "low_stock_alerts" CASCADE;
DROP TABLE IF EXISTS "stock_movements" CASCADE;
DROP TABLE IF EXISTS "inventory_items" CASCADE;
DROP TABLE IF EXISTS "warehouses" CASCADE;

COMMIT;
