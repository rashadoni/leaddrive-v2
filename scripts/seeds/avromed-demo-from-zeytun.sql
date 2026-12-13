-- Demo tenant filled from a real one, with the client taken out of it.
--
-- Owner, 2026-12-13: «всё что есть в zeytun тенантке перекинуть [в biznes
-- doktoru]… досок последние 30 тасков… измени всё что связано с zeytun на
-- avromed… маршруты — 10% клиник которые находятся в баку и врачей которые там
-- находятся, но измени ихние имена и телефонные номера… из агентов добавь
-- только меня». The purpose is a tenant partners can show to prospects without
-- opening a real client's CRM.
--
-- What it copies (source rows are only read):
--   * boards: folders, boards, columns, teams, task types, access rows, and the
--     30 most recently created tasks of every board with their checklists,
--     comments, followers, plans, time entries and history;
--     the customers' requests of the support boards keep their shape only —
--     every word of them is invented here (section ">>> customer requests");
--   * the people those rows name — as scenery, not accounts: inactive users on
--     the reserved `.invalid` domain with a password nobody has seen
--     (scripts/demo-teammates.mjs says why), under invented names;
--   * quick replies of the inbox;
--   * Route & Field: map zones, departments, teams, the visit policy, a tenth
--     of the Baku clinics with every doctor working there (invented names and
--     numbers), the visits made to those clinics, and two cards for the owner —
--     a manager and an agent — with the clinics and doctors assigned and a
--     published route for each of the next five working days.
--
-- What it deliberately leaves behind: files (task attachments, presentations,
-- visit photos are sealed with the source organization's key and are the
-- client's documents), inbox conversations and channels (real customers, and a
-- channel answers for one organization), phone orders and call recordings,
-- attendance, device tokens, locations.
--
-- Every row it writes has an id starting with `avd`, so the rollback next to
-- this file removes exactly what this put in. Running it twice adds nothing.
--
-- Run (psql, a role that bypasses RLS). Nothing is kept unless apply=1:
--   psql -X -v ON_ERROR_STOP=1 -v apply=0 \
--     -v src_slug=zeytun -v dst_slug=biznesdoktor \
--     -v owner_name='…' -v manager_phone='+994…' -v agent_phone='+994…' \
--     -f scripts/seeds/avromed-demo-from-zeytun.sql
-- The phones are arguments on purpose: this repository is public.

\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply 0
\endif
\if :{?tasks_per_board}
\else
\set tasks_per_board 30
\endif
\if :{?clinic_share}
\else
\set clinic_share 0.10
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
-- One statement that runs longer than this is a mistake in this file, not a big tenant.
SET LOCAL statement_timeout = '120s';
SELECT set_config('app.rls_bypass', 'on', true);

CREATE TEMP TABLE cfg ON COMMIT DROP AS
SELECT
  (SELECT id FROM organizations WHERE slug = :'src_slug') AS src,
  (SELECT id FROM organizations WHERE slug = :'dst_slug') AS dst,
  :'dst_slug'::text AS dst_slug,
  :'owner_name'::text AS owner_name,
  :'manager_phone'::text AS manager_phone,
  :'agent_phone'::text AS agent_phone,
  :tasks_per_board::int AS tasks_per_board,
  :clinic_share::numeric AS clinic_share,
  (now() AT TIME ZONE 'utc')::timestamp(3) AS utcnow,
  (now() AT TIME ZONE 'Asia/Baku')::date AS today;

DO $$
DECLARE c record;
BEGIN
  SELECT * INTO c FROM cfg;
  IF c.src IS NULL OR c.dst IS NULL OR c.src = c.dst THEN
    RAISE EXCEPTION 'source or destination organization not found';
  END IF;
  IF c.manager_phone !~ '^\+[1-9][0-9]{6,14}$' OR c.agent_phone !~ '^\+[1-9][0-9]{6,14}$' OR c.manager_phone = c.agent_phone THEN
    RAISE EXCEPTION 'manager_phone and agent_phone must be two different numbers in +994… form';
  END IF;
  IF length(trim(c.owner_name)) < 3 THEN RAISE EXCEPTION 'owner_name is required'; END IF;
END $$;

-- ───────────────────────────── helpers ─────────────────────────────

