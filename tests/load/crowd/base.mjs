/**
 * The database of the stand as the site has it: the application signs in as a plain role under the tenant policy, and the
 * partial and text indexes that only migrations make are there (`prisma db push` knows neither).
 *
 *   ADMIN_DATABASE_URL=… LOAD_DATABASE_PASSWORD=<hex> node tests/load/crowd/base.mjs <folder with prisma/migrations>
 */
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, existsSync } from "node:fs"
import path from "node:path"

const url = process.env.ADMIN_DATABASE_URL || "", password = process.env.LOAD_DATABASE_PASSWORD || ""
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("ADMIN_DATABASE_URL must be a local database")
if (!/^[a-f0-9]{32,}$/.test(password)) throw new Error("LOAD_DATABASE_PASSWORD: hex")
const psql = (input, strict) => spawnSync("psql", [url, "-X", "-q", ...(strict ? ["-v", "ON_ERROR_STOP=1"] : [])], { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })

const folder = path.join(process.argv[2] || ".", "prisma/migrations")
const indexes = readdirSync(folder).sort().filter((one) => existsSync(path.join(folder, one, "migration.sql"))).flatMap((one) => readFileSync(path.join(folder, one, "migration.sql"), "utf8").replace(/--[^\n]*/g, "").match(/CREATE (?:UNIQUE )?INDEX[^;]*;/g) ?? []).filter((one) => /\bWHERE\b|USING\s+gin/i.test(one)).map((one) => one.replace(/\bCONCURRENTLY\b/, ""))
const made = psql(indexes.join("\n"), false)
console.log(`indexes of the migrations: ${indexes.length}, not taken (already there, or of a table that has changed): ${(made.stderr.match(/^.*ERROR/gm) ?? []).length}`)

const tenant = `("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'')`
const role = psql(`CREATE ROLE load_site LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO load_site;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO load_site;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO load_site;
DO $$ DECLARE t record; BEGIN FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='organizationId' AND NOT a.attisdropped LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.relname); EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t.relname);
  EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING ${tenant} WITH CHECK ${tenant}',t.relname);
END LOOP; END $$;`, true)
if (role.status !== 0) throw new Error(role.stderr.slice(0, 600))
