-- «Sifariş qaydaları» (owner, 2026-12-24): where the agent's phone stood when an order was sent, and
-- what the company's order rules found (written at the client, on the route day, with a shelf photo).

ALTER TABLE "pharmacy_phone_orders"
  ADD COLUMN "agentLatitude" DOUBLE PRECISION,
  ADD COLUMN "agentLongitude" DOUBLE PRECISION,
  ADD COLUMN "agentAccuracyMeters" DOUBLE PRECISION,
  ADD COLUMN "fieldCheck" JSONB;

-- A position is a pair inside the globe, or nothing.
ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT "pharmacy_phone_orders_agent_point_check" CHECK (
  ("agentLatitude" IS NULL AND "agentLongitude" IS NULL AND "agentAccuracyMeters" IS NULL)
  OR ("agentLatitude" BETWEEN -90 AND 90 AND "agentLongitude" BETWEEN -180 AND 180
      AND ("agentAccuracyMeters" IS NULL OR "agentAccuracyMeters" >= 0))
);
