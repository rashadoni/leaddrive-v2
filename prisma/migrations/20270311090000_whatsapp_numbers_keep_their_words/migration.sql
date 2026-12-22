-- From this release a WhatsApp number with no words of its own answers from the organisation's
-- common «ИИ-агент» text, as every other channel always did and as the screen has said since
-- 2026-12-07 (owner 2026-12-22: «Да, делай»; lib/inbox/page-agent whatsAppPageTurn).
--
-- A number whose AI is answering customers right now must not start speaking from a text nobody ever
-- read on WhatsApp: one organisation's common text was written for another company's pages. So every
-- such number gets a page agent of its own holding exactly the words it answers from today — the
-- support agent's instructions, or none. The screen then shows it as «yalnız bu kanal», and «Ümumi
-- mətnə qayıt» puts the common text in its place whenever the company wants it.
--
-- Only where the change would be heard: the organisation has a common agent with words, the number
-- has no agent of its own, and its AI is not switched off (WhatsApp's is on unless the stored mode is
-- «agent» or «learning» — lib/inbox/reply-mode). Everywhere else nothing is written.
--
-- Both tables are tenant tables under row-level security, and a migration has no tenant context,
-- so the insert runs with RLS off and puts it back exactly as it found it.
DO $$
DECLARE
  cc_rls boolean;
  cc_force boolean;
  ag_rls boolean;
  ag_force boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO cc_rls, cc_force
  FROM pg_class WHERE oid = 'channel_configs'::regclass;
  SELECT relrowsecurity, relforcerowsecurity INTO ag_rls, ag_force
  FROM pg_class WHERE oid = 'ai_agent_configs'::regclass;

  ALTER TABLE "channel_configs" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "ai_agent_configs" DISABLE ROW LEVEL SECURITY;

  INSERT INTO "ai_agent_configs" (
    "id", "organizationId", "configName", "agentType", "channelConfigId", "isActive",
    "systemPrompt", "model", "temperature", "maxTokens", "escalationEnabled",
    "toolsEnabled", "escalationRules", "handoffTargets", "intents", "updatedAt"
  )
  SELECT
    gen_random_uuid()::text, cc."organizationId", left('Page: ' || cc."configName", 255), 'inbox_page', cc."id", true,
    NULLIF(btrim(support."systemPrompt"), ''), common."model", common."temperature", common."maxTokens", common."escalationEnabled",
    ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], CURRENT_TIMESTAMP
  FROM "channel_configs" AS cc
  -- The rows the release reads: the common agent (resolveInboxAgent) and the support agent (getSupportAgentConfig).
  JOIN LATERAL (
    SELECT * FROM "ai_agent_configs" AS a
    WHERE a."organizationId" = cc."organizationId" AND a."agentType" = 'inbox' AND a."isActive"
    ORDER BY a."priority" DESC LIMIT 1
  ) AS common ON true
  LEFT JOIN LATERAL (
    SELECT a."systemPrompt" FROM "ai_agent_configs" AS a
    WHERE a."organizationId" = cc."organizationId" AND a."agentType" = 'support' AND a."isActive"
    ORDER BY a."updatedAt" DESC LIMIT 1
  ) AS support ON true
  WHERE cc."channelType" = 'whatsapp'
    AND COALESCE(cc."settings"::jsonb ->> 'replyMode', '') NOT IN ('agent', 'learning')
    AND (
      btrim(COALESCE(common."systemPrompt", '')) <> ''
      OR btrim(COALESCE(common."knowledgeBase", '')) <> ''
      OR btrim(COALESCE(common."greeting", '')) <> ''
      OR common."replyLanguage" IN ('az', 'ru', 'en')
    )
    AND NOT EXISTS (
      SELECT 1 FROM "ai_agent_configs" AS own
      WHERE own."organizationId" = cc."organizationId" AND own."agentType" = 'inbox_page' AND own."channelConfigId" = cc."id"
    );

  IF cc_rls THEN ALTER TABLE "channel_configs" ENABLE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "channel_configs" DISABLE ROW LEVEL SECURITY; END IF;
  IF cc_force THEN ALTER TABLE "channel_configs" FORCE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "channel_configs" NO FORCE ROW LEVEL SECURITY; END IF;

  IF ag_rls THEN ALTER TABLE "ai_agent_configs" ENABLE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "ai_agent_configs" DISABLE ROW LEVEL SECURITY; END IF;
  IF ag_force THEN ALTER TABLE "ai_agent_configs" FORCE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "ai_agent_configs" NO FORCE ROW LEVEL SECURITY; END IF;
END $$;
