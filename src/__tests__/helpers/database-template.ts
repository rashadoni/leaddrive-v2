/**
 * A test's database as a copy of a ready one (owner, 2027-01-01).
 *
 * 236 test files build their own database with `prisma db push`: all 897 tables, from nothing, every time. Copying one
 * that is already built gives the same database: 2.5 s against 77 on a Contabo disk, 0.8 against 21 in memory. And every
 * statement they run through `prisma db execute` starts the whole Prisma CLI.
 *
 * Nothing in those files changed. Where TEST_DATABASE_TEMPLATES is set (the database jobs of pr-checks.yml and
 * deploy.yml) setup-env.ts puts `throughTemplates` in front of `spawnSync`: it knows exactly two commands and does
 * them with psql. The first file that needs a schema builds its template with the real `db push`; the others copy it.
 * Whatever it does not recognise, and anything that fails, goes to the real Prisma CLI as before, so an error a
 * test expects is still Prisma's own.
 */
import type { SpawnSyncOptions, SpawnSyncReturns, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

type Spawn = typeof spawnSync
type Result = SpawnSyncReturns<string>

const PRISMA_CLI = /[\\/]?node_modules[\\/]prisma[\\/]build[\\/]index\.js$/
const DONE = { pid: 0, output: [null, "", ""], stdout: "", stderr: "", status: 0, signal: null } as unknown as Result
/** One argument of a command may hold 128 KB on Linux. */
const LONGEST_SCRIPT = 100_000
const BUILD_WAIT_MS = 180_000

/**
 * Empty as CREATE DATABASE left it: nothing in it, and nothing said about it (owner, grants, settings) that a copy
 * made in its place would lose.
 */
const UNTOUCHED = `SELECT
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema')
  AND NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema')
  AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname NOT IN ('information_schema', 'public'))
  AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql')
  AND NOT EXISTS (SELECT 1 FROM pg_default_acl)
  AND NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = current_database())
  AND (SELECT datacl IS NULL AND pg_get_userbyid(datdba) = current_user FROM pg_database WHERE datname = current_database())
  AND (SELECT nspacl::text = '{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner}' FROM pg_namespace WHERE nspname = 'public')`

const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const option = (args: readonly string[], name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

/** The address as psql takes it: Prisma's own parameters are not psql's. Null when it asks for another schema. */
function address(url: string | undefined, database?: string): { url: string; database: string } | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    const schema = parsed.searchParams.get("schema")
    if (schema && schema !== "public") return null
    parsed.search = ""
    const own = decodeURIComponent(parsed.pathname.slice(1))
    if (!own) return null
    if (database) parsed.pathname = `/${database}`
    return { url: parsed.toString(), database: database ?? own }
  } catch {
    return null
  }
}

export function throughTemplates(real: Spawn): Spawn {
  const psql = (url: string, script: string) => {
    const result = real("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", url, "-c", script], { encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024 }) as Result
    return { ok: result.status === 0, out: String(result.stdout ?? "").trim(), error: String(result.stderr ?? "") }
  }

  /** True when the database now is a copy of the template. */
  const copy = (args: readonly string[], options: SpawnSyncOptions): boolean => {
    const env = options.env ?? process.env
    const target = address(env.DATABASE_URL)
    const schema = option(args, "--schema")
    const maintenance = address(env.DATABASE_URL, "postgres")
    if (!target || !schema || !maintenance || /["\\]/.test(target.database)) return false
    if (psql(target.url, UNTOUCHED).out !== "t") return false

    const template = `ld_template_${createHash("sha256").update(readFileSync(schema)).digest("hex").slice(0, 24)}`
    const ready = () => psql(maintenance.url, `SELECT 1 FROM pg_database WHERE datname = '${template}'`).out === "1"
    if (!ready()) {
      // CREATE DATABASE is the lock: one worker builds, the others wait for the name to appear.
      if (psql(maintenance.url, `CREATE DATABASE "${template}_building"`).ok) {
        const at = new URL(env.DATABASE_URL!)
        at.pathname = `/${template}_building`
        const built = real(process.execPath, [...args], { ...options, env: { ...env, DATABASE_URL: at.toString() } }) as Result
        if (built.status !== 0 || !psql(maintenance.url, `ALTER DATABASE "${template}_building" RENAME TO "${template}"`).ok) {
          psql(maintenance.url, `DROP DATABASE IF EXISTS "${template}_building" WITH (FORCE)`)
          return false
        }
      } else {
        const until = Date.now() + BUILD_WAIT_MS
        while (!ready()) {
          if (Date.now() > until) return false
          wait(250)
        }
      }
    }
    if (!psql(maintenance.url, `DROP DATABASE "${target.database}"`).ok) return false
    if (psql(maintenance.url, `CREATE DATABASE "${target.database}" TEMPLATE "${template}"`).ok) return true
    // Put back what was there, and let Prisma build it.
    psql(maintenance.url, `CREATE DATABASE "${target.database}"`)
    return false
  }

  const handled = (command: unknown, args: unknown, options: SpawnSyncOptions = {}): boolean => {
    if (command !== process.execPath || !Array.isArray(args) || !PRISMA_CLI.test(String(args[0])) || args[1] !== "db") return false
    if (args[2] === "push") return !args.includes("--force-reset") && copy(args, options)
    if (args[2] !== "execute" || !args.includes("--stdin") || options.input == null) return false
    const script = String(options.input)
    const target = address(option(args, "--url"))
    // A script with its own transaction could be half done when it fails, and then run again by Prisma.
    if (!target || script.length > LONGEST_SCRIPT || /^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b[^;\n]*;/im.test(script)) return false
    return psql(target.url, script).ok
  }

  return ((command: string, args?: readonly string[], options?: SpawnSyncOptions) => {
    try {
      if (handled(command, args, options)) return DONE
    } catch {
      // The real one answers.
    }
    return real(command, args as string[], options as SpawnSyncOptions)
  }) as Spawn
}
