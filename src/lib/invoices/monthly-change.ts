/**
 * What a person presses on an invoice that writes itself (owner 2026-12-28, docs/mockups/invoice-monthly): pass a month
 * over, give it a new price from a month on, raise the price of many at once and tell the customers.
 *
 * Every change is made on the locked row of the schedule — the same lock the finance job takes to make an invoice — so a
 * price written down in the minute an invoice is being made is either its price or the next one's, never half of it.
 * Invoices already made are never touched. Runs inside the tenant scope of the route.
 */
import { Prisma } from "@prisma/client"
import { codeOf } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { InvoiceMailRefusedError, invoiceMailRoad, mailInvoice } from "@/lib/invoices/mail-out"
import { priceLetter } from "@/lib/invoices/price-letter"
import { comingRuns, isoOf, itemsOn, pricesFor, raisedTotal, readNextPrices, totalOf, type NextPrices, type PricedItem } from "@/lib/invoices/schedule"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { appBaseUrl } from "@/lib/payments/kapitalbank/invoice-checkout"
import { logAudit, prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"

export type ChangeRefusal = "NOT_FOUND" | "NOT_RUNNING" | "NOT_A_RUN" | "LAST_RUN" | "NO_PRICE" | "PRICE" | "MONTH"
export type ChangeOutcome = { ok: true } | { ok: false; code: ChangeRefusal }

/** Days passed over are kept as long as a card may show them. */
const SKIPS_KEPT = 60
export const PRICE_MAX = 100_000_000
/** Schedules one press may raise. */
export const RAISE_MAX = 500
const LETTERS_AT_ONCE = 5

const RULE = { include: { items: { orderBy: { sortOrder: "asc" } } } } satisfies Prisma.RecurringInvoiceDefaultArgs
type Rule = Prisma.RecurringInvoiceGetPayload<typeof RULE>
type Tx = Prisma.TransactionClient

const pricedOf = (rule: Rule): PricedItem[] => rule.items.map((item) => ({ id: item.id, quantity: decimalToNumber(item.quantity), unitPrice: decimalToNumber(item.unitPrice), discount: decimalToNumber(item.discount ?? 0) }))

async function locked<T>(orgId: string, id: string, work: (rule: Rule, tx: Tx) => Promise<T>): Promise<T | null> {
  return prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT "id" FROM "recurring_invoices" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const rule: Rule | null = await tx.recurringInvoice.findFirst({ where: { id, organizationId: orgId }, ...RULE })
    return rule ? work(rule, tx) : null
  })
}

/** «Yanvarı burax» and back: one of the days ahead stops being a day of the schedule, or becomes one again. */
export async function skipRun(orgId: string, id: string, day: string, skip: boolean, userId: string | null, now = new Date()): Promise<ChangeOutcome> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const today = isoOf(organizationToday(org?.settings, now).today)
  const outcome = await locked<ChangeOutcome & { title?: string }>(orgId, id, async (rule, tx) => {
    if (!rule.isActive) return { ok: false, code: "NOT_RUNNING" }
    const passed = rule.skippedDays ?? []
    let skippedDays: string[]
    if (skip) {
      const runs = comingRuns(rule, 4).map(isoOf)
      const at = runs.indexOf(day)
      if (at < 0 || at > 2) return { ok: false, code: "NOT_A_RUN" }
      // A schedule with nothing after the day has no month to pass over: it is stopped instead.
      if (at === runs.length - 1) return { ok: false, code: "LAST_RUN" }
      skippedDays = [...passed, day].slice(-SKIPS_KEPT)
    } else {
      if (!passed.includes(day) || day < today) return { ok: false, code: "NOT_A_RUN" }
      skippedDays = passed.filter((one) => one !== day)
    }
    // Its next day is counted anew: from the day given back when that is nearer.
    const from = !skip && (!rule.nextRunDate || day < isoOf(rule.nextRunDate)) ? new Date(`${day}T00:00:00.000Z`) : rule.nextRunDate
    const [next] = comingRuns({ ...rule, nextRunDate: from, skippedDays }, 1)
    if (!next) return { ok: false, code: "NOT_A_RUN" }
    await tx.recurringInvoice.update({ where: { id: rule.id }, data: { skippedDays, nextRunDate: next } })
    return { ok: true, title: rule.title }
  })
  if (!outcome) return { ok: false, code: "NOT_FOUND" }
  if (outcome.ok) void logAudit(orgId, "update", "recurring_invoice", id, outcome.title, { newValue: skip ? { passesOver: day } : { givesBack: day }, userId: userId ?? undefined })
  return outcome
}

