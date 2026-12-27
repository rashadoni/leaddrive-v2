/**
 * «Hər ay»: a payment that comes every month — rent, the internet, a subscription (owner 2026-12-27, docs/mockups/we-pay).
 * A week before its day it stands in the list as a bill like any other: it is agreed to, paid and confirmed by the bank
 * the same way.
 *
 * **A day makes one bill**: the rule's row is held while the bill is written and its next day moves in the same
 * transaction; the pair (rule, day) is unique besides. A pause owes nothing: switched on again, it goes on from the
 * first day still ahead.
 */
import { Prisma, type Bill } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createBill, BillError } from "@/lib/finance/bill-store"
import { organizationToday } from "@/lib/finance/today"
import { invoiceTitle } from "@/lib/invoices/recurring-issue"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

const DAY_MS = 86_400_000
/** It is in the list this long before its day: time to agree and to pay. */
export const MONTHLY_AHEAD_DAYS = 7
/** After a stop of the job no more than this many months are caught up. */
const MONTHS_BACK = 3

/** The day in a month; a shorter month takes its last one. */
export function monthlyDay(year: number, month: number, dayOfMonth: number): Date {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(dayOfMonth, last)))
}

/** The rule's first day after `after`. */
export function nextMonthlyDay(dayOfMonth: number, after: Date): Date {
  const [year, month] = [after.getUTCFullYear(), after.getUTCMonth()]
  const same = monthlyDay(year, month, dayOfMonth)
  return same.getTime() > after.getTime() ? same : monthlyDay(year, month + 1, dayOfMonth)
}

const MONTHS = "yanvar|fevral|mart|aprel|may|iyun|iyul|avqust|sentyabr|oktyabr|noyabr|dekabr|январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь|january|february|march|april|june|july|august|september|october|november|december"
/** «Ofis kirayəsi, yanvar» repeats as «Ofis kirayəsi»: each bill gets the month of its own. */
export const withoutMonth = (title: string): string => title.replace(new RegExp(`[\\s,–—-]+(?:${MONTHS})(?:\\s+\\d{4})?\\s*$`, "iu"), "").trim() || title

export interface MonthlyInput { vendorId: string | null; vendorName: string; title: string; amount: string | number; currency: string; category?: string | null; dayOfMonth: number }

export interface MonthlyRow { id: string; companyId: string | null; name: string; title: string; amount: number; currency: string; dayOfMonth: number; isActive: boolean; nextOn: string; appearsOn: string }
type Stored = { id: string; organizationId: string; vendorId: string | null; vendorName: string; title: string; amount: unknown; currency: string; category: string | null; dayOfMonth: number; isActive: boolean; nextOn: Date; createdBy: string | null }

export const monthlyRow = (rule: Stored): MonthlyRow => ({
  id: rule.id, companyId: rule.vendorId, name: rule.vendorName, title: rule.title, amount: decimalToNumber(rule.amount), currency: rule.currency, dayOfMonth: rule.dayOfMonth, isActive: rule.isActive,
  nextOn: rule.nextOn.toISOString().slice(0, 10), appearsOn: new Date(rule.nextOn.getTime() - MONTHLY_AHEAD_DAYS * DAY_MS).toISOString().slice(0, 10),
})

export async function listMonthly(orgId: string): Promise<MonthlyRow[]> {
  const rules: Stored[] = await prisma.monthlyBill.findMany({ where: { organizationId: orgId }, orderBy: [{ isActive: "desc" }, { dayOfMonth: "asc" }, { createdAt: "asc" }] })
  return rules.map(monthlyRow)
}

/** Beside the bill it repeats: that one is the first, the rule goes on from the month after it. */
export async function startMonthly(tx: Prisma.TransactionClient, orgId: string, userId: string | null, bill: Bill, dayOfMonth: number, from: Date): Promise<void> {
  const rule = await tx.monthlyBill.create({
    data: {
      organizationId: orgId, vendorId: bill.vendorId, vendorName: bill.vendorName, title: withoutMonth(bill.title), amount: bill.totalAmount, currency: bill.currency, category: bill.category,
      dayOfMonth, nextOn: nextMonthlyDay(dayOfMonth, from), createdBy: userId,
    },
  })
  await tx.bill.update({ where: { id: bill.id }, data: { monthlyBillId: rule.id, monthlyOn: from } })
}

