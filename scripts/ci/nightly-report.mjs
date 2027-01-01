#!/usr/bin/env node
/**
 * Tells the owner's Telegram when the night of module checks was red. Runs on the dev box in the morning
 * (ld-nightly-checks-report.timer, installed by install-nightly-checks-timer.sh). Since 2027-01-01 the browser checks
 * of modules run at night only, so a red night nobody hears about is a check nobody has.
 */
import { execFileSync } from "node:child_process"
import { homedir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const REPO = "rashadoni/leaddrive-v2"

/** The message, or null when there is nothing to say. `run` is the night's run, null when the box started none. */
export function nightMessage({ run, log }) {
  if (!run) return "Ночная проверка CRM не запускалась."
  if (run.status !== "completed") return `Ночная проверка CRM до утра не закончилась: ${run.html_url}`
  if (run.conclusion === "success") return null
  const red = log
    .split("\n")
    .map((line) => /##\[error\]([a-z0-9-]+\.yml: .+)$/.exec(line)?.[1]?.trim())
    .filter(Boolean)
  return ["Ночная проверка CRM красная. Клиентов это само по себе не касается, но на main что-то сломано:", ...(red.length ? red : [run.html_url])].join("\n")
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })

function main() {
  const since = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString().replace(/\.\d+Z$/, "Z")
  const { workflow_runs: runs } = JSON.parse(
    gh("api", `repos/${REPO}/actions/workflows/nightly-module-checks.yml/runs?event=workflow_dispatch&branch=main&created=>=${since}&per_page=1`),
  )
  const run = runs[0] ?? null
  let log = ""
  if (run?.status === "completed" && run.conclusion !== "success") {
    const { jobs } = JSON.parse(gh("api", `repos/${REPO}/actions/runs/${run.id}/jobs`))
    log = jobs[0] ? gh("api", `repos/${REPO}/actions/jobs/${jobs[0].id}/logs`) : ""
  }
  const message = nightMessage({ run, log })
  console.log(message ?? "the night was green")
  if (message && !process.argv.includes("--dry-run")) execFileSync(join(homedir(), "bin/notify-telegram"), ["LeadDrive: ночь", message], { stdio: "inherit" })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()
