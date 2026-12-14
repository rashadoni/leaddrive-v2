#!/usr/bin/env node
/** Starts every module check on main, waits for them and fails with the names of the red ones (nightly-module-checks.yml). */
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"

/** Workflow file → inputs it needs when started by hand; `sha` becomes main's commit. */
export const NIGHTLY = {
  "boards-e2e.yml": {},
  "booking-role-sandbox.yml": {},
  "contracts-e2e.yml": {},
  "event-platform-broker.yml": {},
  "event-platform-cdc.yml": {},
  "hrm-tenant-capability-ui.yml": { head_sha: "sha" },
  "identity-crm-auth-e2e.yml": {},
  "identity-snapshot-contract.yml": {},
  "loyalty-e2e.yml": {},
  "mtm-attendance-e2e.yml": { head_sha: "sha" },
  "platform-admin-e2e.yml": {},
  "social-monitoring-queue-e2e.yml": {},
  "workforce-bulk-assignment-evidence.yml": {},
  "workforce-calendar-browser-evidence.yml": {},
  "workforce-correction-uncertain-submit-browser-evidence.yml": { expected_head: "sha" },
  "workforce-exception-report-browser-evidence.yml": {},
  "workforce-manager-today-browser-evidence.yml": {},
  "workforce-policy-employee-impact-evidence.yml": {},
  "workforce-policy-restore-evidence.yml": {},
  "workforce-policy-version-browser-evidence.yml": {},
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Checks running at the same time: the account has 20 places, and a deploy must find some free even when the night runs late. */
export const AT_ONCE = 6

/**
 * Why this run has nothing to do, or null. The dev box starts the night on time (`scheduled`); GitHub's own schedule comes
 * 8–16 hours late (2026-12-14), in the middle of a working day, and only stands in for a night the box missed.
 */
export function nothingToDo({ event, scheduled, now, mainChangedAt, startedByHandAt }) {
  const fromSchedule = event === "schedule"
  if (!fromSchedule && !scheduled) return null
  if (fromSchedule && startedByHandAt && now - startedByHandAt < DAY_MS) return "the night has already run"
  if (now - mainChangedAt > DAY_MS) return "main has not changed since the last night"
  return null
}

/** What the night says: everything green, or which checks are not — a check that never started is not green. */
export function verdict(results) {
  const red = Object.entries(results).filter(([, run]) => run?.conclusion !== "success")
  return { ok: red.length === 0, red: red.map(([file, run]) => ({ file, conclusion: run?.conclusion ?? "never started", url: run?.html_url ?? null })) }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function api(path, ...args) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const text = execFileSync("gh", ["api", path, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      return text.trim() ? JSON.parse(text) : null
    } catch (error) {
      if (attempt === 3) throw error
    }
  }
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY
  const head = api(`repos/${repo}/commits/main`)
  const event = process.env.GITHUB_EVENT_NAME
  const before = event === "schedule" ? api(`repos/${repo}/actions/workflows/nightly-module-checks.yml/runs?event=workflow_dispatch&per_page=1`).workflow_runs[0] : null
  const reason = nothingToDo({
    event,
    scheduled: process.env.NIGHT_SCHEDULED === "true",
    now: Date.now(),
    mainChangedAt: Date.parse(head.commit.committer.date),
    startedByHandAt: before ? Date.parse(before.created_at) : null,
  })
  if (reason) {
    console.log(`${reason}: nothing to check`)
    return
  }
  const results = Object.fromEntries(Object.keys(NIGHTLY).map((file) => [file, null]))
  const queue = Object.keys(NIGHTLY)
  const running = new Map()
  // The job's own limit ends the wait; whatever is unfinished by then is named below.
  const deadline = Date.now() + 225 * 60_000
  while ((queue.length > 0 || running.size > 0) && Date.now() < deadline) {
    while (queue.length > 0 && running.size < AT_ONCE) {
      const file = queue.shift()
      const fields = Object.entries(NIGHTLY[file]).flatMap(([name, value]) => ["-f", `inputs[${name}]=${value === "sha" ? head.sha : value}`])
      try {
        // A minute back: GitHub's clock and the runner's are not the same.
        const since = Date.now() - 60_000
        api(`repos/${repo}/actions/workflows/${file}/dispatches`, "--method", "POST", "-f", "ref=main", ...fields)
        running.set(file, since)
      } catch (error) {
        console.log(`::error::${file} did not start: ${String(error.stderr || error.message).split("\n")[0]}`)
      }
    }
    await sleep(60_000)
    for (const [file, since] of running) {
      const from = new Date(since).toISOString().replace(/\.\d+Z$/, "Z")
      const { workflow_runs: runs } = api(`repos/${repo}/actions/workflows/${file}/runs?event=workflow_dispatch&branch=main&created=>=${from}&per_page=1`)
      if (runs[0]) results[file] = runs[0]
      // Accepted by GitHub and still no run ten minutes later: it will not come.
      if (results[file]?.status === "completed" || (!results[file] && Date.now() - since > 10 * 60_000)) {
        console.log(`${file}: ${results[file]?.conclusion ?? "never started"}`)
        running.delete(file)
      }
    }
    console.log(`running ${running.size}, still to start ${queue.length}`)
  }
  const { ok, red } = verdict(results)
  for (const { file, conclusion, url } of red) console.log(`::error::${file}: ${conclusion} ${url ?? ""}`)
  if (!ok) process.exitCode = 1
  else console.log(`all ${Object.keys(results).length} module checks are green on ${head.sha.slice(0, 8)}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main()