-- The copy of a source id. Deterministic, so a second run meets its own rows.
CREATE FUNCTION pg_temp.nid(src text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN src IS NULL THEN NULL ELSE 'avd' || substr(md5('avromed-demo:' || src), 1, 22) END $$;

CREATE FUNCTION pg_temp.re_quote(s text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT regexp_replace(s, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') $$;

CREATE FUNCTION pg_temp.is_female(full_name text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(full_name, '') ~* '(ova|eva|qızı)(\s|$)' $$;

-- The n-th invented person. Pairs repeat only after 40 × 40.
CREATE FUNCTION pg_temp.fake_first(n int, female boolean) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN female THEN (ARRAY[
    'Aygün','Leyla','Nərmin','Günel','Səbinə','Aysel','Nigar','Könül','Lalə','Sevinc',
    'Türkan','Ülviyyə','Fidan','Gülnar','Xədicə','Jalə','Mədinə','Nuranə','Pərvanə','Rəna',
    'Samirə','Təranə','Vüsalə','Zəhra','Arzu','Bahar','Ceyran','Dilarə','Elnarə','Fatimə',
    'Günay','Həcər','İradə','Kəmalə','Lamiyə','Nailə','Pakizə','Ruhiyyə','Şəbnəm','Yeganə'])[1 + (n % 40)]
  ELSE (ARRAY[
    'Elvin','Rauf','Tural','Orxan','Kamran','Vüsal','Emin','Fuad','Samir','Ruslan',
    'Anar','Elçin','Namiq','Səbuhi','İlqar','Zaur','Nicat','Murad','Cavid','Ayxan',
    'Fərid','Kənan','Mahir','Natiq','Pərviz','Ramil','Seymur','Taleh','Ülvi','Vaqif',
    'Yusif','Azər','Bəhruz','Elnur','Fikrət','Hikmət','İsmayıl','Rövşən','Şahin','Toğrul'])[1 + (n % 40)]
  END $$;

CREATE FUNCTION pg_temp.fake_last(n int, female boolean) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT (ARRAY[
    'Məmmədov','Əliyev','Hüseynov','Həsənov','Quliyev','İsmayılov','Abbasov','Cəfərov','Kərimov','Mustafayev',
    'Nəsirov','Orucov','Babayev','Vəliyev','Sadıqov','Rzayev','Bağırov','Əhmədov','Süleymanov','Mahmudov',
    'Nəbiyev','Qasımov','Salmanov','Tağıyev','Yusifov','Zeynalov','Bayramov','Cabbarov','Eyvazov','Fərzəliyev',
    'Hacıyev','İbrahimov','Kazımov','Lətifov','Mirzəyev','Novruzov','Paşayev','Rüstəmov','Səfərov','Şükürov'
  ])[1 + ((n / 40 + n) % 40)] || CASE WHEN female THEN 'a' ELSE '' END $$;

-- ───────────────────────── who becomes whom ─────────────────────────

CREATE TEMP TABLE people ON COMMIT DROP AS
SELECT u.id AS src_id, pg_temp.nid(u.id) AS new_id, u.name AS src_name, u.role, u.department, u."createdAt",
       pg_temp.is_female(u.name) AS female,
       (row_number() OVER (PARTITION BY pg_temp.is_female(u.name) ORDER BY u.id))::int - 1 AS n,
       (row_number() OVER (ORDER BY u.id))::int AS seq
  FROM users u, cfg WHERE u."organizationId" = cfg.src;
ALTER TABLE people ADD COLUMN first_name text, ADD COLUMN last_name text;

-- An invented name must not be somebody's real one: «Leyla» written over one
-- colleague and «Leyla» belonging to another would put a real person back into
-- the text. So the names the source's people carry are taken out of the pool.
CREATE TEMP TABLE real_tokens ON COMMIT DROP AS
SELECT DISTINCT lower(tok) AS tok
  FROM (SELECT unnest(regexp_split_to_array(trim(u.name), '\s+')) AS tok FROM users u, cfg WHERE u."organizationId" = cfg.src) t
 WHERE tok <> '';

CREATE TEMP TABLE first_pool ON COMMIT DROP AS
SELECT g.female, pg_temp.fake_first(i, g.female) AS name,
       (row_number() OVER (PARTITION BY g.female ORDER BY i))::int - 1 AS idx,
       (count(*) OVER (PARTITION BY g.female))::int AS cnt
  FROM (VALUES (true), (false)) g(female), generate_series(0, 39) i
 WHERE lower(pg_temp.fake_first(i, g.female)) NOT IN (SELECT tok FROM real_tokens);

CREATE TEMP TABLE last_pool ON COMMIT DROP AS
SELECT pg_temp.fake_last(i * 40, false) AS name, (row_number() OVER (ORDER BY i))::int - 1 AS idx, (count(*) OVER ())::int AS cnt
  FROM generate_series(0, 39) i
 WHERE lower(pg_temp.fake_last(i * 40, false)) NOT IN (SELECT tok FROM real_tokens)
   AND lower(pg_temp.fake_last(i * 40, true)) NOT IN (SELECT tok FROM real_tokens);

UPDATE people p SET
  first_name = (SELECT f.name FROM first_pool f WHERE f.female = p.female AND f.idx = (p.n + 7) % f.cnt),
  last_name = (SELECT l.name || CASE WHEN p.female THEN 'a' ELSE '' END FROM last_pool l
                WHERE l.idx = (p.n * 3 + CASE WHEN p.female THEN 11 ELSE 23 END) % l.cnt);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM people WHERE first_name IS NULL OR last_name IS NULL) THEN
    RAISE EXCEPTION 'no invented name left for a colleague: the pools are exhausted';
  END IF;
END $$;

-- ───────────────────────── text without the client ─────────────────────────

CREATE TEMP TABLE repl (ord serial, kind text, pat text, rep text, flags text) ON COMMIT DROP;
-- ids first: a mention carries the id, not the name
INSERT INTO repl (kind, pat, rep) SELECT 'lit', src_id, new_id FROM people ORDER BY src_id;
INSERT INTO repl (kind, pat, rep, flags) VALUES
  -- A link leads to the client's drive, posts or site: none of them come along.
  ('re', 'https?://[^\s"''<>)\]]+', 'https://example.com/demo', 'gi'),
  ('re', '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+', 'demo@example.com', 'g'),
  ('re', '(\+|00)?994[\s().-]*[1-9][0-9][\s().-]*[0-9]{3}[\s.-]*[0-9]{2}[\s.-]*[0-9]{2}', '+994 90 000 00 00', 'g'),
  ('re', '\m0(10|12|50|51|55|60|70|77|99)[\s().-]*[0-9]{3}[\s.-]*[0-9]{2}[\s.-]*[0-9]{2}\M', '+994 90 000 00 00', 'g'),
  -- The list of files an import left in a description names files that did not come along.
  ('re', '(^|\n)[^\n]*bordio fayllar[^\n]*', '', 'gi'),
  ('re', 'bordio', 'əvvəlki sistem', 'gi'),
  -- «zeytun yağı» is olive oil, not the client.
  ('re', 'ZEYTUN(?!\s+YA[ĞG])([\s-]*(PHARMACEUTICALS?|PHARMA?|FARMA?)\M)?', 'AVROMED', 'g'),
  ('re', 'zeytun(?!\s+ya[ğg])([\s-]*(pharmaceuticals?|pharma?|farma?)\M)?', 'Avromed', 'gi'),
  ('re', 'зейтун[[:alpha:]]*', 'Авромед', 'gi'),
  ('re', '(pharma[\s-]*store|farma[\s-]*stor)[[:alpha:]]*', 'Aptek şəbəkəsi', 'gi'),
  ('re', 'фарма[\s-]*стор[[:alpha:]]*', 'Аптечная сеть', 'gi');
-- colleagues by full name, then by the surname and the first name alone
INSERT INTO repl (kind, pat, rep, flags)
SELECT 're', '\m' || pg_temp.re_quote(trim(src_name)), first_name || ' ' || last_name, 'gi' -- no end boundary: «…ovaya», «…ovdan»
  FROM people WHERE length(trim(src_name)) >= 5 ORDER BY length(src_name) DESC, src_id;
-- field staff, who appear in visit notes: one rule for all of them
INSERT INTO repl (kind, pat, rep, flags)
SELECT 're', '\m(' || string_agg(pg_temp.re_quote(a.name), '|' ORDER BY length(a.name) DESC, a.name) || ')\M', 'Avromed əməkdaşı', 'gi'
  FROM (SELECT DISTINCT trim(name) AS name FROM mtm_agents, cfg WHERE "organizationId" = cfg.src AND length(trim(name)) >= 8) a
 WHERE NOT EXISTS (SELECT 1 FROM people p WHERE lower(trim(p.src_name)) = lower(a.name))
HAVING count(*) > 0;
INSERT INTO repl (kind, pat, rep, flags)
SELECT DISTINCT ON (tok) 're', '\m' || pg_temp.re_quote(tok) || '\M', rep, 'gi' FROM (
  SELECT (regexp_split_to_array(trim(src_name), '\s+'))[2] AS tok, last_name AS rep, 1 AS pri, src_id FROM people
  UNION ALL
  SELECT (regexp_split_to_array(trim(src_name), '\s+'))[1], first_name, 2, src_id FROM people
) t WHERE tok IS NOT NULL AND length(tok) >= 5 ORDER BY tok, pri, src_id;

CREATE FUNCTION pg_temp.fx(t text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; o text := t;
BEGIN
  IF o IS NULL OR o = '' THEN RETURN o; END IF;
  FOR r IN SELECT kind, pat, rep, flags FROM repl ORDER BY ord LOOP
    IF r.kind = 'lit' THEN
      IF position(r.pat IN o) > 0 THEN o := replace(o, r.pat, r.rep); END IF;
    ELSE
      o := regexp_replace(o, r.pat, r.rep, r.flags);
    END IF;
  END LOOP;
  RETURN o;
END $$;

-- JSON through the same filter; a value the filter would break stays empty.
CREATE FUNCTION pg_temp.fxj(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF j IS NULL THEN RETURN NULL; END IF;
  RETURN pg_temp.fx(j::text)::jsonb;
EXCEPTION WHEN others THEN RETURN '{}'::jsonb;
END $$;

CREATE FUNCTION pg_temp.fxa(a text[]) RETURNS text[] LANGUAGE sql AS
$$ SELECT CASE WHEN a IS NULL THEN NULL ELSE coalesce((SELECT array_agg(pg_temp.fx(x) ORDER BY i) FROM unnest(a) WITH ORDINALITY u(x, i)), '{}') END $$;

CREATE FUNCTION pg_temp.ids(a text[]) RETURNS jsonb LANGUAGE sql AS
$$ SELECT coalesce((SELECT jsonb_agg(p.new_id ORDER BY i) FROM unnest(a) WITH ORDINALITY u(x, i) JOIN people p ON p.src_id = u.x), '[]'::jsonb) $$;

-- A person of the source by id → the scenery user, or nobody.
CREATE FUNCTION pg_temp.who(src_user text) RETURNS text LANGUAGE sql AS
$$ SELECT (SELECT new_id FROM people WHERE src_id = src_user) $$;

-- ───────────────────────── modules ─────────────────────────

UPDATE organizations o SET
  modules = coalesce(o.modules::jsonb, '{}'::jsonb) || '{"boards": true, "mtm": true, "route-field": true}'::jsonb,
  features = (SELECT jsonb_agg(x ORDER BY x) FROM (
      SELECT DISTINCT x FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(o.features::jsonb) = 'array' THEN o.features::jsonb ELSE '[]'::jsonb END
        || '["boards", "mtm", "route-field"]'::jsonb) x) s)
  FROM cfg WHERE o.id = cfg.dst;

-- ───────────────────────── people as scenery ─────────────────────────

INSERT INTO users (id, "organizationId", email, name, "passwordHash", role, "isActive", department, "createdAt", "updatedAt")
SELECT p.new_id, cfg.dst,
       'demo' || lpad(p.seq::text, 2, '0') || '@' || regexp_replace(lower(cfg.dst_slug), '[^a-z0-9]+', '-', 'g') || '.demo.invalid',
       p.first_name || ' ' || p.last_name,
       crypt(encode(gen_random_bytes(32), 'hex'), gen_salt('bf', 10)),
       CASE WHEN p.role IN ('manager', 'sales', 'support', 'viewer') THEN p.role WHEN p.role = 'admin' THEN 'manager' ELSE 'viewer' END,
       false, pg_temp.fx(p.department), p."createdAt", cfg.utcnow
  FROM people p, cfg
ON CONFLICT DO NOTHING;

-- ───────────────────────── boards ─────────────────────────

INSERT INTO task_types
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_types, to_jsonb(t) || jsonb_build_object(
         'id', pg_temp.nid(t.id), 'organizationId', cfg.dst, 'displayName', pg_temp.fx(t."displayName"))) AS r
  FROM task_types t, cfg WHERE t."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO board_teams
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::board_teams, to_jsonb(t) || jsonb_build_object(
         'id', pg_temp.nid(t.id), 'organizationId', cfg.dst, 'name', pg_temp.fx(t.name))) AS r
  FROM board_teams t, cfg WHERE t."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO board_team_members
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::board_team_members, to_jsonb(m) || jsonb_build_object(
         'id', pg_temp.nid(m.id), 'organizationId', cfg.dst, 'teamId', pg_temp.nid(m."teamId"), 'userId', pg_temp.who(m."userId"))) AS r
  FROM board_team_members m, cfg
 WHERE m."organizationId" = cfg.src AND pg_temp.who(m."userId") IS NOT NULL
   AND EXISTS (SELECT 1 FROM board_teams t WHERE t.id = pg_temp.nid(m."teamId"))
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- Folders first: a board may only hang under a folder that exists.
CREATE TEMP TABLE src_divisions ON COMMIT DROP AS
SELECT d.* FROM divisions d, cfg WHERE d."organizationId" = cfg.src AND d."isActive";

INSERT INTO divisions
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::divisions, to_jsonb(d) || jsonb_build_object(
         'id', pg_temp.nid(d.id), 'organizationId', cfg.dst,
         'key', left(replace(d.key, 'ZEYTUN', 'AVROMED'), 16),
         'name', pg_temp.fx(d.name), 'description', pg_temp.fx(d.description),
         'headUserId', pg_temp.who(d."headUserId"), 'archivedById', NULL,
         'parentDivisionId', NULL,
         'boardTeamId', (SELECT id FROM board_teams t WHERE t.id = pg_temp.nid(d."boardTeamId")))) AS r
  FROM src_divisions d, cfg WHERE d."parentDivisionId" IS NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO divisions
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::divisions, to_jsonb(d) || jsonb_build_object(
         'id', pg_temp.nid(d.id), 'organizationId', cfg.dst,
         'key', left(replace(d.key, 'ZEYTUN', 'AVROMED'), 16),
         'name', pg_temp.fx(d.name), 'description', pg_temp.fx(d.description),
         'headUserId', pg_temp.who(d."headUserId"), 'archivedById', NULL,
         'parentDivisionId', pg_temp.nid(d."parentDivisionId"),
         'boardTeamId', (SELECT id FROM board_teams t WHERE t.id = pg_temp.nid(d."boardTeamId")))) AS r
  FROM src_divisions d, cfg
 WHERE d."parentDivisionId" IS NOT NULL
   AND EXISTS (SELECT 1 FROM divisions p WHERE p.id = pg_temp.nid(d."parentDivisionId"))
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- Only what actually arrived gets children.
CREATE TEMP TABLE board_map ON COMMIT DROP AS
SELECT d.id AS src_id, pg_temp.nid(d.id) AS new_id, d."isDepartment"
  FROM src_divisions d WHERE EXISTS (SELECT 1 FROM divisions n WHERE n.id = pg_temp.nid(d.id));

