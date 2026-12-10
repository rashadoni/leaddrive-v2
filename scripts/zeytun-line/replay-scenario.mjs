#!/usr/bin/env node
/**
 * A real line call as a line-stand scenario (owner 2026-12-10, «Да, сохранять»): the stand did not
 * reproduce what went wrong on live calls, so fixes are checked on the pharmacy's own phrases.
 *
 * On the dev box, with the call's providerCallId (call_logs."providerCallId"):
 *
 *   ssh -i ~/.ssh/leaddrive_prod_2026_09_09 root@13.140.132.245 \
 *     'S=$(sed -nE "s/^CRON_SECRET=//p" /etc/leaddrive/app.env | tail -1 | tr -d "\"\x27"); curl -s -X POST \
 *      -H "Authorization: Bearer $S" "http://127.0.0.1:3002/api/cron/zeytun-call-phrases?call=<id>"' > /tmp/x.json
 *   node scripts/zeytun-line/replay-scenario.mjs /tmp/x.json ~/inbox/zeytun-recordings/replay/<id> [--labels labels.txt]
 *
 * writes <dir>/NNNNNN.pcm and <dir>/scenario.json — one step per phrase, in order; the export file is removed.
 * labels.txt (optional): one line per phrase, what was said (the call's transcript), shown in the stand's report.
 * Fill "final" in scenario.json with what the order should hold, then:
 *   line-stand.ts <snapshot> --core <base core> --manners polite --scenario <dir>/scenario.json --reader
 * The audio is a customer's: it stays in ~/inbox, never in Git.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [exportFile, out] = process.argv.slice(2)
if (!exportFile || !out) throw new Error("usage: replay-scenario.mjs <export.json> <out dir> [--labels file]")
const labelsAt = process.argv.indexOf("--labels")
const labels = labelsAt > 0 ? readFileSync(process.argv[labelsAt + 1], "utf8").split("\n").map((line) => line.trim()) : []
const exported = JSON.parse(readFileSync(exportFile, "utf8"))
if (!Array.isArray(exported.phrases) || !exported.phrases.length) throw new Error(`no phrases: ${JSON.stringify(exported).slice(0, 200)}`)
mkdirSync(out, { recursive: true, mode: 0o700 })
const steps = exported.phrases.map((phrase, index) => {
  const file = `${String(phrase.seq).padStart(6, "0")}.pcm`
  writeFileSync(join(out, file), Buffer.from(phrase.audio, "base64"), { mode: 0o600 })
  return { n: index + 1, phrases: [{ say: labels[index] || `фраза ${phrase.seq}`, audio: file }] }
})
writeFileSync(join(out, "scenario.json"), JSON.stringify({
  about: `Replay of line call ${exported.call}: the pharmacy's own phrases (${steps.length}).`,
  voice: "Charon", steps, final: [] }, null, 2) + "\n", { mode: 0o600 })
rmSync(exportFile, { force: true })
console.log(`${steps.length} phrases → ${join(out, "scenario.json")}`)