type Written = { ok: true; rule: Rule; before: number; after: number } | { ok: false; code: ChangeRefusal }

/** Puts the new prices down: `aim` names what the invoice is to come to, from what it comes to now. */
async function writePrices(orgId: string, id: string, from: string, aim: (now: number) => number): Promise<Written> {
  const outcome = await locked<Written>(orgId, id, async (rule, tx) => {
    if (!rule.isActive) return { ok: false, code: "NOT_RUNNING" }
    let items = pricedOf(rule)
    // A price whose month has begun holds for every invoice ahead: it is the schedule's own now, and the new one goes on from it.
    const held = readNextPrices(rule.nextPrices)
    const nearest = rule.nextRunDate ? isoOf(rule.nextRunDate) : null
    if (held && nearest && nearest >= held.from) {
      items = itemsOn(items, held, nearest)
      for (const [itemId, unitPrice] of Object.entries(held.prices)) await tx.recurringInvoiceItem.updateMany({ where: { id: itemId, recurringInvoiceId: rule.id }, data: { unitPrice } })
    }
    const before = totalOf(items, rule.taxRate, rule.includeVat)
    if (before <= 0) return { ok: false, code: "NO_PRICE" }
    const target = aim(before)
    if (!Number.isFinite(target) || target <= 0 || target > PRICE_MAX) return { ok: false, code: "PRICE" }
    const moved = pricesFor(items, target, rule.taxRate, rule.includeVat)
    if (!moved || moved.total <= 0) return { ok: false, code: "PRICE" }
    const next: NextPrices = { from, prices: moved.prices }
    await tx.recurringInvoice.update({ where: { id: rule.id }, data: { nextPrices: next as unknown as Prisma.InputJsonValue } })
    return { ok: true, rule, before, after: moved.total }
  })
  return outcome ?? { ok: false, code: "NOT_FOUND" }
}

/** «2027-02-01», within the two years ahead: the first day of the month the price holds from. */
function monthFrom(value: string, today: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) return null
  const year = Number(today.slice(0, 4))
  return value >= `${today.slice(0, 7)}-01` && value < `${year + 3}-01-01` ? value : null
}

export async function changePrice(orgId: string, id: string, change: { total: number; from: string } | null, userId: string | null, now = new Date()): Promise<ChangeOutcome> {
  if (!change) {
    const taken = await locked(orgId, id, async (rule, tx) => {
      await tx.recurringInvoice.update({ where: { id: rule.id }, data: { nextPrices: Prisma.DbNull } })
      return { title: rule.title, was: readNextPrices(rule.nextPrices) }
    })
    if (!taken) return { ok: false, code: "NOT_FOUND" }
    if (taken.was) void logAudit(orgId, "update", "recurring_invoice", id, taken.title, { oldValue: { newPriceFrom: taken.was.from }, newValue: { newPriceFrom: null }, userId: userId ?? undefined })
    return { ok: true }
  }
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const from = monthFrom(change.from, isoOf(organizationToday(org?.settings, now).today))
  if (!from) return { ok: false, code: "MONTH" }
  const written = await writePrices(orgId, id, from, () => Math.round(change.total * 100) / 100)
  if (!written.ok) return written
  void logAudit(orgId, "update", "recurring_invoice", id, written.rule.title, { oldValue: { amount: written.before }, newValue: { amount: written.after, from }, userId: userId ?? undefined })
  return { ok: true }
}