export async function changeMonthly(orgId: string, id: string, changes: Partial<Pick<MonthlyInput, "title" | "amount" | "dayOfMonth">> & { isActive?: boolean }, now = new Date()): Promise<MonthlyRow | null> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const { today } = organizationToday(org?.settings, now)
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "monthly_bills" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
    const rule = await tx.monthlyBill.findFirst({ where: { id, organizationId: orgId } })
    if (!rule) return null
    const dayOfMonth = changes.dayOfMonth ?? rule.dayOfMonth
    const isActive = changes.isActive ?? rule.isActive
    // The newest day a bill was already made for: the next one is after it, whatever the day became.
    const made = await tx.bill.findFirst({ where: { organizationId: orgId, monthlyBillId: id, monthlyOn: { not: null } }, orderBy: { monthlyOn: "desc" }, select: { monthlyOn: true } })
    const moved = dayOfMonth !== rule.dayOfMonth || (isActive && !rule.isActive)
    const yesterday = new Date(today.getTime() - DAY_MS)
    // The bill of this month may be made already: another day of the same month would make a second one.
    const after = made?.monthlyOn && made.monthlyOn.getTime() > yesterday.getTime() ? monthlyDay(made.monthlyOn.getUTCFullYear(), made.monthlyOn.getUTCMonth(), 31) : yesterday
    const next = await tx.monthlyBill.update({
      where: { id },
      data: { title: changes.title, amount: changes.amount === undefined ? undefined : new Prisma.Decimal(changes.amount), dayOfMonth, isActive, ...(moved ? { nextOn: nextMonthlyDay(dayOfMonth, after) } : {}) },
    })
    return monthlyRow(next)
  })
}

export const removeMonthly = async (orgId: string, id: string): Promise<boolean> => (await prisma.monthlyBill.deleteMany({ where: { id, organizationId: orgId } })).count === 1

class DayTaken extends Error {}

/** The bills whose day is within a week, made for every active rule of the organization. Run by the finance job and after a rule is changed. */
export async function issueMonthlyBills(orgId: string, now = new Date()): Promise<Bill[]> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const { today } = organizationToday(org?.settings, now)
  const until = new Date(today.getTime() + MONTHLY_AHEAD_DAYS * DAY_MS)
  const language = organizationLocale(org?.settings)
  const rules: Stored[] = await prisma.monthlyBill.findMany({ where: { organizationId: orgId, isActive: true, nextOn: { lte: until } }, orderBy: { nextOn: "asc" } })
  const made: Bill[] = []
  for (const rule of rules) {
    try {
      let on = rule.nextOn
      const oldest = monthlyDay(today.getUTCFullYear(), today.getUTCMonth() - MONTHS_BACK, rule.dayOfMonth)
      if (on < oldest) on = oldest
      let held = rule.nextOn
      while (on <= until) {
        const next = nextMonthlyDay(rule.dayOfMonth, on)
        made.push(await billOfDay(orgId, rule, { on, held, next }, language, today))
        ;[held, on] = [next, next]
      }
    } catch (error) {
      // Another run is writing this one, or its supplier's card is gone: the rest go on.
      if (!(error instanceof DayTaken)) console.error(`[monthly bills] rule ${rule.id} was not made:`, error)
    }
  }
  return made
}

async function billOfDay(orgId: string, rule: Stored, day: { on: Date; held: Date; next: Date }, language: string, today: Date): Promise<Bill> {
  const number = `${String(day.on.getUTCMonth() + 1).padStart(2, "0")}/${day.on.getUTCFullYear()}`
  for (let copy = 1; ; copy++) {
    try {
      return await createBill(orgId, rule.createdBy, {
        // Rent and parking of one landlord: a number belongs to its supplier once a year.
        billNumber: copy === 1 ? number : `${number}-${copy}`, vendorId: rule.vendorId, vendorName: rule.vendorName,
        title: invoiceTitle(`${rule.title}, {month}`, rule.title, day.on, 1, language), totalAmount: String(rule.amount), currency: rule.currency, category: rule.category,
        issueDate: today.toISOString(), dueDate: day.on.toISOString(), status: "pending",
      }, {
        before: async (tx) => {
          const moved = await tx.monthlyBill.updateMany({ where: { id: rule.id, organizationId: orgId, isActive: true, nextOn: day.held }, data: { nextOn: day.next } })
          if (moved.count !== 1) throw new DayTaken()
        },
        after: async (tx, bill) => { await tx.bill.update({ where: { id: bill.id }, data: { monthlyBillId: rule.id, monthlyOn: day.on } }) },
      })
    } catch (error) {
      if (error instanceof BillError && error.code === "NUMBER_TAKEN" && copy < 20) continue
      throw error
    }
  }
}
