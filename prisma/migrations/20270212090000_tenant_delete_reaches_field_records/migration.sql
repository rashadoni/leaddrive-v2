-- A tenant with «Marşrut & Sahə» can be deleted for good.
--
-- Prod, 2026-12-13, owner's screenshot of «Delete Permanently»: «Workforce
-- employee team membership history is immutable». hardDeleteTenant removes the
-- organizations row and leaves the rest to cascading keys, and two things in
-- the field module stood in the way of that cascade. A run over a copy of the
-- production schema showed the second hiding behind the first.
--
--   1. Every employee has team-membership rows, written by a trigger. Since
--      20261006120000 such a row may go when its employee is already gone. But
--      it also has its own key to organizations, and that cascade reaches it
--      BEFORE the employees: nobody was gone yet, so it was refused. Any tenant
--      that had ever had one employee was undeletable.
--   2. Deleting an open task, visit, route or workday writes a tombstone for the
--      phones that hold it. In a whole-tenant cascade the tombstone is addressed
--      to an organization that no longer exists, and its foreign key refused.
--
-- What does not change: a membership of a living organization's employee is
-- immutable exactly as before, every ordinary delete still leaves its
-- tombstone, and the tables of worked time keep refusing — whether a tenant has
-- such history is asked before the delete (assertTenantWorkforceRetentionClear).
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION workforce_reject_employee_team_membership_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- pg_trigger_depth() > 1: this DELETE was issued from inside another
  -- trigger — a foreign-key cascade — not by a statement of its own. And what
  -- the row belongs to is already gone: its employee, or the whole tenant.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 AND (
    NOT EXISTS (
      SELECT 1 FROM "mtm_agents" AS employee
      WHERE employee."organizationId" = OLD."organizationId" AND employee."id" = OLD."agentId"
    )
    OR NOT EXISTS (
      SELECT 1 FROM "organizations" AS tenant WHERE tenant."id" = OLD."organizationId"
    )
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Workforce employee team membership history is immutable' USING ERRCODE = '55000';
END;
$$;

-- Both writers of the phone journal, unchanged but for the first statement: a
-- tenant that no longer exists has no phones to tell. Only its own cascade can
-- get here with such an id — every caller's row has a key to organizations.
CREATE OR REPLACE FUNCTION mtm_mobile_sync_append_change(
  p_organization_id TEXT,
  p_stream TEXT,
  p_change_type TEXT,
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_audience_agent_id TEXT,
  p_tombstone_reason TEXT DEFAULT NULL
) RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  v_revision BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = p_organization_id) THEN
    RETURN 0;
  END IF;

  INSERT INTO "mtm_mobile_sync_streams" (
    "organizationId", "stream", "revision", "retentionFloorRevision", "createdAt", "updatedAt"
  ) VALUES (
    p_organization_id, p_stream, 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  )
  ON CONFLICT ("organizationId", "stream") DO UPDATE
  SET
    "revision" = "mtm_mobile_sync_streams"."revision" + 1,
    "updatedAt" = CURRENT_TIMESTAMP
  RETURNING "revision" INTO v_revision;

  INSERT INTO "mtm_mobile_sync_changes" (
    "id", "organizationId", "stream", "revision", "changeType", "entityType", "entityId",
    "audienceAgentId", "tombstoneReason", "createdAt", "expiresAt"
  ) VALUES (
    gen_random_uuid()::text, p_organization_id, p_stream, v_revision, p_change_type, p_entity_type, p_entity_id,
    p_audience_agent_id, p_tombstone_reason, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '14 days'
  );
  RETURN v_revision;
END;
$$;

CREATE OR REPLACE FUNCTION mtm_mobile_sync_bump_agent_scope(
  p_organization_id TEXT,
  p_stream TEXT,
  p_agent_id TEXT
) RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  v_scope_revision BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = p_organization_id) THEN
    RETURN 0;
  END IF;

  INSERT INTO "mtm_mobile_sync_agent_scopes" (
    "organizationId", "stream", "agentId", "scopeRevision", "createdAt", "updatedAt"
  ) VALUES (
    p_organization_id, p_stream, p_agent_id, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  )
  ON CONFLICT ("organizationId", "stream", "agentId") DO UPDATE
  SET
    "scopeRevision" = "mtm_mobile_sync_agent_scopes"."scopeRevision" + 1,
    "updatedAt" = CURRENT_TIMESTAMP
  RETURNING "scopeRevision" INTO v_scope_revision;
  RETURN v_scope_revision;
END;
$$;
