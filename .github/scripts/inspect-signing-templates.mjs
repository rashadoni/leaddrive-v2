// What Meta answered about the signing templates of the number LeadDrive writes from, read out of the scheduled
// jobs' log on the production host (src/lib/esign/signing-templates.ts, src/lib/whatsapp-upkeep-tick.ts write it).
//
// This repository is public, and so is everything a workflow prints. The log also holds customers' data, so no line
// of it ever leaves the host: a line of a known kind is rebuilt here from checked fields — a template's name, its
// language, Meta's numeric answer — and every other line is only passed over. The runner checks the same shape once
// more before it prints anything (`--validate-output`).
//
// Standalone: never import the app, read its environment or write a file.
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import { pathToFileURL } from "node:url"

export const LOG_DIR = "/var/lib/leaddrive-v2-logs"
/** Today's files and the ones the nightly rotation has just put aside (still plain text: `delaycompress`). */
const FILES = ["jobs-out.log.1", "jobs-out.log", "jobs-error.log.1", "jobs-error.log"]
const MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_EVENTS = 60
const MAX_OUTPUT = 32_768

const NAMES = new Set(["contract_sign_request", "contract_signed_copy"])
const LANGUAGES = new Set(["az", "ru", "en"])
const REASONS = new Set(["no_sample", "network"])
const KINDS = {
  submitted: ["name", "language", "status", "code", "subcode"],
  not_submitted: ["name", "language", "reason"],
  no_public_address: [],
  run: ["submitted", "held", "told"],
  templates_failed: [],
  run_failed: [],
}
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/

const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max
const validUtc = (value) => typeof value === "string" && UTC.test(value) && Number.isFinite(Date.parse(value))

/** Is this exactly one event of a known kind, and nothing besides? */
export function validEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event) || !Object.hasOwn(KINDS, event.what) || !validUtc(event.at)) return false
  const allowed = new Set(["what", "at", ...KINDS[event.what]])
  if (Object.keys(event).some((key) => !allowed.has(key))) return false
  if (event.what === "submitted" || event.what === "not_submitted") {
    if (!NAMES.has(event.name) || !LANGUAGES.has(event.language)) return false
  }
  if (event.what === "submitted") {
    return whole(event.status, 599) && (event.code === undefined || whole(event.code, 10_000_000)) && (event.subcode === undefined || whole(event.subcode, 10_000_000))
  }
  if (event.what === "not_submitted") return REASONS.has(event.reason)
  if (event.what === "run") return whole(event.submitted, 100) && whole(event.held, 1000) && whole(event.told, 1000)
  return true
}

/** PM2 puts «2026-12-22 20:43:44 +01:00: » before every line. */
const STAMPED = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2}:\d{2}): (.*)$/

const json = (text) => {
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** Does the line begin like one of ours? Such a line that does not read is counted, so that silence is not mistaken for «nothing happened». */
export const isOurs = (line) => /: \[(?:esign\] (?:signing )?templates? (?:not )?submitted|whatsapp-upkeep\] )/.test(line)

/** One log line → an event of a known kind, rebuilt from checked fields; null — any other line. */
export function eventOf(line) {
  const stamped = STAMPED.exec(line)
  if (!stamped) return null
  const moment = Date.parse(`${stamped[1]}T${stamped[2]}${stamped[3]}`)
  if (!Number.isFinite(moment)) return null
  const at = new Date(moment).toISOString()
  const text = stamped[4]
  let event = null
  if (text.startsWith("[esign] template submitted ")) {
    const read = json(text.slice("[esign] template submitted ".length))
    if (read) {
      event = { what: "submitted", at, name: read.name, language: read.language, status: read.status }
      if (read.code !== undefined) event.code = read.code
      if (read.subcode !== undefined) event.subcode = read.subcode
    }
  } else if (text.startsWith("[esign] template not submitted ")) {
    const read = json(text.slice("[esign] template not submitted ".length))
    if (read) event = { what: "not_submitted", at, name: read.name, language: read.language, reason: read.reason }
  } else if (text.startsWith("[esign] signing templates not submitted: no public address")) {
    event = { what: "no_public_address", at }
  } else if (text.startsWith("[whatsapp-upkeep] run failed")) {
    event = { what: "run_failed", at }
  } else if (text.startsWith("[whatsapp-upkeep] signing templates failed")) {
    event = { what: "templates_failed", at }
  } else if (text.startsWith("[whatsapp-upkeep] run ")) {
    const templates = json(text.slice("[whatsapp-upkeep] run ".length))?.templates
    if (templates) event = { what: "run", at, submitted: templates.submitted, held: templates.held, told: templates.told }
  }
  return event && validEvent(event) ? event : null
}

export async function inspect(directory = LOG_DIR) {
  const events = []
  let files = 0
  let unread = 0
  let lastLineAt = null
  for (const name of FILES) {
    const file = path.join(directory, name)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat?.isFile()) continue
    files += 1
    const lines = readline.createInterface({
      input: fs.createReadStream(file, { start: Math.max(0, stat.size - MAX_FILE_BYTES), encoding: "utf8" }),
      crlfDelay: Infinity,
    })
    for await (const line of lines) {
      const stamped = STAMPED.exec(line)
      if (stamped) {
        const moment = Date.parse(`${stamped[1]}T${stamped[2]}${stamped[3]}`)
        if (Number.isFinite(moment) && (lastLineAt === null || moment > lastLineAt)) lastLineAt = moment
      }
      const event = eventOf(line)
      if (event) events.push(event)
      else if (isOurs(line)) unread += 1
    }
  }
  events.sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0))
  return { format: 1, files, unread, lastLineAt: lastLineAt === null ? null : new Date(lastLineAt).toISOString(), events: events.slice(-MAX_EVENTS) }
}

export function validateOutput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).sort().join(",") !== "events,files,format,lastLineAt,unread"
    || value.format !== 1 || !whole(value.files, FILES.length) || !whole(value.unread, 1_000_000_000)
    || !(value.lastLineAt === null || validUtc(value.lastLineAt))
    || !Array.isArray(value.events) || value.events.length > MAX_EVENTS || !value.events.every(validEvent)) throw new Error("OUTPUT_INVALID")
  return value
}

/** What a person reads in the workflow's log. */
export function report(value) {
  const lines = [`log files read: ${value.files}, newest line: ${value.lastLineAt ?? "none"}`]
  if (value.unread) lines.push(`lines of ours that did not read: ${value.unread}`)
  if (!value.events.length) lines.push("no line about the signing templates")
  for (const event of value.events) {
    const rest = KINDS[event.what].filter((key) => event[key] !== undefined).map((key) => `${key}=${event[key]}`)
    lines.push([event.at, event.what, ...rest].join(" "))
  }
  return lines.join("\n")
}

async function main() {
  if (process.argv[2] === "--validate-output") {
    const chunks = []
    let size = 0
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > MAX_OUTPUT) throw new Error("OUTPUT_INVALID")
      chunks.push(chunk)
    }
    console.log(report(validateOutput(JSON.parse(Buffer.concat(chunks).toString("utf8")))))
    return
  }
  console.log(JSON.stringify(validateOutput(await inspect())))
}

// `node -` on the host has no file of its own; `node <file>` on the runner is this one.
if (!process.argv[1] || process.argv[1] === "-" || import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Never the reason's text: it could quote what was read.
    console.error("signing template inspection refused")
    process.exitCode = 1
  })
}
