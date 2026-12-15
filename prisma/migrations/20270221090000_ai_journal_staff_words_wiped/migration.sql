-- What staff asked Da Vinci, and what it answered, is the asker's alone (src/lib/ai/interaction-log.ts). Until 2026-12-14
-- the AI journal kept those words and showed them to anyone with AI read; since then new rows are written without them
-- and old ones are hidden on reading. The owner, 2026-12-15: «Да, сотри» — the words of old rows go, time and cost stay.
-- Which row is staff is the journal's own rule (kindSql), copied here; the agent types are CHAT_AGENT_TYPES.
-- The table may stand under tenant RLS, which a migration (no app.org_id) cannot see through: snapshot, disable, restore.
DO $$
DECLARE
  had_rls boolean;
  had_force_rls boolean;
  remaining integer;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force_rls FROM pg_class WHERE oid = 'ai_interaction_logs'::regclass;
  ALTER TABLE "ai_interaction_logs" DISABLE ROW LEVEL SECURITY;

  CREATE TEMP TABLE staff_rows ON COMMIT DROP AS
    SELECT id FROM "ai_interaction_logs"
    WHERE CASE
      WHEN "agentType" IN ('davinci_chat', 'telegram_staff') THEN 'staff'
      WHEN "agentType" IN ('inbox_assist', 'inbox_learning') THEN 'system'
      WHEN "sessionId" IS NOT NULL OR "agentType" IN ('social_monitoring', 'booking_whatsapp')
        OR "userMessage" LIKE 'social\_reply:%' OR "userMessage" LIKE 'demo\_whatsapp:%' THEN 'customers'
      WHEN "agentType" IN ('sales', 'support', 'marketing', 'analyst', 'general') THEN 'staff'
      WHEN "agentType" IS NOT NULL OR "userMessage" ~ '^(\[contract-|agent_sandbox: |meeting_recap:|[a-z_]+:[A-Za-z0-9_-]+$)' OR "model" LIKE 'voyage%' THEN 'system'
      ELSE 'staff' END = 'staff'
      AND ("userMessage" <> '' OR "aiResponse" <> '');

  UPDATE "ai_interaction_logs" SET "userMessage" = '', "aiResponse" = '' WHERE id IN (SELECT id FROM staff_rows);

  SELECT COUNT(*) INTO remaining FROM "ai_interaction_logs" l JOIN staff_rows s ON s.id = l.id WHERE l."userMessage" <> '' OR l."aiResponse" <> '';
  IF remaining > 0 THEN
    RAISE EXCEPTION 'Staff questions still carry their words: %', remaining;
  END IF;

  IF had_rls THEN ALTER TABLE "ai_interaction_logs" ENABLE ROW LEVEL SECURITY; ELSE ALTER TABLE "ai_interaction_logs" DISABLE ROW LEVEL SECURITY; END IF;
  IF had_force_rls THEN ALTER TABLE "ai_interaction_logs" FORCE ROW LEVEL SECURITY; ELSE ALTER TABLE "ai_interaction_logs" NO FORCE ROW LEVEL SECURITY; END IF;
END $$;