INSERT INTO board_columns
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::board_columns, to_jsonb(c) || jsonb_build_object(
         'id', pg_temp.nid(c.id), 'organizationId', cfg.dst, 'divisionId', b.new_id)) AS r
  FROM board_columns c JOIN board_map b ON b.src_id = c."divisionId", cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO board_permissions
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::board_permissions, to_jsonb(p) || jsonb_build_object(
         'id', pg_temp.nid(p.id), 'organizationId', cfg.dst, 'divisionId', b.new_id, 'userId', pg_temp.who(p."userId"))) AS r
  FROM board_permissions p JOIN board_map b ON b.src_id = p."divisionId", cfg
 WHERE pg_temp.who(p."userId") IS NOT NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- The task fields the source added for itself («Brend»), so the copied values have a field to show in.
INSERT INTO custom_fields
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::custom_fields, to_jsonb(f) || jsonb_build_object(
         'id', pg_temp.nid(f.id), 'organizationId', cfg.dst,
         'fieldLabel', pg_temp.fx(f."fieldLabel"), 'options', to_jsonb(pg_temp.fxa(f.options)),
         'defaultValue', pg_temp.fx(f."defaultValue"), 'description', pg_temp.fx(f.description))) AS r
  FROM custom_fields f, cfg WHERE f."organizationId" = cfg.src AND f."entityType" = 'task'
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- The newest tasks of every board.
CREATE TEMP TABLE task_map ON COMMIT DROP AS
SELECT t.id AS src_id, pg_temp.nid(t.id) AS new_id, b.new_id AS division_id
  FROM (SELECT t.*, row_number() OVER (PARTITION BY t."divisionId" ORDER BY t."createdAt" DESC, t.id) AS rn
          FROM tasks t, cfg WHERE t."organizationId" = cfg.src AND t."deletedAt" IS NULL) t
  JOIN board_map b ON b.src_id = t."divisionId" AND NOT b."isDepartment", cfg
 WHERE t.rn <= cfg.tasks_per_board;

INSERT INTO tasks
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::tasks, to_jsonb(t) || jsonb_build_object(
         'id', m.new_id, 'organizationId', cfg.dst, 'divisionId', m.division_id,
         'title', pg_temp.fx(t.title), 'description', pg_temp.fx(t.description), 'descriptionHtml', pg_temp.fx(t."descriptionHtml"),
         'assignedTo', pg_temp.who(t."assignedTo"), 'createdBy', pg_temp.who(t."createdBy"), 'reporterId', pg_temp.who(t."reporterId"),
         'relatedType', NULL, 'relatedId', NULL, 'projectId', NULL,
         -- A copied series would keep spawning tasks and reminding nobody.
         'recurrenceRule', NULL, 'recurrenceEndAt', NULL, 'recurrenceCount', NULL, 'recurrenceParentId', NULL,
         'remindAt', NULL, 'remindedAt', NULL,
         'externalSource', NULL, 'externalId', NULL,
         'taskKey', replace(t."taskKey", 'ZEYTUN', 'AVROMED'),
         'customFields', pg_temp.fxj(t."customFields"::jsonb),
         'tags', to_jsonb(pg_temp.fxa(t.tags)))) AS r
  FROM tasks t JOIN task_map m ON m.src_id = t.id, cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

DELETE FROM task_map m WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = m.new_id);

