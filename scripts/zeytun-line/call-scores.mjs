#!/usr/bin/env node
/**
 * Every call of the order line with what went wrong in it (plan of 2026-12-13, point 3): so that a bad call is
 * found by the report and not by the owner listening to it. Read-only: one SELECT on prod over ssh, no model, free.
 *
 *   node scripts/zeytun-line/call-scores.mjs [days=14] [--all]      --all: good calls too
 *
 * Managers confirm few orders and correct fewer, so their edits alone say little; the marks come from the call:
 *   unfinished   the order has lines, and the caller never ended it on the call (no final save)
 *   no_order     the caller talked and no order was left
 *   missed       lines the second reader added from the transcript: the voice model did not write them
 *   not_found    lines with no 1C product, as the assistant wrote them
 *   fixed        lines a manager re-pointed, added, removed or recounted
 *   corrected    times the caller said the assistant had it wrong («demədim axı», «niyə yazmadın?»)
 *   reopened     the assistant closed the call and the conversation went on
 *   not_heard    times the assistant said a product was not found: misheard, or not in 1C at all
 *   repeats      times the assistant asked to say or to spell something again
 * Not seen here: a product said as one and saved as another (its candidates are not stored) — the CRM corrects that
 * on the call and logs "[zeytun-line] said product". No transcript text is printed: it is the client's.
 */
import { spawnSync } from "node:child_process"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"

const READER_MARK = "(transkriptdən)"
const EDITS = new Set(["pick_product", "set_quantity", "add_line", "remove_line"])
const ASKED_AGAIN = /eşitmədim|təkrar|bir də deyin|bir daha de|yenidən de|hərf-hərf|hərflə|hecala/iu
const NOT_HEARD = /tap[ıi]lmad[ıi]|tapa bilmədim/iu
const CORRECTED = /demədim|deməmişdim|yazmad[ıi]n|bitirmədim|səhv (yaz|başa)|düz başa düşmə/iu
const CLOSED = /xoş günlər/iu
/** Weight of one mark of each kind: a lost order is worse than a question asked twice. */
const WEIGHTS = { unfinished: 4, no_order: 3, missed: 2, not_found: 1, fixed: 2, corrected: 2, reopened: 2, not_heard: 0.5, repeats: 0.5 }
/** From this many words a caller was ordering, not a wrong number or a hang-up after "alo". */
const TALKED_WORDS = 6

/** The marks of one call: {marks, points, verdict}. `call` is a row of the query below. */
export function scoreCall(call) {
  const turns = String(call.transcript ?? "").split("\n")
  const said = turns.filter((turn) => turn.startsWith("Müştəri: ")).map((turn) => turn.slice("Müştəri: ".length)).join(" ")
  const words = said.match(/[\p{L}\p{N}]+/gu)?.length ?? 0
  const lines = call.order?.lines ?? []
  const missed = lines.filter((line) => String(line.spoken ?? "").endsWith(READER_MARK)).length
  const agent = turns.filter((turn) => turn.startsWith("AI operator: "))
  const closedAt = agent.findIndex((turn) => CLOSED.test(turn))
  const cancelled = call.order?.rejectReason === "caller_cancelled"
  const marks = {
    unfinished: call.order && lines.length && !call.order.finished && !cancelled ? 1 : 0,
    no_order: !call.order && words >= TALKED_WORDS ? 1 : 0,
    missed,
    not_found: lines.filter((line) => !line.found).length - lines.filter((line) => !line.found && String(line.spoken ?? "").endsWith(READER_MARK)).length,
    fixed: (call.order?.edits ?? []).filter((action) => EDITS.has(action)).length,
    corrected: turns.filter((turn) => turn.startsWith("Müştəri: ") && CORRECTED.test(turn)).length,
    reopened: closedAt >= 0 && agent.slice(closedAt + 1).some((turn) => !CLOSED.test(turn)) ? 1 : 0,
    not_heard: agent.filter((turn) => NOT_HEARD.test(turn)).length,
    repeats: agent.filter((turn) => ASKED_AGAIN.test(turn)).length,
  }
  const points = Object.entries(marks).reduce((sum, [name, count]) => sum + WEIGHTS[name] * count, 0)
  return { marks, points, verdict: points === 0 ? "good" : points < 2 ? "ok" : "check" }
}

const SQL = (days) => `
SELECT coalesce(json_agg(row_to_json(c) ORDER BY c.at), '[]') FROM (
  SELECT l."providerCallId" AS id, to_char(l."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Baku', 'YYYY-MM-DD HH24:MI') AS at,
    l.duration AS seconds, l.transcription AS transcript,
    (SELECT json_build_object('number', o.number, 'finished', o."finishedOnCallAt" IS NOT NULL, 'rejectReason', o."rejectReason",
       'edits', (SELECT json_agg(e->>'action') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o."managerEdits") = 'array' THEN o."managerEdits" ELSE '[]' END) e),
       'lines', (SELECT json_agg(json_build_object('spoken', n."spokenText", 'found', n."externalId" IS NOT NULL) ORDER BY n.position)
                 FROM pharmacy_phone_order_lines n WHERE n."orderId" = o.id))
     FROM pharmacy_phone_orders o WHERE o."organizationId" = l."organizationId" AND o."providerCallId" = l."providerCallId") AS "order"
  FROM call_logs l WHERE l."callMode" = 'ai' AND l."createdAt" > now() - interval '${days} days'
    AND l."organizationId" IN (SELECT DISTINCT "organizationId" FROM pharmacy_phone_orders)) c`

function main() {
  const args = process.argv.slice(2)
  const all = args.includes("--all")
  const days = args.find((arg) => arg !== "--all") ?? "14"
  if (!/^\d{1,3}$/.test(days)) throw new Error("days must be a number")
  const key = process.env.LEADDRIVE_PROD_KEY ?? `${homedir()}/.ssh/leaddrive_prod_2026_09_09`
  const ran = spawnSync("ssh", ["-i", key, "-o", "BatchMode=yes", "root@13.140.132.245",
    "sudo -u postgres psql -d leaddrive_v2 -At -v ON_ERROR_STOP=1"], { input: SQL(days), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (ran.status !== 0) throw new Error(`prod query failed: ${ran.stderr.trim().slice(0, 300)}`)
  const calls = JSON.parse(ran.stdout).map((call) => ({ ...call, ...scoreCall(call) }))
  const shown = calls.filter((call) => all || call.verdict === "check")
  for (const call of shown) {
    const marks = Object.entries(call.marks).filter(([, count]) => count).map(([name, count]) => `${name} ${count}`).join(", ")
    console.log(`${call.at}  ${String(call.id ?? "").slice(0, 8)}  ${(call.order ? `TS-${call.order.number}` : "—").padEnd(8)} ${String(call.seconds ?? 0).padStart(4)}s  ${call.verdict.padEnd(5)} ${marks || "—"}`)
  }
  const count = (verdict) => calls.filter((call) => call.verdict === verdict).length
  console.log(`${calls.length} calls in ${days} days: good ${count("good")}, ok ${count("ok")}, check ${count("check")}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
