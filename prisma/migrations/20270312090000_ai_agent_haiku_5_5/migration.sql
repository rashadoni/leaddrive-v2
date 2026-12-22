-- Owner, 2026-12-22: the previous Haiku is replaced by Haiku 5.5 everywhere, the choice stored on an
-- agent included. The code that calls it already answers for the old name (src/lib/ai/agent-model.ts),
-- and that code must be live first: the one before it sends Haiku 5.5 a temperature and gets a 400.
-- The history of past answers (ai_interaction_logs, ai_usage) keeps the model that really answered.
ALTER TABLE "ai_agent_configs" ALTER COLUMN "model" SET DEFAULT 'claude-haiku-5-5';

DO $$
DECLARE
  had_rls boolean;
  had_force boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force
  FROM pg_class WHERE oid = 'ai_agent_configs'::regclass;

  ALTER TABLE "ai_agent_configs" DISABLE ROW LEVEL SECURITY;

  UPDATE "ai_agent_configs" SET "model" = 'claude-haiku-5-5' WHERE "model" LIKE 'claude-haiku-4-5%';

  IF had_rls THEN ALTER TABLE "ai_agent_configs" ENABLE ROW LEVEL SECURITY; END IF;
  IF had_force THEN ALTER TABLE "ai_agent_configs" FORCE ROW LEVEL SECURITY; END IF;
END $$;