INSERT INTO task_checklists
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_checklists, to_jsonb(c) || jsonb_build_object(
         'id', pg_temp.nid(c.id), 'organizationId', cfg.dst, 'taskId', m.new_id,
         'title', pg_temp.fx(c.title), 'assignedTo', pg_temp.who(c."assignedTo"))) AS r
  FROM task_checklists c JOIN task_map m ON m.src_id = c."taskId", cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO task_comments
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_comments, to_jsonb(c) || jsonb_build_object(
         'id', pg_temp.nid(c.id), 'organizationId', cfg.dst, 'taskId', m.new_id,
         'userId', pg_temp.who(c."userId"), 'content', pg_temp.fx(c.content), 'mentions', pg_temp.ids(c.mentions))) AS r
  FROM task_comments c JOIN task_map m ON m.src_id = c."taskId", cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO task_followers
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_followers, to_jsonb(f) || jsonb_build_object(
         'id', pg_temp.nid(f.id), 'organizationId', cfg.dst, 'taskId', m.new_id, 'userId', pg_temp.who(f."userId"))) AS r
  FROM task_followers f JOIN task_map m ON m.src_id = f."taskId", cfg
 WHERE pg_temp.who(f."userId") IS NOT NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO task_collaborators
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_collaborators, to_jsonb(f) || jsonb_build_object(
         'id', pg_temp.nid(f.id), 'organizationId', cfg.dst, 'taskId', m.new_id, 'userId', pg_temp.who(f."userId"))) AS r
  FROM task_collaborators f JOIN task_map m ON m.src_id = f."taskId", cfg
 WHERE pg_temp.who(f."userId") IS NOT NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO task_plans
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_plans, to_jsonb(f) || jsonb_build_object(
         'id', pg_temp.nid(f.id), 'organizationId', cfg.dst, 'taskId', m.new_id, 'userId', pg_temp.who(f."userId"))) AS r
  FROM task_plans f JOIN task_map m ON m.src_id = f."taskId", cfg
 WHERE pg_temp.who(f."userId") IS NOT NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO task_time_entries
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_time_entries, to_jsonb(f) || jsonb_build_object(
         'id', pg_temp.nid(f.id), 'organizationId', cfg.dst, 'taskId', m.new_id,
         'userId', pg_temp.who(f."userId"), 'note', pg_temp.fx(f.note))) AS r
  FROM task_time_entries f JOIN task_map m ON m.src_id = f."taskId", cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- History as people made it. What an import wrote about itself, and what
-- happened to files that did not come along, stays behind.
INSERT INTO task_activities
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::task_activities, to_jsonb(a) || jsonb_build_object(
         'id', pg_temp.nid(a.id), 'organizationId', cfg.dst, 'taskId', m.new_id, 'userId', pg_temp.who(a."userId"),
         'oldValue', pg_temp.fx(a."oldValue"), 'newValue', pg_temp.fx(a."newValue"), -- where a row was imported from is the client's history, not the demo's
         'metadata', pg_temp.fxj(a.metadata::jsonb - 'importedFrom' - 'externalId' - 'externalKey'))) AS r
  FROM task_activities a JOIN task_map m ON m.src_id = a."taskId", cfg
 WHERE a.action NOT IN ('external_event', 'file_added', 'file_removed', 'file_uploaded', 'attachment_added', 'attachment_removed')
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- ───────────────────────── quick replies ─────────────────────────

INSERT INTO message_snippets
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::message_snippets, to_jsonb(s) || jsonb_build_object(
         'id', pg_temp.nid(s.id), 'organizationId', cfg.dst,
         'title', pg_temp.fx(s.title), 'body', pg_temp.fx(s.body),
         'usageCount', 0, 'createdBy', pg_temp.who(s."createdBy"))) AS r
  FROM message_snippets s, cfg WHERE s."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- ───────────────────────── Route & Field: the frame ─────────────────────────

INSERT INTO mtm_departments
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_departments, to_jsonb(d) || jsonb_build_object(
         'id', pg_temp.nid(d.id), 'organizationId', cfg.dst, 'name', pg_temp.fx(d.name))) AS r
  FROM mtm_departments d, cfg WHERE d."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO mtm_teams
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_teams, to_jsonb(t) || jsonb_build_object(
         'id', pg_temp.nid(t.id), 'organizationId', cfg.dst, 'name', pg_temp.fx(t.name),
         'regionId', NULL, 'departmentId', pg_temp.nid(t."departmentId"))) AS r
  FROM mtm_teams t, cfg WHERE t."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO mtm_map_zones
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_map_zones, to_jsonb(z) || jsonb_build_object(
         'id', pg_temp.nid(z.id), 'organizationId', cfg.dst, 'name', pg_temp.fx(z.name), 'createdBy', NULL)) AS r
  FROM mtm_map_zones z, cfg WHERE z."organizationId" = cfg.src AND z."deletedAt" IS NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO mtm_visit_policies
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_visit_policies, to_jsonb(p) || jsonb_build_object(
         'id', pg_temp.nid(p.id), 'organizationId', cfg.dst, 'name', pg_temp.fx(p.name),
         'teamId', (SELECT id FROM mtm_teams t WHERE t.id = pg_temp.nid(p."teamId")), 'createdBy', NULL)) AS r
  FROM mtm_visit_policies p, cfg WHERE p."organizationId" = cfg.src
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO mtm_visit_policy_actions
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_visit_policy_actions, to_jsonb(a) || jsonb_build_object(
         'id', pg_temp.nid(a.id), 'organizationId', cfg.dst, 'policyId', pg_temp.nid(a."policyId"))) AS r
  FROM mtm_visit_policy_actions a, cfg
 WHERE a."organizationId" = cfg.src AND EXISTS (SELECT 1 FROM mtm_visit_policies p WHERE p.id = pg_temp.nid(a."policyId"))
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- Settings a demo needs to behave like the source. Attendance, sign-in and
-- the «agent is on the way» message to a clinic are not among them: the last
-- one writes to a real person's WhatsApp.
INSERT INTO mtm_settings
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_settings, to_jsonb(s) || jsonb_build_object(
         'id', pg_temp.nid(s.id), 'organizationId', cfg.dst)) AS r
  FROM mtm_settings s, cfg
 WHERE s."organizationId" = cfg.src
   AND s.key IN ('contactClasses', 'contactSpecialties', 'geofenceRadius', 'locationShareLinksEnabled',
                 'teamScheduleVisibilityEnabled', 'visitEvaluationQuestions')
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- A demo is rarely given at the clinic's door.
INSERT INTO mtm_settings (id, "organizationId", key, value, "createdAt", "updatedAt")
SELECT pg_temp.nid('setting:' || k), cfg.dst, k, v, cfg.utcnow, cfg.utcnow
  FROM cfg, (VALUES ('agentCheckInOutsideZone', 'true'::jsonb), ('customerEtaLinksEnabled', 'false'::jsonb)) s(k, v)
ON CONFLICT DO NOTHING;

-- ───────────────────────── the owner's two cards ─────────────────────────

INSERT INTO mtm_agents (id, "organizationId", name, position, phone, role, status, "canPlanOwnRoutes", "canSelfPublishRoutes",
                        "teamId", "managerId", "appLanguage", "createdAt", "updatedAt")
SELECT pg_temp.nid('agent:manager'), cfg.dst, cfg.owner_name, 'Menecer', cfg.manager_phone, 'MANAGER', 'ACTIVE', true, true,
       (SELECT id FROM mtm_teams t WHERE t."organizationId" = cfg.dst AND t.id LIKE 'avd%' ORDER BY t.id LIMIT 1),
       NULL, 'az', cfg.utcnow, cfg.utcnow
  FROM cfg
ON CONFLICT DO NOTHING;

INSERT INTO mtm_agents (id, "organizationId", name, position, phone, role, status, "canPlanOwnRoutes", "canSelfPublishRoutes",
                        "teamId", "managerId", "appLanguage", "createdAt", "updatedAt")
SELECT pg_temp.nid('agent:field'), cfg.dst, cfg.owner_name, 'Tibbi nümayəndə', cfg.agent_phone, 'AGENT', 'ACTIVE', true, true,
       (SELECT id FROM mtm_teams t WHERE t."organizationId" = cfg.dst AND t.id LIKE 'avd%' ORDER BY t.id LIMIT 1),
       pg_temp.nid('agent:manager'), 'az', cfg.utcnow, cfg.utcnow
  FROM cfg
