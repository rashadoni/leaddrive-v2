-- Owner, 2026-12-23 («Да, переведи»): the inbox agents that answer customers move from Sonnet to
-- Haiku 5.5 — an answer costs about $0.001 instead of $0.017. Only the agents of the inbox: the
-- organization's common one and the ones of single pages and numbers. An agent somebody set to Opus
-- stays, and anybody can choose Sonnet again in the agent's settings.
DO $$
DECLARE
  had_rls boolean;
  had_force boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force
  FROM pg_class WHERE oid = 'ai_agent_configs'::regclass;

  ALTER TABLE "ai_agent_configs" DISABLE ROW LEVEL SECURITY;

  UPDATE "ai_agent_configs" SET "model" = 'claude-haiku-5-5'
  WHERE "agentType" IN ('inbox', 'inbox_page') AND "model" LIKE 'claude-sonnet-%';

  IF had_rls THEN ALTER TABLE "ai_agent_configs" ENABLE ROW LEVEL SECURITY; END IF;
  IF had_force THEN ALTER TABLE "ai_agent_configs" FORCE ROW LEVEL SECURITY; END IF;
END $$;
