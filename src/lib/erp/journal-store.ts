/**
 * «Журнал проводок» (ERP card 028, rule D-7.11): the entries of every document in one list, the newest day first, read by
 * whole days so that «N» of an entry is always its number in its document. «Найти…» looks through everything a row
 * says, some thousands of documents at a time, and tells from which day to look on. Nothing is written.
 */
import { prisma } from "@/lib/prisma"
import { SCALE, formatFigure } from "@/lib/erp/document-math"
import { LAST_DAY, readEntries, type BookEntry } from "@/lib/erp/entries-store"
import { journalSheet, type LedgerWords } from "@/lib/erp/ledger-sheet"
import { cellText } from "@/lib/erp/report-sheet"
import { foldForSearch } from "@/lib/products/picker-groups"

export interface JournalPage {
  entries: BookEntry[]
  organizations: { id: string; name: string }[]
  /** The day to go on from; null — the list has ended. */
  next: string | null
  /** «Найти…» was asked: how far back it has looked. */
  soughtTo: string | null
}
/** So many documents a page shows, and so many a search looks through at a time and in one go. */
const SHOWN = 40
const SOUGHT = 500
const GOES = 6

const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** The days with entries up to `to`, back until so many documents are in: the first day of the stretch, and whether there is more before it. */
async function stretch(orgId: string, to: string, documents: number): Promise<{ from: string; more: boolean } | null> {
  const days = (await prisma.$queryRaw`
    SELECT to_char(m."day", 'YYYY-MM-DD') AS "day", COUNT(DISTINCT m."documentId")::int AS "documents"
      FROM (SELECT "date"::date AS "day", "documentId" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "date" < ${to}::date + 1
            UNION ALL SELECT "date"::date, "documentId" FROM "acc_entries" WHERE "organizationId" = ${orgId} AND "date" < ${to}::date + 1) m
     GROUP BY m."day" ORDER BY m."day" DESC LIMIT ${documents + 1}`) as { day: string; documents: number }[]
  let count = 0
  for (const [index, { day, documents: some }] of days.entries()) {
    count += some
    if (count >= documents) return { from: day, more: index < days.length - 1 }
  }
  return days.length ? { from: days[days.length - 1].day, more: days.length > documents } : null
}

/** Everything a row of the journal says, for «Найти…»: a sum is found as it is typed, with spaces or without. */
export function journalFits(entries: readonly BookEntry[], organizations: ReadonlyMap<string, string>, words: LedgerWords, search: string): BookEntry[] {
  const asked = search.trim().split(/\s+/).map(foldForSearch).filter(Boolean)
  if (!asked.length) return [...entries]
  const { rows } = journalSheet(entries, organizations, words)
  return entries.filter((entry, index) => {
    const figure = formatFigure(entry.amount, SCALE.money)
    const text = foldForSearch([...rows[index].cells.map(cellText), figure.replace(/[\s\u00a0\u202f]/g, ""), entry.amount].join(" "))
    return asked.every((word) => text.includes(word))
  })
}

const newestFirst = (entries: readonly BookEntry[]): BookEntry[] => {
  const documents = new Map<string, BookEntry[]>()
  for (const entry of entries) { const key = `${entry.date}|${entry.documentId}`; documents.set(key, [...(documents.get(key) ?? []), entry]) }
  return [...documents.values()].reverse().flat()
}

export async function readJournal(orgId: string, asked: { search: string; to?: string; words: LedgerWords }): Promise<JournalPage> {
  const names = (await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })) as { id: string; name: string }[]
  const nameOf = new Map(names.map((one) => [one.id, one.name]))
  const searching = Boolean(asked.search.trim())
  const found: BookEntry[] = []
  let to: string | null = asked.to ?? LAST_DAY
  let sought: string | null = null
  for (let go = 0; to && go < (searching ? GOES : 1); go += 1) {
    const days = await stretch(orgId, to, searching ? SOUGHT : SHOWN)
    if (!days) { to = null; break }
    found.push(...newestFirst(journalFits(await readEntries(orgId, { from: days.from, to }), nameOf, asked.words, asked.search)))
    sought = days.from
    to = days.more ? dayBefore(days.from) : null
    if (new Set(found.map((entry) => entry.documentId)).size >= SHOWN) break
  }
  const used = new Set(found.map((entry) => entry.legalEntityId))
  return { entries: found, organizations: names.filter((one) => used.has(one.id)), next: to, soughtTo: searching ? sought : null }
}
