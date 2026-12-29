/**
 * The rates of the Central Bank (ERP card 047j, rules D-13.1, D-13.2): the bulletin of a day is asked once and kept; a rate written by hand stays above it.
 * Asked before a document opens its transaction — the network is never waited for inside one.
 */
import https from "node:https"
import { logAudit, prisma } from "@/lib/prisma"
import { bulletinUrl, readBulletin, type Currency } from "@/lib/erp/currency"
import { fromUnits, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { RATE_SCALE } from "@/lib/erp/currency"

const WAIT_MS = 5_000
/** A bulletin that did not come, or was yesterday's, is not asked again at once. */
const AGAIN_MS = 10 * 60_000
/** The longest the bank rests: a day without a bulletin takes the last one before it. */
const REST_DAYS = 12
const askedAt = new Map<string, number>()

const plain = async (url: string, headers?: Record<string, string>): Promise<string | null> => {
  try {
    const answer = await fetch(url, { headers, signal: AbortSignal.timeout(WAIT_MS), cache: "no-store" })
    return answer.ok ? await answer.text() : null
  } catch {
    return null
  }
}
/** The same address by a number asked over https: some servers' own directory does not know the bank's name. */
async function around(url: string): Promise<string | null> {
  const { hostname } = new URL(url)
  const said = await plain(`https://1.1.1.1/dns-query?name=${hostname}&type=A`, { accept: "application/dns-json" })
  let address: string | undefined
  try {
    address = (JSON.parse(said ?? "{}") as { Answer?: { type: number; data: string }[] }).Answer?.find((one) => one.type === 1 && /^\d{1,3}(\.\d{1,3}){3}$/.test(one.data))?.data
  } catch {
    return null
  }
  if (!address) return null
  return new Promise((resolve) => {
    const request = https.get(url, { timeout: WAIT_MS, lookup: (_host, options, done) => (options.all ? done(null, [{ address, family: 4 }]) : done(null, address, 4)) }, (answer) => {
      if (answer.statusCode !== 200) { answer.resume(); resolve(null); return }
      let text = ""
      answer.setEncoding("utf8")
      answer.on("data", (part: string) => { text += part; if (text.length > 1_000_000) request.destroy() })
      answer.on("end", () => resolve(text))
    })
    request.on("timeout", () => request.destroy())
    request.on("error", () => resolve(null))
  })
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const asDay = (day: string) => new Date(`${day}T00:00:00Z`)
const text = (rate: unknown) => fromUnits(toUnits(String(rate), RATE_SCALE), RATE_SCALE)

/** The bulletin of a day into the table; a rate that is there already stays. */
async function takeBulletin(orgId: string, day: string, today: string): Promise<void> {
  const key = `${orgId}|${day}`
  if (Date.now() - (askedAt.get(key) ?? 0) < AGAIN_MS) return
  if (askedAt.size > 5_000) askedAt.clear()
  askedAt.set(key, Date.now())
  const url = bulletinUrl(day)
  const xml = (await plain(url)) ?? (await around(url))
  const rates = Object.entries(readBulletin(xml ?? ""))
  if (!rates.length) return
  const [, d, m, y] = /<ValCurs\b[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml ?? "") ?? []
  const own = y ? `${y}-${m}-${d}` : day
  // Today's bulletin comes in the morning: until then the last one says nothing of today and is kept under its own day.
  const days = [...new Set([own <= day ? own : day, ...(day < today ? [day] : [])])]
  await prisma.erpCurrencyRate.createMany({ data: days.flatMap((one) => rates.map(([currency, rate]) => ({ organizationId: orgId, currency, day: asDay(one), rate, source: "bank" }))), skipDuplicates: true })
}

export interface KnownRate { rate: string; day: string; source: "bank" | "hand" }
type Db = Pick<typeof prisma, "erpCurrencyRate">
/** The rate that stands on a day by what is kept: of the day, or the last one before it. */
export async function keptRate(db: Db, orgId: string, currency: string, day: string): Promise<KnownRate | null> {
  const row: { rate: unknown; day: Date; source: string } | null = await db.erpCurrencyRate.findFirst({
    where: { organizationId: orgId, currency, day: { lte: asDay(day), gte: new Date(asDay(day).getTime() - REST_DAYS * 86_400_000) } }, orderBy: { day: "desc" }, select: { rate: true, day: true, source: true },
  })
  return row && { rate: text(row.rate), day: dayOf(row.day), source: row.source as KnownRate["source"] }
}
/** The same, with the bulletin asked when the day has none. A day ahead has the rate of today. */
export async function rateOn(orgId: string, currency: string, day: string): Promise<KnownRate | null> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const asked = day > today ? today : day
  const kept = await keptRate(prisma, orgId, currency, asked)
  if (kept?.day === asked) return kept
  await takeBulletin(orgId, asked, today)
  return keptRate(prisma, orgId, currency, asked)
}
export async function rateFor(orgId: string, currency: string, day: string): Promise<KnownRate> {
  const found = await rateOn(orgId, currency, day)
  if (!found) throw new ErpRefusal("RATE_NEEDED", 409, { field: "rate", currency, day })
  return found
}

/** «Kursu əllə yaz» (rule D-13.2): it stands above the bank's until it is taken away. Documents that are written keep the rate they have. */
export async function writeRate(orgId: string, userId: string, input: { currency: Currency; day: string; rate: string | null }): Promise<KnownRate | null> {
  const where = { organizationId_currency_day: { organizationId: orgId, currency: input.currency, day: asDay(input.day) } }
  const before: { rate: unknown; source: string } | null = await prisma.erpCurrencyRate.findUnique({ where, select: { rate: true, source: true } })
  if (input.rate) {
    const data = { rate: input.rate, source: "hand", authorId: userId, updatedAt: new Date() }
    await prisma.erpCurrencyRate.upsert({ where, create: { organizationId: orgId, currency: input.currency, day: asDay(input.day), ...data }, update: data })
  } else if (before) {
    await prisma.erpCurrencyRate.delete({ where })
    askedAt.delete(`${orgId}|${input.day}`)
  }
  await logAudit(orgId, "update", "erp_currency_rate", `${input.currency}-${input.day}`, `${input.currency} ${input.day}`, { userId, oldValue: before && { rate: text(before.rate), source: before.source }, newValue: { rate: input.rate } })
  return rateOn(orgId, input.currency, input.day)
}
