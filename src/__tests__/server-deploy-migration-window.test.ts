/**
 * The migration quiet window has to outwait ordinary traffic, not fail on it.
 *
 * Sixty seconds was not enough, and the script already knew: the no-migration
 * path skips the window entirely with a comment saying a collector lease
 * "simply never drops to 0 within 60s". The migration path had no such escape
 * and failed the whole deploy instead.
 *
 * Observed on 2026-08-25: three consecutive production deploys died here, every
 * attempt reporting `tx=1 system=1..2` — and a check moments later found no
 * non-idle session and no running lease at all. Nothing was stuck. Ordinary
 * periodic jobs are simply never all absent during one particular minute.
 *
 * What must NOT change is the meaning of the gate: it waits for quiet, it never
 * forces it. A genuinely stuck lease still has to fail the deploy rather than
 * let a migration run underneath live work.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { MAX_JOB_LEASE_TTL_MS } from "@/lib/cron/job-lease"

const deployScript = readFileSync(join(process.cwd(), "scripts/server-deploy.sh"), "utf8")

const windowFn = deployScript.slice(
  deployScript.indexOf("wait_for_migration_window() {"),
  deployScript.indexOf("new_build_has_pending_migrations()"),
)

describe("migration quiet window", () => {
  it("waits minutes rather than one minute", () => {
    expect(windowFn).toBeTruthy()
    const attempts = windowFn.match(/attempts=\$\{MIGRATION_WINDOW_ATTEMPTS:-(\d+)\}/)
    expect(attempts).toBeTruthy()
    // Five-second polls, so this is the wait in seconds divided by five. Sixty
    // attempts is five minutes; the old twelve was the minute that kept losing.
    expect(Number(attempts![1])).toBeGreaterThanOrEqual(36)
  })

  it("still refuses to migrate while anything is live", () => {
    // The whole value of this gate is the refusal. Waiting longer must not
    // become waiting less carefully.
    expect(windowFn).toContain('[ "$active_transactions" = "0" ]')
    expect(windowFn).toContain('[ "$live_system_jobs" = "0" ]')
    expect(windowFn).toContain('[ "$live_collector_jobs" = "0" ]')
    expect(windowFn).toContain('[ "$live_outbound_jobs" = "0" ]')
    expect(windowFn).toMatch(/fatal "migration quiet window unavailable/)
  })

  it("counts a lease as live only while something renews it", () => {
    // The orphan every deploy makes: it stops the scheduler without releasing
    // what it held, so a job caught mid-run leaves status='running' with an
    // expiry up to its whole TTL ahead — ten or fifteen minutes for the jobs
    // that have one. Waiting for that is waiting for a worker that no longer
    // exists (run 41480027867, five minutes of system=1 with tx=0).
    // The script escapes its quotes for the shell; compare the SQL itself.
    const windowSql = windowFn.replace(/\\"/g, '"')
    expect(windowSql).toContain('"updatedAt" > now() - (("leaseUntil" - "updatedAt") * 0.5)')
    // And the refusal still stands on the ones that ARE alive.
    expect(windowFn).toContain('[ "$live_system_jobs" = "0" ]')
    // Behaviour is proved on a real PostgreSQL, not by this string:
    // src/__tests__/deploy-migration-window-postgres.test.ts.
  })

  it("names the lease that is holding the window", () => {
    // Counts alone cost an hour on 2026-11-02: `system=1` says nothing about
    // which job, or whether anybody still holds it.
    expect(windowFn).toMatch(/job leases: \$system_job_detail/)
    expect(windowFn).toMatch(/'live' ELSE 'abandoned'/)
    expect(windowFn).toMatch(/stale_system=\$stale_system_jobs/)
  })

  it("disregards an orphan out loud, never silently", () => {
    // A gate that quietly stops checking something is the shape of every
    // green-on-its-own-failure story in this repo.
    expect(windowFn).toMatch(/abandoned job lease\(s\) disregarded/)
  })

  it("does not print a line every five seconds", () => {
    // Five seconds apart reads as a hang and buries the line that matters.
    expect(windowFn).toMatch(/attempt % 6/)
  })

  it("waits longer than the previous deploy's orphan can pass for live work", () => {
    // Two deploys in a row (2026-11-30, run 46452276158). The first stops the
    // jobs process without releasing what it held; the second disregards such
    // a lease only once its last heartbeat is older than half its TTL. If the
    // wait is shorter than that half, whether the second deploy lands depends
    // on how long the first took to finish — a queue that loses releases by
    // timing. So the wait must outlast half of the longest lease there is,
    // whenever the process died. Five-second polls: attempts * 5 seconds of
    // sleep, and the queries in between only add to it.
    const attempts = windowFn.match(/attempts=\$\{MIGRATION_WINDOW_ATTEMPTS:-(\d+)\}/)
    expect(attempts).toBeTruthy()
    const waitMs = Number(attempts![1]) * 5_000
    expect(waitMs).toBeGreaterThan(MAX_JOB_LEASE_TTL_MS / 2)
    // The line the deploy prints when it gives up states the same number.
    expect(windowFn).toContain("unavailable after $((attempts * 5)) seconds")
  })

  it("has no job asking for a lease the wait cannot outlast", () => {
    // withJobLease refuses a longer TTL at run time, but a cron job's first run
    // is in production. Read every call instead: a new job with a half-hour
    // lease is stopped here, and so is a call this reader cannot follow.
    const source = join(process.cwd(), "src")
    const files = (readdirSync(source, { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
      .map((file) => join(source, file))

    const constants = new Map<string, string>()
    const calls: Array<{ file: string; ttl: string }> = []
    let callSites = 0
    for (const file of files) {
      const text = readFileSync(file, "utf8")
      if (!text.includes("_MS") && !text.includes("withJobLease")) continue
      for (const constant of text.matchAll(/^(?:export )?const ([A-Z][A-Z0-9_]*_MS)\s*=\s*([^\n;]+)/gm)) {
        constants.set(constant[1], constant[2].trim())
      }
      if (file.endsWith("src/lib/cron/job-lease.ts")) continue
      callSites += [...text.matchAll(/\bwithJobLease\s*\(/g)].length
      for (const call of text.matchAll(/\bwithJobLease\s*\(\s*\{[^{}]*?\bttlMs:\s*([^,}\n]+)/g)) {
        calls.push({ file: file.slice(source.length + 1), ttl: call[1].trim() })
      }
    }

    /** `15 * 60_000`, `120_000`, or a *_MS constant that is one of those. */
    function milliseconds(expression: string, depth = 0): number | null {
      if (/^[\d_]+(\s*\*\s*[\d_]+)*$/.test(expression)) {
        return expression.split("*").reduce((product, factor) => product * Number(factor.replace(/_/g, "").trim()), 1)
      }
      const constant = constants.get(expression)
      return constant && depth < 3 ? milliseconds(constant, depth + 1) : null
    }

    expect(callSites, "the reader found no withJobLease calls at all").toBeGreaterThan(15)
    expect(calls.length, "a withJobLease call does not state ttlMs in its own options object").toBe(callSites)
    for (const call of calls) {
      const ttl = milliseconds(call.ttl)
      expect(ttl, `${call.file}: cannot read ttlMs «${call.ttl}» — state it as a number or a *_MS constant`).not.toBeNull()
      expect(ttl!, `${call.file}: ttlMs ${call.ttl} is longer than MAX_JOB_LEASE_TTL_MS`).toBeLessThanOrEqual(
        MAX_JOB_LEASE_TTL_MS,
      )
    }
  })
})