ON CONFLICT DO NOTHING;

-- ───────────────────────── clinics and their doctors ─────────────────────────

-- A tenth of the Baku clinics that can be routed to (a point on the map, a
-- doctor inside). Those that were visited come first: a demo wants history.
CREATE TEMP TABLE clinic_map ON COMMIT DROP AS
WITH eligible AS (
  SELECT c.id,
         (SELECT count(*) FROM mtm_visits v WHERE v."customerId" = c.id AND v."deletedAt" IS NULL) AS visits
    FROM mtm_customers c, cfg
   WHERE c."organizationId" = cfg.src AND c."deletedAt" IS NULL AND c.status = 'ACTIVE'
     AND c."objectType" = 'CLINIC' AND c.city = 'Bakı'
), chosen AS (
  SELECT e.id
    FROM eligible e JOIN mtm_customers c ON c.id = e.id
   WHERE c.latitude IS NOT NULL AND c.longitude IS NOT NULL
     AND EXISTS (SELECT 1 FROM mtm_contact_workplaces w JOIN mtm_contacts d ON d.id = w."contactId"
                  WHERE w."customerId" = e.id AND w."deletedAt" IS NULL AND w."endedOn" IS NULL
                    AND d."deletedAt" IS NULL AND d.status = 'ACTIVE')
   ORDER BY (e.visits > 0) DESC, md5(e.id)
   LIMIT ceil((SELECT count(*) FROM eligible) * (SELECT clinic_share FROM cfg))::int
)
-- numbered district by district, south to north: neighbours share a route day
SELECT c.id AS src_id, pg_temp.nid(c.id) AS new_id,
       (row_number() OVER (ORDER BY c."cityDistrict" NULLS LAST, c.district NULLS LAST, c.latitude, c.id))::int - 1 AS n
  FROM chosen ch JOIN mtm_customers c ON c.id = ch.id;

INSERT INTO mtm_customers
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_customers, to_jsonb(c) || jsonb_build_object(
         'id', m.new_id, 'organizationId', cfg.dst,
         'code', CASE WHEN c.code IS NULL THEN NULL ELSE 'AV-' || c.code END,
         'name', pg_temp.fx(c.name), 'notes', pg_temp.fx(c.notes),
         'phone', NULL, 'contactPerson', NULL,
         'managingManagerId', pg_temp.nid('agent:manager'),
         'workingHoursUpdatedBy', NULL, 'updatedAt', cfg.utcnow)) AS r
  FROM mtm_customers c JOIN clinic_map m ON m.src_id = c.id, cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

DELETE FROM clinic_map m WHERE NOT EXISTS (SELECT 1 FROM mtm_customers c WHERE c.id = m.new_id);

CREATE TEMP TABLE doctor_map ON COMMIT DROP AS
SELECT d.id AS src_id, pg_temp.nid(d.id) AS new_id, pg_temp.is_female(d."lastName" || ' ' || d."firstName") AS female,
       (row_number() OVER (PARTITION BY pg_temp.is_female(d."lastName" || ' ' || d."firstName") ORDER BY md5(d.id)))::int - 1 AS n,
       (row_number() OVER (ORDER BY md5(d.id)))::int AS seq
  FROM mtm_contacts d, cfg
 WHERE d."organizationId" = cfg.src AND d."deletedAt" IS NULL AND d.status = 'ACTIVE'
   AND EXISTS (SELECT 1 FROM mtm_contact_workplaces w JOIN clinic_map m ON m.src_id = w."customerId"
                WHERE w."contactId" = d.id AND w."deletedAt" IS NULL AND w."endedOn" IS NULL);

ALTER TABLE doctor_map ADD COLUMN first_name text, ADD COLUMN last_name text;
UPDATE doctor_map SET first_name = pg_temp.fake_first(n, female), last_name = pg_temp.fake_last(n + CASE WHEN female THEN 17 ELSE 0 END, female);

INSERT INTO mtm_contacts
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_contacts, to_jsonb(d) || jsonb_build_object(
         'id', m.new_id, 'organizationId', cfg.dst, 'externalCode', NULL,
         'firstName', m.first_name, 'lastName', m.last_name, 'middleName', NULL,
         'displayName', m.last_name || ' ' || m.first_name,
         'birthDate', NULL, 'gender', NULL, 'email', NULL,
         -- 90 is not a prefix any operator hands out: the number reaches nobody.
         'phone', '+99490' || lpad(m.seq::text, 7, '0'),
         'messengerPhone', NULL, 'workPhone', NULL, 'homePhone', NULL, 'mobilePhone', NULL,
         'viberPhone', NULL, 'whatsappPhone', NULL, 'telegramPhone', NULL,
         'postalCode', NULL, 'addressRegion', NULL, 'addressLocality', NULL, 'addressDistrict', NULL, 'addressStreet', NULL,
         'notes', NULL, 'profile', NULL, 'verifiedBy', NULL, 'duplicateOfContactId', NULL,
         'contactPreference', NULL, 'updatedAt', cfg.utcnow)) AS r
  FROM mtm_contacts d JOIN doctor_map m ON m.src_id = d.id, cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

DELETE FROM doctor_map m WHERE NOT EXISTS (SELECT 1 FROM mtm_contacts c WHERE c.id = m.new_id);

INSERT INTO mtm_contact_workplaces
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_contact_workplaces, to_jsonb(w) || jsonb_build_object(
         'id', pg_temp.nid(w.id), 'organizationId', cfg.dst, 'contactId', d.new_id, 'customerId', c.new_id,
         'phone', NULL, 'createdBy', NULL, 'updatedBy', NULL, 'updatedAt', cfg.utcnow)) AS r
  FROM mtm_contact_workplaces w
  JOIN doctor_map d ON d.src_id = w."contactId"
  JOIN clinic_map c ON c.src_id = w."customerId", cfg
 WHERE w."deletedAt" IS NULL AND w."endedOn" IS NULL
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- Both cards hold every clinic: the agent works them, the manager's phone
-- lists only what is assigned to the manager himself.
INSERT INTO mtm_customer_agent_assignments (id, "organizationId", "customerId", "agentId", role, "effectiveFrom", source, "createdAt", "updatedAt")
SELECT pg_temp.nid('ca:' || a.k || ':' || c.new_id), cfg.dst, c.new_id, pg_temp.nid('agent:' || a.k),
       a.role::"MtmEntityAssignmentRole", cfg.today - 30, 'ADMIN', cfg.utcnow, cfg.utcnow
  FROM clinic_map c, cfg, (VALUES ('field', 'PRIMARY'), ('manager', 'SECONDARY')) a(k, role)
ON CONFLICT DO NOTHING;

INSERT INTO mtm_contact_agent_assignments (id, "organizationId", "contactId", "agentId", role, "effectiveFrom", source, "createdAt", "updatedAt")
SELECT pg_temp.nid('da:field:' || d.new_id), cfg.dst, d.new_id, pg_temp.nid('agent:field'),
       'PRIMARY'::"MtmEntityAssignmentRole", cfg.today - 30, 'ADMIN', cfg.utcnow, cfg.utcnow
  FROM doctor_map d, cfg
ON CONFLICT DO NOTHING;

-- ───────────────────────── visits already made ─────────────────────────

CREATE TEMP TABLE visit_map ON COMMIT DROP AS
SELECT v.id AS src_id, pg_temp.nid(v.id) AS new_id, c.new_id AS customer_id
  FROM mtm_visits v JOIN clinic_map c ON c.src_id = v."customerId", cfg
 WHERE v."organizationId" = cfg.src AND v."deletedAt" IS NULL AND v.status = 'CHECKED_OUT';

