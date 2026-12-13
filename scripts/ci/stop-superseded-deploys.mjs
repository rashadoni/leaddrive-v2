#!/usr/bin/env node
/** Cancels «Deploy to Production» runs that can no longer ship (.github/workflows/deploy-superseded.yml). */
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"

const BUILD = "Production build & publish artifact"

/** A run is dead when a push started it, it is still going and its own build was cancelled: deploy needs that build. */
export function canNoLongerShip(run, jobs) {
  if (run.event !== "push" || run.status === "completed") return false
  return jobs.some((job) => job.name === BUILD && job.status === "completed" && job.conclusion === "cancelled")
}

function api(path, ...args) {
  return execFileSync("gh", ["api", path, ...args], { encoding: "utf8" })
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY
  const { workflow_runs: runs } = JSON.parse(api(`repos/${repo}/actions/workflows/deploy.yml/runs?branch=main&per_page=40`))
  for (const run of runs.filter((candidate) => candidate.status !== "completed")) {
    const { jobs } = JSON.parse(api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`))
    if (!canNoLongerShip(run, jobs)) {
      console.log(`keep ${run.id} ${run.head_sha.slice(0, 8)}`)
      continue
    }
    try {
      api(`repos/${repo}/actions/runs/${run.id}/cancel`, "--method", "POST")
      console.log(`stopped ${run.id} ${run.head_sha.slice(0, 8)}: its build was replaced by a newer push`)
    } catch (error) {
      // It may have just finished. A run left alone only costs its places, as before.
      console.log(`::warning::could not stop ${run.id}: ${String(error.message).split("\n")[0]}`)
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()
