#!/usr/bin/env node
/**
 * Sends the merges that are waiting to production (owner, 2027-01-01: about ten deploys a day, an urgent one at once).
 * A merge files a «Deploy to Production» run whose jobs are all skipped; this re-runs the newest of them, and with it
 * goes everything merged before. Started by the dev box timer ld-release-train; release-train.yml stands in for a box
 * that is off (--held-hours: only what has waited that long).
 */
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"

const REPO = "rashadoni/leaddrive-v2"

/** `runs`: the deploy's push runs on main, newest first. What to do, in words, and the run to start or null. */
export function nextRelease(runs, { now = Date.now(), heldHours = 0 } = {}) {
  const going = runs.find((run) => run.status !== "completed")
  if (going) return { start: null, why: `a deploy is still going: ${going.id}` }
  const newest = runs[0]
  if (!newest) return { start: null, why: "no deploy runs were found" }
  // Anything else has had its turn: it shipped, or it failed and the next merge will carry it.
  if (newest.conclusion !== "skipped" || newest.run_attempt > 1) return { start: null, why: "nothing is waiting" }
  const waited = (now - Date.parse(newest.created_at)) / 3_600_000
  if (waited < heldHours) return { start: null, why: `the newest merge has waited ${waited.toFixed(1)} h, not ${heldHours}` }
  return { start: newest, why: `the newest merge, ${newest.head_sha.slice(0, 8)}` }
}

const api = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })

function main() {
  const at = process.argv.indexOf("--held-hours")
  const { workflow_runs: runs } = JSON.parse(api(`repos/${REPO}/actions/workflows/deploy.yml/runs?branch=main&event=push&per_page=20`))
  const { start, why } = nextRelease(runs, { heldHours: at === -1 ? 0 : Number(process.argv[at + 1]) })
  console.log(start ? `starting ${start.id}: ${why}` : `not starting: ${why}`)
  if (start && !process.argv.includes("--dry-run")) api("-X", "POST", `repos/${REPO}/actions/runs/${start.id}/rerun`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()