INSERT INTO mtm_visits
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_visits, to_jsonb(v) || jsonb_build_object(
         'id', m.new_id, 'organizationId', cfg.dst, 'agentId', pg_temp.nid('agent:field'), 'customerId', m.customer_id,
         'contactId', (SELECT d.new_id FROM doctor_map d WHERE d.src_id = v."contactId"),
         'routeId', NULL, 'routePointId', NULL, 'locationRequestId', NULL,
         'notes', pg_temp.fx(v.notes), 'resultNotes', pg_temp.fx(v."resultNotes"), 'nextActionDueAt', NULL)) AS r
  FROM mtm_visits v JOIN visit_map m ON m.src_id = v.id, cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

DELETE FROM visit_map m WHERE NOT EXISTS (SELECT 1 FROM mtm_visits v WHERE v.id = m.new_id);

INSERT INTO mtm_visit_requirement_snapshots
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_visit_requirement_snapshots, to_jsonb(s) || jsonb_build_object(
         'id', pg_temp.nid(s.id), 'organizationId', cfg.dst, 'visitId', m.new_id,
         'sourcePolicyId', (SELECT id FROM mtm_visit_policies p WHERE p.id = pg_temp.nid(s."sourcePolicyId")))) AS r
  FROM mtm_visit_requirement_snapshots s JOIN visit_map m ON m.src_id = s."visitId", cfg
 OFFSET 0) s
ON CONFLICT DO NOTHING;

INSERT INTO mtm_visit_requirements
SELECT (s.r).* FROM (SELECT jsonb_populate_record(NULL::mtm_visit_requirements, to_jsonb(r) || jsonb_build_object(
         'id', pg_temp.nid(r.id), 'organizationId', cfg.dst, 'snapshotId', pg_temp.nid(r."snapshotId"))) AS r
  FROM mtm_visit_requirements r
  JOIN mtm_visit_requirement_snapshots s ON s.id = r."snapshotId"
  JOIN visit_map m ON m.src_id = s."visitId", cfg
 WHERE EXISTS (SELECT 1 FROM mtm_visit_requirement_snapshots n WHERE n.id = pg_temp.nid(r."snapshotId"))
 OFFSET 0) s
ON CONFLICT DO NOTHING;

-- ───────────────────────── a route for each of the next five working days ─────────────────────────

CREATE TEMP TABLE route_days ON COMMIT DROP AS
SELECT d::date AS day, (row_number() OVER (ORDER BY d))::int - 1 AS n
  FROM cfg, generate_series(cfg.today, cfg.today + 9, interval '1 day') d
 WHERE extract(isodow FROM d) < 6
 ORDER BY d LIMIT 5;

CREATE TEMP TABLE route_stops ON COMMIT DROP AS
SELECT c.new_id AS customer_id, r.day, r.n AS route_n,
       (row_number() OVER (PARTITION BY r.day ORDER BY c.n))::int - 1 AS stop_n
  FROM clinic_map c JOIN route_days r ON r.n = (c.n * (SELECT count(*) FROM route_days) / greatest((SELECT count(*) FROM clinic_map), 1));

INSERT INTO mtm_routes (id, "organizationId", "agentId", date, status, version, "publishedVersion", "publishedAt",
                        "totalPoints", "visitedPoints", "createdAt", "updatedAt")
SELECT pg_temp.nid('route:' || r.day), cfg.dst, pg_temp.nid('agent:field'), r.day, 'PLANNED', 1, 1, cfg.utcnow,
       (SELECT count(*) FROM route_stops s WHERE s.day = r.day), 0, cfg.utcnow, cfg.utcnow
  FROM route_days r, cfg
 WHERE EXISTS (SELECT 1 FROM route_stops s WHERE s.day = r.day)
   AND NOT EXISTS (SELECT 1 FROM mtm_routes x WHERE x."organizationId" = cfg.dst AND x."agentId" = pg_temp.nid('agent:field')
                    AND x.date = r.day AND x."deletedAt" IS NULL)
ON CONFLICT DO NOTHING;

INSERT INTO mtm_route_points (id, "organizationId", "routeId", "customerId", "contactId", "orderIndex", status, version, "plannedTime", "updatedAt")
SELECT pg_temp.nid('point:' || s.day || ':' || s.customer_id), cfg.dst, pg_temp.nid('route:' || s.day), s.customer_id,
       (SELECT w."contactId" FROM mtm_contact_workplaces w WHERE w."customerId" = s.customer_id AND w."deletedAt" IS NULL
         ORDER BY w."isPrimary" DESC, w.id LIMIT 1),
       s.stop_n, 'PENDING', 1,
       -- 10:00 by Baku time and an hour per stop, kept in UTC as the app keeps it
       (s.day::timestamp + interval '6 hours' + s.stop_n * interval '1 hour')::timestamp(3), cfg.utcnow
  FROM route_stops s, cfg
 WHERE EXISTS (SELECT 1 FROM mtm_routes r WHERE r.id = pg_temp.nid('route:' || s.day) AND r."createdAt" = cfg.utcnow)
ON CONFLICT DO NOTHING;

INSERT INTO mtm_route_assignments (id, "organizationId", "routeId", "agentId", role, "assignedAt", "createdAt", "updatedAt")
SELECT pg_temp.nid('ra:' || r.day), cfg.dst, pg_temp.nid('route:' || r.day), pg_temp.nid('agent:field'), 'PRIMARY', cfg.utcnow, cfg.utcnow, cfg.utcnow
  FROM route_days r, cfg
 WHERE EXISTS (SELECT 1 FROM mtm_routes x WHERE x.id = pg_temp.nid('route:' || r.day))
ON CONFLICT DO NOTHING;

-- >>> customer requests are invented
-- The support boards (named "… MX" in the source, Müştəri Xidmətləri) are what
-- real customers wrote and said: names, social handles, pharmacies, medicines
-- they take. No pattern takes a person out of free text reliably — found on
-- 2026-12-13, an hour after the first run, in the handles of the September to
-- December boards. So these tasks keep their shape (status, dates, people,
-- department, history) and lose their words: title, description, comments and
-- renames are written here. On the other boards only handles are replaced.
--
-- Touches demo rows alone (`avd…` of :dst_slug), gives the same words on every
-- run. The section stands by itself, so it can be run over rows already copied:
--   (echo "\\set ON_ERROR_STOP on"; echo "BEGIN;"; echo "\\set dst_slug biznesdoktor";
--    sed -n '/^-- >>> customer/,/^-- <<< customer/p' this-file.sql; echo "ROLLBACK;") | psql …

CREATE TEMP TABLE said_dst ON COMMIT DROP AS SELECT id AS dst FROM organizations WHERE slug = :'dst_slug';

