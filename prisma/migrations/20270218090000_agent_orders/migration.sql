-- Orders a field agent takes on his phone (owner, 2026-12-14). They live with the phone and WhatsApp orders:
-- the office reviews all of them in one list.

ALTER TABLE "mtm_agents"
  ADD COLUMN "canTakeOrders" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "canUsePlanograms" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "pharmacy_phone_orders"
  ADD COLUMN "agentId" TEXT,
  ADD COLUMN "visitId" TEXT,
  ADD COLUMN "mtmCustomerId" TEXT;

ALTER TABLE "pharmacy_phone_orders"
  ADD CONSTRAINT "pharmacy_phone_orders_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "pharmacy_phone_orders_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "pharmacy_phone_orders_mtmCustomerId_fkey" FOREIGN KEY ("mtmCustomerId") REFERENCES "mtm_customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "pharmacy_phone_orders_organizationId_agentId_createdAt_idx" ON "pharmacy_phone_orders"("organizationId", "agentId", "createdAt");
CREATE INDEX "pharmacy_phone_orders_organizationId_mtmCustomerId_idx" ON "pharmacy_phone_orders"("organizationId", "mtmCustomerId", "createdAt");
CREATE INDEX "pharmacy_phone_orders_visitId_idx" ON "pharmacy_phone_orders"("visitId");

ALTER TABLE "pharmacy_phone_orders" DROP CONSTRAINT "pharmacy_phone_orders_source_check";
ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT "pharmacy_phone_orders_source_check"
  CHECK ("source" IN ('phone', 'whatsapp', 'agent'));

ALTER TABLE "pharmacy_phone_orders" DROP CONSTRAINT "pharmacy_phone_orders_identification_check";
ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT "pharmacy_phone_orders_identification_check"
  CHECK ("pharmacyIdentification" IN ('test_call', 'phone_unique', 'phone_shared', 'named_matched', 'named_on_call', 'unidentified', 'manager_selected', 'agent_selected'));