export interface RaiseOutcome {
  changed: number
  /** Letters: gone, nobody to write to, not taken by the mail. `nowhere` — the company has no mail to send from. */
  told: number; noEmail: number; failed: number; nowhere: boolean
}

/** «Qiymətləri qaldır»: the same percent for everybody picked, from the same month. The letters go after the prices are written. */
export async function raisePrices(orgId: string, input: { ids: readonly string[]; percent: number; from: string; tell: boolean }, userId: string | null, now = new Date()): Promise<RaiseOutcome | { code: ChangeRefusal }> {
  const org: { name: string; settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const from = monthFrom(input.from, isoOf(organizationToday(org?.settings, now).today))
  if (!from) return { code: "MONTH" }
  const outcome: RaiseOutcome = { changed: 0, told: 0, noEmail: 0, failed: 0, nowhere: false }
  const written: Extract<Written, { ok: true }>[] = []
  for (const id of new Set(input.ids)) {
    const one = await writePrices(orgId, id, from, (total) => raisedTotal(total, input.percent))
    if (!one.ok) continue
    written.push(one)
    outcome.changed += 1
    void logAudit(orgId, "update", "recurring_invoice", id, one.rule.title, { oldValue: { amount: one.before }, newValue: { amount: one.after, from, percent: input.percent }, userId: userId ?? undefined })
  }
  if (!input.tell || written.length === 0) return outcome

  const settings = ((org?.settings ?? {}) as Record<string, unknown>)
  const invoiceSettings = ((settings.invoice ?? {}) as Record<string, unknown>)
  const [road, own, companies] = await Promise.all([
    invoiceMailRoad(orgId, org?.name, settings), resolveOrgDefaultCurrency(orgId),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: [...new Set(written.flatMap(({ rule }) => rule.companyId ?? []))] } }, select: { id: true, email: true } }) as Promise<{ id: string; email: string | null }[]>,
  ])
  const emailOf = new Map(companies.map((company) => [company.id, company.email]))
  const logo = publicLogoPath(orgId, invoiceSettings)
  const logoUrl = logo && appBaseUrl() ? `${appBaseUrl()}${logo}` : undefined
  const write = async ({ rule, before, after }: Extract<Written, { ok: true }>) => {
    const to = rule.recipientEmail?.trim() || (rule.companyId ? emailOf.get(rule.companyId)?.trim() : "") || ""
    if (!to) { outcome.noEmail += 1; return }
    if (outcome.nowhere) return
    try {
      const letter = priceLetter({ company: road.fromName, what: rule.title, from, before, after, currency: codeOf(rule, own) }, settings.language, { color: invoiceSettings.accentColor, logoUrl })
      if (await mailInvoice(orgId, road, { to, subject: letter.subject, html: letter.html, contactId: rule.contactId ?? undefined }) === "nowhere") { outcome.nowhere = true; return }
      outcome.told += 1
      // Only on the change it was about: a price taken back or written anew meanwhile was not in this letter.
      await prisma.$executeRaw`UPDATE "recurring_invoices" SET "nextPrices" = jsonb_set("nextPrices", '{told}', ${JSON.stringify({ at: new Date().toISOString(), to })}::jsonb) WHERE "id" = ${rule.id} AND "organizationId" = ${orgId} AND "nextPrices"->>'from' = ${from}`
    } catch (error) {
      if (!(error instanceof InvoiceMailRefusedError)) console.error("[recurring-invoices] the price letter failed", error instanceof Error ? error.name : typeof error)
      outcome.failed += 1
    }
  }
  for (let at = 0; at < written.length; at += LETTERS_AT_ONCE) await Promise.all(written.slice(at, at + LETTERS_AT_ONCE).map(write))
  return outcome
}
