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
  if (process.env.GITHUB_EVENT_NAME === "schedule" && Date.now() - Date.parse(head.commit.committer.date) > DAY_MS) {
    console.log("main has not changed since the last night: nothing to check")
    return
  }
  // A minute back: GitHub's clock and the runner's are not the same.
  const since = new Date(Date.now() - 60_000).toISOString().replace(/\.\d+Z$/, "Z")
  const results = Object.fromEntries(Object.keys(NIGHTLY).map((file) => [file, null]))
  for (const [file, inputs] of Object.entries(NIGHTLY)) {
    const fields = Object.entries(inputs).flatMap(([name, value]) => ["-f", `inputs[${name}]=${value === "sha" ? head.sha : value}`])
    try {
      api(`repos/${repo}/actions/workflows/${file}/dispatches`, "--method", "POST", "-f", "ref=main", ...fields)
    } catch (error) {
      console.log(`::error::${file} did not start: ${String(error.stderr || error.message).split("\n")[0]}`)
    }
  }
  // The job's own limit ends the wait; whatever is unfinished by then is named below.
  const deadline = Date.now() + 225 * 60_000
  for (;;) {
    await sleep(60_000)
    for (const file of Object.keys(results)) {
      if (results[file]?.status === "completed") continue
      const { workflow_runs: runs } = api(`repos/${repo}/actions/workflows/${file}/runs?event=workflow_dispatch&branch=main&created=>=${since}&per_page=1`)
      if (runs[0]) results[file] = runs[0]
    }
    const waiting = Object.keys(results).filter((file) => results[file] && results[file].status !== "completed")
    const missing = Object.keys(results).filter((file) => !results[file])
    console.log(`waiting for ${waiting.length}${missing.length ? `, not seen yet: ${missing.join(", ")}` : ""}`)
    if ((waiting.length === 0 && (missing.length === 0 || Date.now() > Date.parse(since) + 10 * 60_000)) || Date.now() > deadline) break
  }
  const { ok, red } = verdict(results)
  for (const { file, conclusion, url } of red) console.log(`::error::${file}: ${conclusion} ${url ?? ""}`)
  if (!ok) process.exitCode = 1
  else console.log(`all ${Object.keys(results).length} module checks are green on ${head.sha.slice(0, 8)}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main()
