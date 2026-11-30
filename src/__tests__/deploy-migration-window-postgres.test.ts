/**
 * The migration quiet window, asked of a real PostgreSQL.
 *
 * The deploy refuses to run a migration while anything is live. Until
 * 2026-11-02 it counted a job lease as live whenever its expiry was still in
 * the future — and every deploy stops the scheduler process without releasing
 * what it held, so a job caught mid-run leaves `status='running'` with an
 * expiry up to its whole TTL ahead. Those TTLs are ten and fifteen minutes, so
 * one deploy could block the next deploy's migration for a quarter of an hour.
 * It did: run 41480027867, five minutes of `system=1` with no transaction at
 * all, and the release never landed.
 *
 * A lease is live while it is being RENEWED. withJobLease renews every ttl/3
 * and writes "leaseUntil" and "updatedAt" from one CURRENT_TIMESTAMP, so a
 * lease carries its own TTL and a living one is never older than a third of
 * it. These tests run the deploy's OWN SQL — lifted out of the script, so the
 * two cannot drift — against rows that look exactly like the ones production
 * leaves behind.
 *
 * «Look exactly like» was the gap, found on 2026-11-30 (run 46452276158). The
 * rows above are written by hand, and a hand-written orphan is never touched
 * again. A real one is: the job's next scheduled tick finds the lease taken and
 * records a skip, and that write stamped "updatedAt" — the very column the rule
 * reads as the holder's heartbeat. `inbox-learning` (fifteen minutes, every
 * five) was taken eight seconds before a deploy stopped the jobs process; five
 * minutes later the skip made the dead lease read «renewed 12s ago, ttl 600s,
 * live», and the deploy behind it waited out its whole window. So the second
 * half of this file writes its rows with the real store (withJobLease and
 * prismaJobLeaseStore) and only moves their clock.
 *
 * Set DEPLOY_MIGRATION_WINDOW_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55501:5432 postgres:16
 *   DEPLOY_MIGRATION_WINDOW_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55501/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and again in
 * the deploy («Migration quiet window database gate»), where
 * `DEPLOY_MIGRATION_WINDOW_DB_GATE=required` turns a missing URL into a
 * failure so the gate cannot go quietly green.
 */
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DEPLOY_MIGRATION_WINDOW_TEST_DATABASE_URL
if (!adminUrl && process.env.DEPLOY_MIGRATION_WINDOW_DB_GATE === "required") {
  throw new Error("DEPLOY_MIGRATION_WINDOW_TEST_DATABASE_URL is required by the migration quiet window database gate")
}

const deployScript = readFileSync(join(process.cwd(), "scripts/server-deploy.sh"), "utf8")

/**
 * The SQL as the deploy will send it. Taken from the script by its first line
 * so a rewritten query is tested, never a copy of it that has stopped matching.
 */
