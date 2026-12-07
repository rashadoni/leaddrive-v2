-- The inbox AI answers where the channel is set to «AI cavab verir»; the organisation-wide
-- switch `aiAutoReply` above it is gone (owner 2026-12-07). Before this release a channel set to
-- AI in an organisation with the switch off answered nothing, and the backlog sweep did nothing
-- for it either. Keep exactly that: such channels become «Əməkdaşlar» and the sweep is turned off,
-- so no organisation starts receiving AI replies it did not get yesterday.
--
-- WhatsApp is left alone: its assistant never read the switch, so it answers as it did. Only the
-- backlog sweep (which did read it) is turned off for those organisations.
--
-- Both tables are tenant tables under row-level security, and a migration has no tenant context,
-- so the update runs with RLS off and puts it back exactly as it found it.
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

  -- `features` is a JSON array, but older rows may hold it as a JSON string; the switch's name
  -- appears in the text form either way, and no other flag contains it.
  UPDATE "channel_configs" AS cc
  SET "settings" = jsonb_set(cc."settings"::jsonb, '{replyMode}', '"agent"'::jsonb, true),
      "updatedAt" = CURRENT_TIMESTAMP
  FROM "organizations" AS o
  WHERE o."id" = cc."organizationId"
    AND position('aiAutoReply' IN COALESCE(o."features"::text, '')) = 0
    AND cc."channelType" <> 'whatsapp'
    AND jsonb_typeof(cc."settings"::jsonb) = 'object'
    AND cc."settings"::jsonb ->> 'replyMode' = 'ai';

  UPDATE "ai_agent_configs" AS ag
  SET "autonomousBacklogEnabled" = false,
      "updatedAt" = CURRENT_TIMESTAMP
  FROM "organizations" AS o
  WHERE o."id" = ag."organizationId"
    AND position('aiAutoReply' IN COALESCE(o."features"::text, '')) = 0
    AND ag."agentType" = 'inbox'
    AND ag."autonomousBacklogEnabled" = true;

  IF cc_rls THEN ALTER TABLE "channel_configs" ENABLE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "channel_configs" DISABLE ROW LEVEL SECURITY; END IF;
  IF cc_force THEN ALTER TABLE "channel_configs" FORCE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "channel_configs" NO FORCE ROW LEVEL SECURITY; END IF;

  IF ag_rls THEN ALTER TABLE "ai_agent_configs" ENABLE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "ai_agent_configs" DISABLE ROW LEVEL SECURITY; END IF;
  IF ag_force THEN ALTER TABLE "ai_agent_configs" FORCE ROW LEVEL SECURITY;
  ELSE ALTER TABLE "ai_agent_configs" NO FORCE ROW LEVEL SECURITY; END IF;
END $$;
