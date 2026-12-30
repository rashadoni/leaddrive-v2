#!/usr/bin/env node
/**
 * Two product lines keep their own ground (owner, 2026-12-25: «поставлю запрет на новые связи»):
 * «Кадры и маршруты» (people) and «Склад и учёт» (books). They are to be sold, checked and one day built
 * apart from the CRM, and every import or table read across their edge makes that dearer: HR and routes
 * borrowed no code of other modules on 10 December and did in 77 places on the 25th.
 *
 * What counts: a file on one side imports a file, or reads a table through Prisma, on the other. Today's
 * crossings are listed in module-boundaries.json as `file -> line`; a file already there may go on as it
 * does. A new one is red. What both sides may use freely — sign-in, people and rights, companies and
 * products, signature, notifications, files — is `common` and is never a crossing.
 *
 *   node scripts/ci/module-boundaries.mjs            what is new, what is gone (exit 1 on either)
 *   node scripts/ci/module-boundaries.mjs --update   drop the entries that are gone; never adds
 */
import { readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const LIST_PATH = "scripts/ci/module-boundaries.json"

/** The first rule that matches names the line; a path no rule names is common. */
const FILE_RULES = [
  // Used by every line, and only kept in the folder of the one that needed it first.
  ["common", /^src\/(components\/contracts\/(field-problem|use-leave-guard|tax-check-panel)|lib\/ticketing\/customer-locale|lib\/clm\/counterparty-check(-store)?|lib\/(with-)?mobile-(auth|rls)|lib\/crm-commands\/(actor-context|execution-context|errors))\.tsx?$/],
  ["people", /^src\/(lib|components|app\/\(dashboard\)|app\/api\/v[12])\/(mtm|workforce|kabinet)(\/|$)/],
  // «Kabinetim» and a vacancy's page: Personnel's own doors to people without an account.
  ["people", /^src\/(app\/(kabinet|is)|app\/api\/v1\/public\/(kabinet|vacancy))\//],
  ["people", /^src\/lib\/((with-)?(mtm|workforce|mobile)[-.]|crm-commands\/mtm\/)/],
  ["people", /^src\/(app\/api\/cron|lib\/cron)\/(mtm|workforce)-/],
  ["books", /^src\/(lib|components)\/(erp|procurement|manufacturing|pos)\//],
  ["books", /^src\/app\/(\(dashboard\)|api\/v1)\/(warehouse|accounting|procurement|manufacturing|pos)\//],
  ["books", /^src\/app\/(supplier|api\/v1\/public\/supplier-(offers|orders|papers|info))\//],
  ["books", /^src\/app\/api\/cron\/(erp|procurement)-/],
  ["crm", /^src\/(lib|components)\/(deals|leads|contacts|crm|crm-commands|person-card|cpq|clm|contract-lifecycle|contracts|finance|invoices|payments|inbox|inbox-comments|inbox-learning|calls|call-quality|voice-agent|pharmacy-orders|campaigns|journeys|sequences|surveys|events|loyalty|booking|social|tickets|ticketing|complaints|support|company-mail|unified-profile|leaderboard|b2b-commerce|b2c-commerce|consumer-goods|oms|projects|tasks|boards)\//],
  ["crm", /^src\/app\/(\(dashboard\)|api\/v1)\/(deals|leads|contacts|companies|quotes|contracts|contract-[a-z-]+|finance|invoices|recurring-invoices|inbox|calls|conversation-insights|voip|pharmacy-orders|orders|campaigns|journeys|sequences|surveys|events|loyalty|loyalty-[a-z-]+|bookings|booking-pages|meetings|social|social-monitoring|tickets|complaints|projects|tasks|boards|divisions)\//],
  ["crm", /^src\/app\/api\/finance\//],
]

const TABLE_RULES = [
  ["people", /^(mtm|workforce)[A-Z]/],
  ["books", /^(erp[A-Z]|wh(Stock|Balance|Value)|acc[A-Z]|pos(Shift|Sale|Barcode)|purchase(Order|Request)|supplierQuote|production(Order|Spec))/],
  ["crm", /^(deal|lead|contactEvent|contactIdentity|activity$|offer|quote|contract|invoice|recurringInvoice|bill|fund|bank|vat|paymentOrder|paymentRegistry|socialConversation|channelMessage|callLog|campaign|journey|salesSequence|sequence|survey|event(Participant)?$|loyalty|booking|ticket|complaintMeta|pharmacy|project|task|division|board)/],
]

const lineOf = (rules, name) => rules.find(([, re]) => re.test(name))?.[0] ?? "common"
export const fileLine = (file) => lineOf(FILE_RULES, file)
export const tableLine = (model) => lineOf(TABLE_RULES, model)

/** A crossing has a guarded line on one side and another line, or common code, on the other. */
export function crosses(from, to) {
  if (from === to || to === "common") return false
  return to === "people" || to === "books" || from === "people" || from === "books"
}

const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^"'`;]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g
const TABLE = /\b(?:prisma|tx|db|client|store|trx)\s*\.\s*([a-z][A-Za-z0-9]+)\s*\.\s*(?:find|create|update|upsert|delete|count|aggregate|groupBy)[A-Za-z]*\s*\(/g

/** The lines a source reaches into, given how a specifier resolves to a repository path. */
export function crossingsOf(file, source, resolve) {
  const from = fileLine(file), found = new Set()
  for (const match of source.matchAll(IMPORT)) {
    const target = resolve(match[1] ?? match[2] ?? match[3], file)
    if (target && crosses(from, fileLine(target))) found.add(fileLine(target))
  }
  for (const match of source.matchAll(TABLE)) if (crosses(from, tableLine(match[1]))) found.add(tableLine(match[1]))
  return [...found].sort()
}

export function resolver(known) {
  return (specifier, file) => {
    const base = specifier.startsWith("@/") ? `src/${specifier.slice(2)}`
      : specifier.startsWith(".") ? path.posix.join(path.posix.dirname(file), specifier) : null
    if (!base) return null
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => known.has(candidate)) ?? null
  }
}

export function currentCrossings(root = process.cwd()) {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "src"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\n").filter((file) => /\.(ts|tsx)$/.test(file) && !/(^|\/)__tests__\/|\.test\.tsx?$/.test(file))
  const resolve = resolver(new Set(files)), found = []
  for (const file of files) {
    let source
    try { source = readFileSync(path.join(root, file), "utf8") } catch { continue } // deleted, not yet committed
    for (const line of crossingsOf(file, source, resolve)) found.push(`${file} -> ${line}`)
  }
  return [...new Set(found)].sort()
}

export function compare(now, listed) {
  const have = new Set(now), known = new Set(listed)
  return { added: now.filter((entry) => !known.has(entry)), gone: listed.filter((entry) => !have.has(entry)) }
}

export const readList = (root = process.cwd()) => JSON.parse(readFileSync(path.join(root, LIST_PATH), "utf8"))

export const HOW = `A file of one product line reached into another (rules: scripts/ci/module-boundaries.mjs).
Better, in this order: call the owner's function from a file already listed; hand the data in from the route or
the job that calls you; move what both sides need to common code. If the tie is truly needed, add the line to
${LIST_PATH} in the same pull request and say in its description why.`

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const now = currentCrossings()
  const { added, gone } = compare(now, readList())
  if (process.argv.includes("--update") && gone.length) {
    writeFileSync(LIST_PATH, `${JSON.stringify(readList().filter((entry) => !gone.includes(entry)), null, 2)}\n`)
    console.log(`module-boundaries: dropped ${gone.length} that are gone`)
    gone.length = 0
  }
  if (added.length) console.error(`New ties between product lines:\n  ${added.join("\n  ")}\n\n${HOW}`)
  if (gone.length) console.error(`These ties are gone; run with --update to shorten the list:\n  ${gone.join("\n  ")}`)
  if (!added.length && !gone.length) console.log(`module-boundaries: ${now.length} known ties, none new`)
  process.exitCode = added.length || gone.length ? 1 : 0
}
