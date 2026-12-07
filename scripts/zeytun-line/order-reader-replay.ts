/**
 * The order reader (src/lib/voice-agent/pharmacy/zeytun-order-reader.ts, plan task 17) on calls the
 * line stand has already recorded: no new call is placed. Each recording (<out>/<manner>.json of
 * line-stand.ts) holds the call's transcript and every lookup the assistant made with the catalog's
 * answer; the reader reads them as the CRM would during the call, and its list is checked against the
 * scenario's own final order — beside what the voice model's final save held.
 *
 *   JITI_ALIAS='{"@":"'$PWD'/src"}' node_modules/.bin/jiti scripts/zeytun-line/order-reader-replay.ts <snapshot> \
 *     <recording.json>=<scenario.json> [...] [--upto N] [--max-requests 60]
 *
 * --upto N: only the first N caller turns of each transcript (the list as it stood mid-call).
 * The text model runs on prod over ssh (dialog-gemini-remote.mjs: the key lives only there; two
 * requests of gemini-3.8-flash a call, cents). Recordings and the snapshot are the client's and the
 * owner's material: keep them out of Git.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

import { createOrderReader, ORDER_READER_MODEL, type ReaderLookup } from "../../src/lib/voice-agent/pharmacy/zeytun-order-reader"
import { loadCatalog, type Json } from "./stand-crm"

const HERE = dirname(fileURLToPath(import.meta.url))

class RemoteGemini {
  private child: ChildProcessWithoutNullStreams
  private pending = new Map<string, (value: { ms: number; json?: Json; error?: string }) => void>()
  requests = 0
  ms = 0
  constructor(private maxRequests: number) {
    const script = readFileSync(join(HERE, "dialog-gemini-remote.mjs")).toString("base64")
    const key = process.env.LEADDRIVE_PROD_SSH_KEY ?? join(homedir(), ".ssh/leaddrive_prod_2026_09_09")
    const host = process.env.LEADDRIVE_PROD_HOST ?? "root@13.140.132.245"
    this.child = spawn("ssh", ["-o", "BatchMode=yes", "-i", key, host,
      `node --input-type=module -e "$(printf %s '${script}' | base64 -d)"`], { stdio: ["pipe", "pipe", "pipe"] })
    this.child.stderr.on("data", (chunk) => process.stderr.write(`[prod] ${chunk}`))
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const value = JSON.parse(line) as { id: string; ms: number; json?: Json; error?: string }
      this.pending.get(value.id)?.(value)
      this.pending.delete(value.id)
    })
  }
  async text(body: unknown): Promise<string | null> {
    if (++this.requests > this.maxRequests) throw new Error(`more than --max-requests ${this.maxRequests} model requests`)
    const id = randomUUID()
    const answer = await new Promise<{ ms: number; json?: Json; error?: string }>((resolve) => {
      this.pending.set(id, resolve)
      this.child.stdin.write(`${JSON.stringify({ id, model: ORDER_READER_MODEL, body })}\n`)
    })
    this.ms += answer.ms
    if (answer.error) { process.stderr.write(`[reader] ${answer.error}\n`); return null }
    const parts = ((answer.json?.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined)?.[0]?.content?.parts ?? [])
    return parts.map((part) => part.text ?? "").join("") || null
  }
  close() { this.child.stdin.end() }
}

type Recording = { transcript: string[]; finalChecks?: { label: string; ok: boolean }[]
  crm: { action: string; body: { query?: { text?: string } }; answer?: { candidates?: { externalId: string; name: string; nameAz?: string | null }[] } }[] }
type Scenario = { final: { spoken: string; quantity: number; label: string }[] }

/** The stand's transcript lines ("agent: …", "customer: …") as the CRM writes a call's transcript. */
function crmTranscript(lines: string[], upto?: number) {
  const out: string[] = []
  let callerTurns = 0
  for (const line of lines) {
    const agent = /^(agent|assistant|ai|model)\s*:/i.test(line)
    if (!agent && upto !== undefined && ++callerTurns > upto) break
    out.push(`${agent ? "AI operator" : "Müştəri"}: ${line.replace(/^[a-z]+\s*:\s*/i, "")}`)
  }
  return out.join("\n")
}

async function main() {
  const args = process.argv.slice(2)
  const option = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1] }
  const upto = option("--upto"), maxRequests = Number(option("--max-requests") ?? 60)
  const [snapshot, ...pairs] = args
  if (!snapshot || !pairs.length) throw new Error("usage: order-reader-replay.ts <snapshot> <recording.json>=<scenario.json> ...")
  const { catalog } = await loadCatalog(snapshot)
  const names = new Map<string, string>()
  const search = (name: string) => catalog.search({ text: name }).candidates.map((item) => {
    names.set(item.externalId, `${item.name} ${item.nameAz ?? ""}`)
    return { externalId: item.externalId, name: item.name, nameAz: item.nameAz ?? null }
  })
  const gemini = new RemoteGemini(maxRequests)
  const read = createOrderReader((request) => gemini.text(request), search)
  console.log("| Звонок | Голосовая модель | Читатель: строк | из них с товаром 1С | не тот товар | лишние строки |")
  console.log("|---|---|---|---|---|---|")
  for (const pair of pairs) {
    const [file, scenarioFile] = pair.split("=")
    const recording = JSON.parse(readFileSync(file, "utf8")) as Recording
    const scenario = JSON.parse(readFileSync(scenarioFile, "utf8")) as Scenario
    const lookups: ReaderLookup[] = recording.crm.filter((entry) => entry.action === "search" && entry.body.query?.text && entry.answer?.candidates)
      .map((entry) => ({ query: entry.body.query!.text!, candidates: entry.answer!.candidates! }))
    for (const lookup of lookups) for (const item of lookup.candidates) names.set(item.externalId, `${item.name} ${item.nameAz ?? ""}`)
    const lines = await read(crmTranscript(recording.transcript, upto ? Number(upto) : undefined), lookups)
    const label = file.split("/").slice(-2).join("/")
    if (!lines) { console.log(`| ${label} | — | нет ответа | | | |`); continue }
    const used = new Set<number>()
    let found = 0, resolved = 0
    const wrong: string[] = []
    for (const want of scenario.final) {
      const pattern = new RegExp(want.spoken, "u")
      const at = lines.findIndex((line, index) => !used.has(index) && line.quantity === want.quantity
        && pattern.test(`${line.name} ${line.externalId ? names.get(line.externalId) ?? "" : ""}`))
      if (at < 0) continue
      used.add(at); found++
      const id = lines[at].externalId
      if (!id) continue
      if (pattern.test(names.get(id) ?? "")) resolved++
      else wrong.push(`${want.label} → ${(names.get(id) ?? id).slice(0, 50)}`)
    }
    const extra = lines.filter((_, index) => !used.has(index)).map((line) => `${line.name} ×${line.quantity}`)
    const voice = recording.finalChecks?.length ? `${recording.finalChecks.filter((check) => check.ok).length}/${recording.finalChecks.length}` : "—"
    console.log(`| ${label} | ${voice} | ${found}/${scenario.final.length} | ${resolved} | ${wrong.join("; ") || "—"} | ${extra.join("; ") || "—"} |`)
  }
  console.log(`\nЗапросов к модели: ${gemini.requests}, ${(gemini.ms / 1000).toFixed(1)} с на все.`)
  gemini.close()
}

main().catch((error) => { console.error(error); process.exit(1) })