CREATE TEMP TABLE said_request (dept text, n int, title text, body text) ON COMMIT DROP;
INSERT INTO said_request VALUES
  ('apteklerin_idareedilmesi_departamenti', 0, 'Müştəri şikayəti / Xidmət sürəti', 'Müştəri aptekdə növbənin uzun olduğunu və kassada yalnız bir əməkdaşın işlədiyini bildirib. Növbə cədvəlinin yoxlanılmasını xahiş edir.'),
  ('apteklerin_idareedilmesi_departamenti', 1, 'Müştəri şikayəti / Dərman çatışmazlığı', 'Müştəri saytda mövcud göstərilən məhsulu aptekdə tapa bilməyib. Qalığın yoxlanılması və məhsulun olduğu ən yaxın aptekin bildirilməsi lazımdır.'),
  ('apteklerin_idareedilmesi_departamenti', 2, 'Müştəri şikayəti / Qaytarılma', 'Müştəri açılmamış məhsulu qaytarmaq istəyib, aptekdə qaydalar izah edilməyib. Aptek müdirindən izahat alınmalıdır.'),
  ('apteklerin_idareedilmesi_departamenti', 3, 'Müştəri təşəkkürü / Aptek əməkdaşı', 'Müştəri əczaçının diqqətli münasibətinə görə təşəkkür edib və bunun əməkdaşa çatdırılmasını istəyib.'),
  ('apteklerin_idareedilmesi_departamenti', 4, 'Müştəri şikayəti / İş saatı', 'Müştəri elan olunan iş saatında aptekin bağlı olduğunu bildirib. İş qrafiki və xəritədəki məlumat yoxlanılmalıdır.'),
  ('kommersiya_departamenti', 0, 'Müştəri müraciəti / Aksiya şərtləri', 'Müştəri aksiyanın hansı məhsullara aid olduğunu soruşur. Şərtlərin dəqiqləşdirilib cavablandırılması lazımdır.'),
  ('kommersiya_departamenti', 1, 'Müştəri şikayəti / Qiymət fərqi', 'Müştəri rəfdəki qiymətlə kassadakı qiymətin fərqli olduğunu bildirib. Qiymət etiketi yoxlanılmalıdır.'),
  ('kommersiya_departamenti', 2, 'Müştəri müraciəti / Yeni məhsul', 'Müştəri çeşiddə olmayan məhsulun gətirilib-gətirilməyəcəyi ilə maraqlanır. Məhsul meneceri cavab verməlidir.'),
  ('kommersiya_departamenti', 3, 'Müştəri müraciəti / Endirim kartı', 'Müştərinin endirim kartı kassada tanınmayıb. Kartın statusu yoxlanılmalı və müştəriyə məlumat verilməlidir.'),
  ('insan_resurslari_departamenti', 0, 'Müştəri şikayəti / Əməkdaş davranışı', 'Müştəri əməkdaşın suala kobud cavab verdiyini bildirib. Növbədə olan komanda ilə söhbət aparılmalıdır.'),
  ('insan_resurslari_departamenti', 1, 'Vakansiya müraciəti', 'Namizəd əczaçı vakansiyası ilə maraqlanır. CV göndərilməsi üçün ünvan bildirilməlidir.'),
  ('insan_resurslari_departamenti', 2, 'Müştəri şikayəti / Məsləhət verilməməsi', 'Müştəri əczaçının məhsul haqqında məlumat vermədiyini bildirib. Əməkdaş üçün qısa təlim planlaşdırılmalıdır.'),
  ('daxili_aptekler_departamenti', 0, 'Daxili müraciət / Rəf düzülüşü', 'Aptekdən vitrin və rəf düzülüşünün yenilənməsi üçün sorğu daxil olub. Yeni plan göndərilməlidir.'),
  ('daxili_aptekler_departamenti', 1, 'Daxili müraciət / Avadanlıq', 'Aptekdə soyuducunun temperatur göstəricisi yoxlanılmalıdır. Texniki xidmətlə vaxt razılaşdırılsın.'),
  ('daxili_aptekler_departamenti', 2, 'Müştəri müraciəti / Filial ünvanı', 'Müştəri yaxınlıqdakı filialın ünvanını və iş saatını soruşur.'),
  ('techizat_departamenti', 0, 'Müştəri müraciəti / Məhsulun gəlişi', 'Müştəri anbarda bitmiş məhsulun nə vaxt gələcəyini soruşur. Təxmini tarix öyrənilib bildirilməlidir.'),
  ('techizat_departamenti', 1, 'Təchizat sorğusu / Qalığın artırılması', 'Aptek tələbatın artdığını bildirib və həftəlik sifariş miqdarının yenidən hesablanmasını xahiş edir.'),
  ('anbarlarin_idareedilmesi_departamenti', 0, 'Anbar müraciəti / Çatdırılma gecikməsi', 'Aptek sifarişin vaxtında çatdırılmadığını bildirib. Marşrut və yüklənmə vaxtı yoxlanılmalıdır.'),
  ('anbarlarin_idareedilmesi_departamenti', 1, 'Anbar müraciəti / Qablaşdırma', 'Çatdırılan qutulardan birinin qablaşdırması zədələnib. Akt tərtib edilib məhsul dəyişdirilməlidir.'),
  ('maliyye_ve_hesabatliliq_departamenti', 0, 'Müştəri müraciəti / Ödənişin qaytarılması', 'Müştərinin kartından məbləğ iki dəfə tutulub. Əməliyyat yoxlanılmalı və artıq məbləğ qaytarılmalıdır.'),
  ('maliyye_ve_hesabatliliq_departamenti', 1, 'Korporativ müştəri / Üzləşmə aktı', 'Korporativ müştəri ayın sonu üçün üzləşmə aktı istəyir.'),
  ('it_departamenti', 0, 'Texniki müraciət / Mobil tətbiq', 'Müştəri mobil tətbiqdə sifariş səhifəsinin açılmadığını bildirib. Xəta təkrarlanıb yoxlanılmalıdır.'),
  ('', 0, 'Müştəri müraciəti / Ümumi sual', 'Müştəri şirkətin xidmətləri barədə məlumat istəyir. Aidiyyəti şöbə cavab verməlidir.'),
  ('', 1, 'Müştəri müraciəti / Təklif', 'Müştəri xidmətin yaxşılaşdırılması üçün təklif göndərib. Təklif aidiyyəti şöbə ilə müzakirə edilməlidir.');

CREATE TEMP TABLE said_task ON COMMIT DROP AS
SELECT t.id, r.title, r.body
  FROM said_dst o
  JOIN divisions d ON d."organizationId" = o.dst AND d.id LIKE 'avd%' AND d.name ~ '\sMX$'
  JOIN tasks t ON t."divisionId" = d.id AND t."organizationId" = o.dst AND t.id LIKE 'avd%'
 CROSS JOIN LATERAL (SELECT CASE WHEN EXISTS (SELECT 1 FROM said_request q WHERE q.dept = t.type) THEN t.type ELSE '' END AS dept) k
 CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM said_request q WHERE q.dept = k.dept) c
  JOIN said_request r ON r.dept = k.dept AND r.n = (('x' || substr(md5('request:' || t.id), 1, 7))::bit(28)::int % c.n);

UPDATE tasks t SET title = s.title, description = s.body, "descriptionHtml" = NULL FROM said_task s WHERE t.id = s.id;

UPDATE task_checklists c SET title = 'Müraciət üzrə addım' FROM said_task s WHERE c."taskId" = s.id AND c.id LIKE 'avd%';

UPDATE task_activities a SET "oldValue" = 'Müştəri müraciəti', "newValue" = s.title
  FROM said_task s WHERE a."taskId" = s.id AND a.id LIKE 'avd%' AND a.action = 'title_changed';

-- First the request is taken, then somebody works on it, the last word closes it.
WITH talk AS (
  SELECT c.id, row_number() OVER w AS n, count(*) OVER (PARTITION BY c."taskId") AS total,
         ('x' || substr(md5('comment:' || c.id), 1, 7))::bit(28)::int AS seed
    FROM task_comments c JOIN said_task s ON s.id = c."taskId" WHERE c.id LIKE 'avd%'
  WINDOW w AS (PARTITION BY c."taskId" ORDER BY c."createdAt", c.id))
UPDATE task_comments c SET content = CASE
    WHEN t.n = 1 THEN (ARRAY['Müraciət qəbul edildi, aidiyyəti şöbəyə yönləndirildi.', 'Araşdırmaya götürüldü.',
      'Aptek müdiri məlumatlandırıldı, cavab gözlənilir.', 'Müştəriyə müraciətin qeydə alındığı bildirildi.'])[1 + t.seed % 4]
    WHEN t.n = t.total THEN (ARRAY['Müştəri ilə əlaqə saxlanıldı, məsələ həll olundu.', 'Cavab müştəriyə çatdırıldı, müraciət bağlanır.',
      'Müştəri məmnun qaldı, əlavə sual yoxdur.'])[1 + t.seed % 3]
    ELSE (ARRAY['Aptekdən izahat alındı, yoxlanılır.', 'Müştəriyə zəng edildi, cavab vermədi. Sabah yenidən zəng ediləcək.',
      'Aidiyyəti şöbənin rəyi gözlənilir.', 'Məlumat dəqiqləşdirildi, müştəriyə cavab hazırlanır.'])[1 + t.seed % 4] END
  FROM talk t WHERE c.id = t.id;

