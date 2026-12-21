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
import { readFileSync } from "node:fs"

import { createOrderReader, type ReaderLookup } from "../../src/lib/voice-agent/pharmacy/zeytun-order-reader"
import { RemoteGemini } from "./remote-text-model"
import { loadCatalog } from "./stand-crm"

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
  console.log(`\nЗапросов к модели: ${gemini.requests}, ${(gemini.ms / 1000).toFixed(1)} с на все; токенов: ${gemini.inputTokens} на входе, ${gemini.outputTokens} на выходе.`)
  gemini.close()
}

main().catch((error) => { console.error(error); process.exit(1) })
