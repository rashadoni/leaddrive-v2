-- Takes out what avromed-demo-from-zeytun.sql put in: every row it wrote has an
-- id starting with `avd`, and nothing else in the product mints such ids.
-- Rows a person made afterwards on top of the demo (a visit to a demo clinic, a
-- comment on a demo task) go with their parent, as they would in the app.
-- Modules switched on for the tenant stay on: switch them off in the tenant
-- editor if that is wanted.
--
--   psql -X -v ON_ERROR_STOP=1 -v apply=0 -v dst_slug=biznesdoktor -f scripts/seeds/avromed-demo-rollback.sql

\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply 0
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT set_config('app.rls_bypass', 'on', true);

CREATE TEMP TABLE cfg ON COMMIT DROP AS SELECT (SELECT id FROM organizations WHERE slug = :'dst_slug') AS dst;
DO $$ BEGIN IF (SELECT dst FROM cfg) IS NULL THEN RAISE EXCEPTION 'organization not found'; END IF; END $$;

-- children before parents where the database does not cascade
DELETE FROM mtm_route_assignments x USING cfg WHERE x."organizationId" = cfg.dst AND (x.id LIKE 'avd%' OR x."routeId" LIKE 'avd%');
DELETE FROM mtm_visit_requirements x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_visit_requirement_snapshots x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_visits x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_route_points x USING cfg WHERE x."organizationId" = cfg.dst AND (x.id LIKE 'avd%' OR x."routeId" LIKE 'avd%');
DELETE FROM mtm_routes x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_contact_agent_assignments x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_customer_agent_assignments x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_contact_workplaces x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_contacts x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_customers x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_agents x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%' AND x."managerId" IS NOT NULL;
DELETE FROM mtm_agents x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_settings x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_visit_policy_actions x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_visit_policies x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_map_zones x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_teams x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM mtm_departments x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM message_snippets x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
-- a task takes its checklists, comments, followers, plans, time and history with it
DELETE FROM tasks x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
-- a board takes its columns and access rows with it; boards before their folders
DELETE FROM divisions x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%' AND x."parentDivisionId" IS NOT NULL;
DELETE FROM divisions x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM board_teams x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM task_types x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM custom_fields x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';
DELETE FROM users x USING cfg WHERE x."organizationId" = cfg.dst AND x.id LIKE 'avd%';

\if :apply
COMMIT;
\echo REMOVED
\else
ROLLBACK;
\echo DRY RUN: rolled back, nothing removed. Pass -v apply=1 to remove.
\endif
