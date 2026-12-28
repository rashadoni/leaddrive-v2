/**
 * Once a day, in the morning, an organization hears which bills and invoices went overdue and which are coming due
 * (owner 2026-12-13: «Да, делай»). Until that day the lists were sent by a route of the payment orders alone, which nothing
 * called, while the settings page offered them all the same.
 *
 * **One bill or invoice is told of once for each due date**, separately as «coming» and as «overdue». The mark is on
 * the row: the due date that was told of. Not the move to the `overdue` status: the Finance overview makes that move
 * too, when somebody opens it, and a notice tied to the nightly job's own move would miss every one of those. A due
 * date moved to another day is a new one, and is told of again.
 *
 * The mark is taken by one UPDATE … RETURNING before anything is sent, so of two runs at once the second waits for the
 * row and finds it taken. It is taken only where there is somewhere to send: an organization that turns a channel on
 * next week hears then what is overdue by then.
 *
 * Runs at the end of the finance job's pass over an organization (cron/finance-deadline-job, every six hours), under
 * its RLS bypass.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { readFinanceNotifSettings, type FinanceNotifCategory, type FinanceNotifSettings } from "@/lib/finance/notification-settings"
import { notifyOverdueBills, notifyOverdueInvoices, notifyUpcomingDeadlines } from "@/lib/finance/telegram-notify"
import type { FinanceDue } from "@/lib/notifications/crm-notice-text"
import { organizationToday } from "@/lib/finance/today"
import { loadFinanceTelegramTarget } from "@/lib/finance/telegram-target"
import { billsInBooks, stillOwed } from "@/lib/invoices/books-link"

/** Six hours, as long as the job's own step: whatever the zone and the season, exactly one run of the day falls in. */
const FIRST_HOUR = 8
const LAST_HOUR = 14
const DAY_MS = 86_400_000

/** Whether a notice of this category would reach anybody. */
function reachesSomebody(settings: FinanceNotifSettings, category: FinanceNotifCategory, telegram: boolean): boolean {
  if (!category.enabled) return false
  return category.channels.includes("inApp")
    || (category.channels.includes("email") && settings.recipientEmail !== "")
    || (category.channels.includes("telegram") && telegram)
}

type Told = "overdueToldFor" | "dueSoonToldFor"
type Window = { from?: Date; before: Date }

/**
 * Unpaid, and in somebody's hands: a draft is neither owed nor late. `overdue` is here for both notices — it comes on
 * the due day itself, so what says «passed» is the window, not the status.
 */
const OWED = {
  bills: ["pending", "partially_paid", "overdue"],
  invoices: ["sent", "viewed", "partially_paid", "overdue"],
}

/** A moment against a column kept as UTC without a zone: the production database's sessions are in Europe/Berlin. */
const utc = (moment: Date) => Prisma.sql`(${moment}::timestamptz AT TIME ZONE 'UTC')`

/** The ids of what is due in the window and not told of yet — from here on told. */
async function take(table: keyof typeof OWED, told: Told, orgId: string, { from, before }: Window, except: readonly string[] = []): Promise<string[]> {
  const mark = Prisma.raw(`"${told}"`)
  const rows = (await prisma.$queryRaw`
    UPDATE ${Prisma.raw(`"${table}"`)} SET ${mark} = "dueDate"
    WHERE "organizationId" = ${orgId} AND "status" IN (${Prisma.join(OWED[table])}) AND "balanceDue" > 0
      ${table === "bills" ? Prisma.sql`AND "refusedAt" IS NULL` : Prisma.empty}
      AND "dueDate" < ${utc(before)} ${from ? Prisma.sql`AND "dueDate" >= ${utc(from)}` : Prisma.empty}
      AND ${mark} IS DISTINCT FROM "dueDate" ${except.length > 0 ? Prisma.sql`AND "id" NOT IN (${Prisma.join([...except])})` : Prisma.empty}
    RETURNING "id"`) as Array<{ id: string }>
  return rows.map((row) => row.id)
}

async function takeBills(told: Told, orgId: string, window: Window): Promise<FinanceDue[]> {
  // One paid in «Бухгалтерия» is owed no more, whatever its own row says (lib/invoices/books-link.ts).
  const books = await billsInBooks(orgId)
  const ids = await take("bills", told, orgId, window, [...books].flatMap(([id, one]) => (one.left <= 0 ? [id] : [])))
  if (ids.length === 0) return []
  const bills: Array<{ id: string; billNumber: string; vendorName: string; balanceDue: unknown; currency: string; dueDate: Date }> = await prisma.bill.findMany({
    where: { organizationId: orgId, id: { in: ids } },
    select: { id: true, billNumber: true, vendorName: true, balanceDue: true, currency: true, dueDate: true },
    orderBy: [{ dueDate: "asc" }, { billNumber: "asc" }],
  })
  return bills.map((bill) => ({ number: bill.billNumber, party: bill.vendorName, amount: stillOwed(decimalToNumber(bill.balanceDue), books.get(bill.id)), currency: bill.currency, dueDate: bill.dueDate }))
}

async function takeInvoices(told: Told, orgId: string, window: Window): Promise<FinanceDue[]> {
  const ids = await take("invoices", told, orgId, window)
  if (ids.length === 0) return []
  const invoices: Array<{
    invoiceNumber: string; balanceDue: unknown; currency: string; dueDate: Date
    recipientName: string | null; company: { name: string } | null; contact: { fullName: string } | null
  }> = await prisma.invoice.findMany({
    where: { organizationId: orgId, id: { in: ids } },
    select: {
      invoiceNumber: true, balanceDue: true, currency: true, dueDate: true,
      recipientName: true, company: { select: { name: true } }, contact: { select: { fullName: true } },
    },
    orderBy: [{ dueDate: "asc" }, { invoiceNumber: "asc" }],
  })
  return invoices.map((invoice) => ({
    number: invoice.invoiceNumber,
    party: invoice.company?.name || invoice.recipientName || invoice.contact?.fullName || "",
    amount: decimalToNumber(invoice.balanceDue),
    currency: invoice.currency,
    dueDate: invoice.dueDate,
  }))
}

/** How many bills and invoices this organization was told of now. */
export interface DueNoticesTold { overdue: number; dueSoon: number }

export async function sendDueNotices(org: { id: string; settings: unknown }, now: Date): Promise<DueNoticesTold> {
  const { today, hour } = organizationToday(org.settings, now)
  const told: DueNoticesTold = { overdue: 0, dueSoon: 0 }
  if (hour < FIRST_HOUR || hour >= LAST_HOUR) return told

  const settings = readFinanceNotifSettings(org.settings)
  const telegram = (await loadFinanceTelegramTarget(org.id, settings)) !== null

  if (reachesSomebody(settings, settings.overdue, telegram)) {
    const bills = await takeBills("overdueToldFor", org.id, { before: today })
    const invoices = await takeInvoices("overdueToldFor", org.id, { before: today })
    await notifyOverdueBills(bills, org.id)
    await notifyOverdueInvoices(invoices, org.id)
    told.overdue = bills.length + invoices.length
  }

  if (reachesSomebody(settings, settings.advance, telegram)) {
    const days = settings.advance.daysBeforeDeadline
    const window = { from: today, before: new Date(today.getTime() + (days + 1) * DAY_MS) }
    const bills = await takeBills("dueSoonToldFor", org.id, window)
    const invoices = await takeInvoices("dueSoonToldFor", org.id, window)
    await notifyUpcomingDeadlines(bills, invoices, days, org.id)
    told.dueSoon = bills.length + invoices.length
  }

  return told
}