function sqlFromDeploy(firstLine: string): string {
  const at = deployScript.indexOf(firstLine)
  expect(at, `deploy script no longer contains: ${firstLine}`).toBeGreaterThan(-1)
  const end = deployScript.indexOf('" 2>/dev/null', at)
  expect(end, `cannot find the end of: ${firstLine}`).toBeGreaterThan(at)
  return deployScript.slice(at, end).replace(/\\"/g, '"')
}

const LIVE_SQL = sqlFromDeploy("SELECT count(*) FROM system_job_leases\n         WHERE status = 'running' AND \\\"leaseUntil\\\" > now()\n           AND \\\"updatedAt\\\" > now()")
const STALE_SQL = sqlFromDeploy("SELECT count(*) FROM system_job_leases\n         WHERE status = 'running' AND \\\"leaseUntil\\\" > now()\n           AND \\\"updatedAt\\\" <= now()")
const DETAIL_SQL = sqlFromDeploy("SELECT coalesce(string_agg(")

const database = `deploy_migration_window_${process.pid}`
const scratchUrl = (() => {
  if (!adminUrl) return null
  const url = new URL(adminUrl)
  url.pathname = `/${database}`
  return url.toString()
})()

/** How long the deploy waits for the window, read from the script it runs. */
const WINDOW_WAIT_SECONDS = (() => {
  const attempts = deployScript.match(/attempts=\$\{MIGRATION_WINDOW_ATTEMPTS:-(\d+)\}/)
  if (!attempts) throw new Error("deploy script no longer states MIGRATION_WINDOW_ATTEMPTS")
  return Number(attempts[1]) * 5
})()

function psql(url: string, sql: string): string {
  const result = spawnSync("psql", [url, "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], {
    encoding: "utf8",
    timeout: 30_000,
  })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr || result.stdout}`)
  return result.stdout.trim()
}

/** The table exactly as the migration creates it — TIMESTAMP(3), not timestamptz. */
function createLeaseTable(url: string) {
  const migration = readFileSync(
    join(process.cwd(), "prisma/migrations/20260711222000_system_job_leases/migration.sql"),
    "utf8",
  )
  const start = migration.indexOf('CREATE TABLE "system_job_leases"')
  const end = migration.indexOf(");", start)
  expect(start, "the system_job_leases migration no longer creates the table").toBeGreaterThan(-1)
  psql(url, migration.slice(start, end + 2))
}

/**
 * A lease as production leaves it: `renewedSecondsAgo` is how long since the
 * last heartbeat, `ttlSeconds` the TTL that heartbeat wrote.
 */
function lease(name: string, renewedSecondsAgo: number, ttlSeconds: number, status = "running") {
  return `INSERT INTO system_job_leases ("name", "ownerToken", "leaseUntil", "status", "updatedAt")
    VALUES ('${name}', 'owner-${name}',
      CURRENT_TIMESTAMP - interval '${renewedSecondsAgo} seconds' + interval '${ttlSeconds} seconds',
      '${status}', CURRENT_TIMESTAMP - interval '${renewedSecondsAgo} seconds')`
}

const run = adminUrl ? describe : describe.skip

run("migration quiet window on a real PostgreSQL", () => {
  // The real lease store, for the second half of the file. It talks through
  // the application's Prisma client, which takes DATABASE_URL when it is first
  // imported — so it is imported here, after the scratch database exists.
  let leases: typeof import("@/lib/cron/job-lease")
  let rls: typeof import("@/lib/rls-context")
  let disconnect: () => Promise<void> = async () => {}

  beforeAll(async () => {
    psql(adminUrl!, `DROP DATABASE IF EXISTS ${database}`)
    psql(adminUrl!, `CREATE DATABASE ${database}`)
    createLeaseTable(scratchUrl!)
    process.env.DATABASE_URL = scratchUrl!
    const { prisma } = await import("@/lib/prisma")
    disconnect = () => prisma.$disconnect()
    leases = await import("@/lib/cron/job-lease")
    rls = await import("@/lib/rls-context")
  })

  afterAll(async () => {
    if (!adminUrl) return
    await disconnect()
    psql(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
  })

  function seed(rows: string[]) {
    psql(scratchUrl!, "TRUNCATE system_job_leases")
    for (const row of rows) psql(scratchUrl!, row)
  }

  it("counts a lease that is being renewed, however long its TTL", () => {
    // Renewal is every ttl/3: a minute into a fifteen-minute lease is normal.
    seed([lease("social-poll-all", 60, 900), lease("commitment-escalation", 40, 180)])
    expect(psql(scratchUrl!, LIVE_SQL)).toBe("2")
    expect(psql(scratchUrl!, STALE_SQL)).toBe("0")
  })

  it("does not count the lease a killed scheduler left behind", () => {
    // This is the deploy that failed: the previous deploy stopped the jobs
    // process eight minutes into a fifteen-minute lease. Nothing holds it, and
    // its expiry is still seven minutes away.
    seed([lease("finance-deadlines", 8 * 60, 900), lease("mtm-auto-checkout", 6 * 60, 600)])
    expect(psql(scratchUrl!, LIVE_SQL)).toBe("0")
    expect(psql(scratchUrl!, STALE_SQL)).toBe("2")
  })

  it("holds the window for the live one while disregarding the orphan", () => {
    seed([lease("social-poll-all", 60, 900), lease("finance-deadlines", 8 * 60, 900)])
    expect(psql(scratchUrl!, LIVE_SQL)).toBe("1")
    expect(psql(scratchUrl!, STALE_SQL)).toBe("1")
  })

  it("gives a missed heartbeat room before calling a lease abandoned", () => {
    // Renewal every ttl/3, so ttl/3 + a little is a late heartbeat, not death;
    // the line is half the TTL. A deploy must not migrate under a job whose
    // event loop merely stalled.
    seed([lease("social-poll-all", 310, 900)])
    expect(psql(scratchUrl!, LIVE_SQL), "a single late heartbeat must still count as live").toBe("1")
    seed([lease("social-poll-all", 460, 900)])
    expect(psql(scratchUrl!, LIVE_SQL), "two missed heartbeats is an orphan").toBe("0")
  })

  it("ignores leases that are expired, completed or never started", () => {
    seed([
      lease("expired", 16 * 60, 900),
      lease("completed", 10, 900, "completed"),
      `INSERT INTO system_job_leases ("name", "status", "updatedAt") VALUES ('never-ran', 'idle', CURRENT_TIMESTAMP)`,
    ])
    expect(psql(scratchUrl!, LIVE_SQL)).toBe("0")
    expect(psql(scratchUrl!, STALE_SQL)).toBe("0")
  })

  it("names every running lease and says which is which", () => {
    // The hour this cost on 2026-11-02 was spent finding out WHICH lease was in
    // the way; the counts alone could not say.
    seed([lease("social-poll-all", 60, 900), lease("finance-deadlines", 8 * 60, 900)])
    const detail = psql(scratchUrl!, DETAIL_SQL)
    expect(detail).toMatch(/finance-deadlines \(renewed 48\ds ago, ttl 900s, abandoned\)/)
    expect(detail).toMatch(/social-poll-all \(renewed 6\ds ago, ttl 900s, live\)/)
    seed([])
    expect(psql(scratchUrl!, DETAIL_SQL), "nothing running must read as empty, not as NULL").toBe("")
  })

  describe("rows written by the real lease store", () => {
    const FIFTEEN_MINUTES = 15 * 60_000

    /**
     * Time passes: every timestamp of the row moves back together, which is
     * what the row looks like `seconds` later to a query that asks now().
     */
    function later(name: string, seconds: number) {
      psql(
        scratchUrl!,
        `UPDATE system_job_leases
            SET "leaseUntil" = "leaseUntil" - interval '${seconds} seconds',
                "updatedAt" = "updatedAt" - interval '${seconds} seconds',
                "lastStartedAt" = "lastStartedAt" - interval '${seconds} seconds',
                "lastSkippedAt" = "lastSkippedAt" - interval '${seconds} seconds'
          WHERE "name" = '${name}'`,
      )
    }

    // The store's own statements, under the bypass scope the cron routes use.
    const take = (name: string, owner: string, ttlMs = FIFTEEN_MINUTES) =>
      rls.runWithRlsBypass(() => leases.prismaJobLeaseStore.acquire(name, owner, ttlMs))
    const heartbeat = (name: string, owner: string) =>
      rls.runWithRlsBypass(() => leases.prismaJobLeaseStore.renew(name, owner, FIFTEEN_MINUTES))
    const finish = (name: string, owner: string) =>
      rls.runWithRlsBypass(() => leases.prismaJobLeaseStore.complete(name, owner, 1))

    /** The job's next scheduled tick, exactly as its cron route runs it. */
    const tick = (name: string, job: () => Promise<unknown> = async () => "ran") =>
      rls.runWithRlsBypass(() => leases.withJobLease({ name, ttlMs: FIFTEEN_MINUTES, heartbeatMs: 0 }, job))

    it("is not brought back to life by the tick that finds it taken", async () => {
      // 2026-11-30, minute by minute. 17:09:36 — the jobs process takes
      // `inbox-learning`; 17:09:44 — the deploy stops that process and nothing
      // releases the lease.
      seed([])
      expect(await take("inbox-learning", "the-jobs-process-the-deploy-stopped")).toBe(true)

      // 17:14:37 — the next five-minute tick, in the NEW jobs process.
      later("inbox-learning", 301)
      const job = vi.fn(async () => "ran")
      await expect(tick("inbox-learning", job)).resolves.toEqual({ status: "skipped", reason: "already_running" })
      expect(job, "a taken lease must still keep the second run out").not.toHaveBeenCalled()

      // The skip is recorded, and the lease reads as what it is: last renewed
      // five minutes ago, fifteen-minute TTL. Before the fix this line read
      // «renewed 0s ago, ttl 599s».
      expect(psql(scratchUrl!, `SELECT "skippedCount", "lastSkippedAt" IS NOT NULL FROM system_job_leases`)).toBe("1|t")
      expect(psql(scratchUrl!, DETAIL_SQL)).toMatch(/^inbox-learning \(renewed 3[01]\ds ago, ttl 900s, live\)$/)

      // 17:17:17 — seven minutes forty after the last heartbeat, past half of
      // fifteen. The deploy that had been waiting since 17:12:59 goes through.
      later("inbox-learning", 160)
      expect(psql(scratchUrl!, DETAIL_SQL)).toMatch(/^inbox-learning \(renewed 4[67]\ds ago, ttl 900s, abandoned\)$/)
      expect(psql(scratchUrl!, LIVE_SQL), "a skipped tick must not keep a dead lease alive").toBe("0")
      expect(psql(scratchUrl!, STALE_SQL)).toBe("1")
    })

    it("stays abandoned however many ticks skip over it", async () => {
      // Every skip used to reset the clock again, so a five-minute schedule
      // held a fifteen-minute orphan for twelve and a half minutes of fifteen.
      seed([])
      await take("inbox-learning", "dead-owner")
      for (const minutes of [5, 10]) {
        later("inbox-learning", 300)
        await tick("inbox-learning")
        expect(
          psql(scratchUrl!, LIVE_SQL),
          `${minutes} minutes after the last heartbeat, right after a skipped tick`,
        ).toBe(minutes * 60 < 450 ? "1" : "0")
      }
      expect(psql(scratchUrl!, `SELECT "skippedCount" FROM system_job_leases`)).toBe("2")
      expect(psql(scratchUrl!, STALE_SQL)).toBe("1")
    })

    it("still holds the window for a job whose holder is renewing it", async () => {
      // The other direction: a long job that IS running must keep the window
      // shut through the same skipped ticks. The refusal is the gate.
      seed([])
      await take("social-poll-all", "living-owner")
      for (let round = 0; round < 3; round += 1) {
        later("social-poll-all", 300)
        expect(await heartbeat("social-poll-all", "living-owner")).toBe(true)
        later("social-poll-all", 290)
        await tick("social-poll-all")
        expect(psql(scratchUrl!, LIVE_SQL)).toBe("1")
        expect(psql(scratchUrl!, DETAIL_SQL)).toMatch(/^social-poll-all \(renewed (29|30)\ds ago, ttl 900s, live\)$/)
      }
      // And the moment its holder finishes, the window opens.
      expect(await finish("social-poll-all", "living-owner")).toBe(true)
      expect(psql(scratchUrl!, LIVE_SQL)).toBe("0")
      expect(psql(scratchUrl!, STALE_SQL)).toBe("0")
    })

    it("is disregarded before the deploy stops waiting, at the longest TTL a job may ask for", async () => {
      // Two deploys in a row: the first stops the jobs process the instant a
      // job took the longest lease there is, the second starts waiting at that
      // same instant. By the time it would give up, the orphan must be an
      // orphan — otherwise the queue loses a release to a worker that is gone.
      const longest = leases.MAX_JOB_LEASE_TTL_MS
      seed([])
      await take("finance-deadlines", "dead-owner", longest)
      expect(psql(scratchUrl!, LIVE_SQL)).toBe("1")
      later("finance-deadlines", WINDOW_WAIT_SECONDS)
      expect(
        psql(scratchUrl!, LIVE_SQL),
        `after the ${WINDOW_WAIT_SECONDS}s the deploy waits, a ${longest / 1000}s lease nobody renews`,
      ).toBe("0")
      expect(psql(scratchUrl!, STALE_SQL)).toBe("1")
    })

    it("refuses a lease longer than the deploy can outwait", async () => {
      seed([])
      const tooLong = { name: "too-long", ttlMs: leases.MAX_JOB_LEASE_TTL_MS + 1, heartbeatMs: 0 }
      await expect(rls.runWithRlsBypass(() => leases.withJobLease(tooLong, async () => "ran"))).rejects.toThrow(
        /MAX_JOB_LEASE_TTL_MS/,
      )
      expect(psql(scratchUrl!, "SELECT count(*) FROM system_job_leases"), "nothing may be taken").toBe("0")
    })
  })
})