-- Everywhere else: somebody's handle. A colleague of this demo mentioned by first name stays.
CREATE FUNCTION pg_temp.no_handles(v text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT regexp_replace(v, '(^|[^[:alnum:]._%+@-])@(?!(?:' || (SELECT coalesce(string_agg(DISTINCT split_part(u.name, ' ', 1), '|'), '-')
           FROM users u, said_dst o WHERE u."organizationId" = o.dst) || ')\M(?![._]))[[:alnum:]_.]{3,}', '\1@istifadəçi', 'g')
$f$;
UPDATE tasks t SET title = pg_temp.no_handles(title), description = pg_temp.no_handles(description), "descriptionHtml" = pg_temp.no_handles("descriptionHtml")
  FROM said_dst o WHERE t."organizationId" = o.dst AND t.id LIKE 'avd%' AND concat_ws(' ', title, description, "descriptionHtml") ~ '@[[:alnum:]_.]{3,}';
UPDATE task_comments c SET content = pg_temp.no_handles(content)
  FROM said_dst o WHERE c."organizationId" = o.dst AND c.id LIKE 'avd%' AND content ~ '@[[:alnum:]_.]{3,}';
UPDATE task_activities a SET "oldValue" = pg_temp.no_handles("oldValue"), "newValue" = pg_temp.no_handles("newValue")
  FROM said_dst o WHERE a."organizationId" = o.dst AND a.id LIKE 'avd%' AND concat_ws(' ', "oldValue", "newValue") ~ '@[[:alnum:]_.]{3,}';

SELECT 'customer requests rewritten' AS what, (SELECT count(*) FROM said_task) AS n
UNION ALL SELECT 'leftover: handles', (SELECT count(*) FROM (
    SELECT concat_ws(' ', title, description, "descriptionHtml") AS x FROM tasks t, said_dst o WHERE t."organizationId" = o.dst AND t.id LIKE 'avd%'
    UNION ALL SELECT content FROM task_comments c, said_dst o WHERE c."organizationId" = o.dst AND c.id LIKE 'avd%'
    UNION ALL SELECT concat_ws(' ', "oldValue", "newValue") FROM task_activities a, said_dst o WHERE a."organizationId" = o.dst AND a.id LIKE 'avd%') q
  WHERE pg_temp.no_handles(replace(q.x, '@istifadəçi', '')) IS DISTINCT FROM replace(q.x, '@istifadəçi', ''))
UNION ALL SELECT 'leftover: a support task in its own words', (SELECT count(*) FROM tasks t JOIN said_task s ON s.id = t.id
  WHERE NOT EXISTS (SELECT 1 FROM said_request r WHERE r.title = t.title AND r.body = t.description));
-- <<< customer requests are invented

-- ───────────────────────── what is there now ─────────────────────────

SELECT t AS "table", n AS "demo rows" FROM cfg, LATERAL (VALUES
  ('users',                          (SELECT count(*) FROM users WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('divisions',                      (SELECT count(*) FROM divisions WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('board_columns',                  (SELECT count(*) FROM board_columns WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('board_teams',                    (SELECT count(*) FROM board_teams WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('board_permissions',              (SELECT count(*) FROM board_permissions WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('task_types',                     (SELECT count(*) FROM task_types WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('tasks',                          (SELECT count(*) FROM tasks WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('task_checklists',                (SELECT count(*) FROM task_checklists WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('task_comments',                  (SELECT count(*) FROM task_comments WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('task_followers',                 (SELECT count(*) FROM task_followers WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('task_activities',                (SELECT count(*) FROM task_activities WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('message_snippets',               (SELECT count(*) FROM message_snippets WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_map_zones',                  (SELECT count(*) FROM mtm_map_zones WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_agents',                     (SELECT count(*) FROM mtm_agents WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_customers',                  (SELECT count(*) FROM mtm_customers WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_contacts',                   (SELECT count(*) FROM mtm_contacts WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_contact_workplaces',         (SELECT count(*) FROM mtm_contact_workplaces WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_customer_agent_assignments', (SELECT count(*) FROM mtm_customer_agent_assignments WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_contact_agent_assignments',  (SELECT count(*) FROM mtm_contact_agent_assignments WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_visits',                     (SELECT count(*) FROM mtm_visits WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_routes',                     (SELECT count(*) FROM mtm_routes WHERE "organizationId" = cfg.dst AND id LIKE 'avd%')),
  ('mtm_route_points',               (SELECT count(*) FROM mtm_route_points WHERE "organizationId" = cfg.dst AND id LIKE 'avd%'))
) v(t, n);

-- The client's name must not have come along in anything a person reads.
SELECT 'leftover: ' || what AS check, n FROM cfg, LATERAL (VALUES
  ('tasks',     (SELECT count(*) FROM tasks WHERE "organizationId" = cfg.dst AND id LIKE 'avd%'
                   AND (concat_ws(' ', title, description, "descriptionHtml", "customFields"::text, array_to_string(tags, ' '))
                          ~* 'zeytun(?!\s+ya[ğg])|pharmastore|зейтун|bordio'
                        OR coalesce("taskKey", '') ~* 'zeytun'))),
  ('links out', (SELECT count(*) FROM tasks WHERE "organizationId" = cfg.dst AND id LIKE 'avd%'
                   AND concat_ws(' ', description, "descriptionHtml") ~* 'https?://(?!example\.com)')),
  ('history',   (SELECT count(*) FROM task_activities WHERE "organizationId" = cfg.dst AND id LIKE 'avd%'
                   AND concat_ws(' ', "oldValue", "newValue", metadata::text) ~* 'zeytun(?!\s+ya[ğg])|pharmastore|bordio')),
  ('colleagues by their real name', (SELECT count(*) FROM (
                     SELECT concat_ws(' ', title, description) AS txt FROM tasks WHERE "organizationId" = cfg.dst AND id LIKE 'avd%'
                     UNION ALL SELECT content FROM task_comments WHERE "organizationId" = cfg.dst AND id LIKE 'avd%') x
                   WHERE EXISTS (SELECT 1 FROM people p WHERE length(trim(p.src_name)) >= 6 AND position(lower(trim(p.src_name)) IN lower(x.txt)) > 0))),
  ('comments',  (SELECT count(*) FROM task_comments WHERE "organizationId" = cfg.dst AND id LIKE 'avd%' AND content ~* 'zeytun(?!\s+ya[ğg])|pharmastore')),
  ('boards',    (SELECT count(*) FROM divisions WHERE "organizationId" = cfg.dst AND id LIKE 'avd%' AND (name ~* 'zeytun|pharmastore' OR key ~* 'zeytun'))),
  ('snippets',  (SELECT count(*) FROM message_snippets WHERE "organizationId" = cfg.dst AND id LIKE 'avd%' AND (body ~* 'zeytun(?!\s+ya[ğg])|pharmastore' OR title ~* 'zeytun|pharmastore'))),
  ('doctors named as in the source', (SELECT count(*) FROM mtm_contacts n JOIN doctor_map m ON m.new_id = n.id JOIN mtm_contacts s ON s.id = m.src_id
                   WHERE lower(n."lastName") = lower(s."lastName") AND lower(n."firstName") = lower(s."firstName"))),
  ('people named as in the source',  (SELECT count(*) FROM users n JOIN people p ON p.new_id = n.id WHERE lower(n.name) = lower(p.src_name))),
  ('demo users able to sign in',     (SELECT count(*) FROM users WHERE "organizationId" = cfg.dst AND id LIKE 'avd%' AND "isActive"))
) v(what, n);

\if :apply
COMMIT;
\echo APPLIED
\else
ROLLBACK;
\echo DRY RUN: rolled back, nothing kept. Pass -v apply=1 to keep it.
\endif
