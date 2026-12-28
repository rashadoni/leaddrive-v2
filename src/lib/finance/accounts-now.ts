/**
 * What is on the company's accounts and in its cash desk now — one reading for «Biz ödəyirik», «Bank», the panel and the
 * overview, so that no two screens name a different sum for the same account.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { cents } from "@/lib/finance/open-items"
import { booksMoney, deskOfBooks } from "@/lib/invoices/books-link"
import type { PayAccount } from "@/lib/finance/pay/board"

/** `closing`: what the newest statement itself said, before what was written down after it. */
export interface AccountNow extends PayAccount { closing: number | null }

const dayOf = (date: Date) => date.toISOString().slice(0, 10)

/**
 * What is on each account now: its newest statement's closing balance, less what was written down as paid after that day
 * and is in no statement yet, plus what came in the same way. A payment that names its account is held against that
 * account's own day; one that names none — against the newest statement of its currency. What the books paid and
 * received after that day counts the same way, with the account they name.
 */
export async function loadAccountsNow(orgId: string): Promise<AccountNow[]> {
  const accounts: { id: string; accountName: string; currency: string; statements: { closingBalance: unknown; periodTo: Date | null; createdAt: Date }[] }[] = await prisma.bankAccount.findMany({
    where: { organizationId: orgId, isActive: true }, orderBy: [{ isDefault: "desc" }, { accountName: "asc" }],
    select: { id: true, accountName: true, currency: true, statements: { where: { closingBalance: { not: null } }, orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }], take: 1, select: { closingBalance: true, periodTo: true, createdAt: true } } },
  })
  const known = accounts.flatMap((account) => (account.statements[0] ? [{ id: account.id, currency: account.currency.toUpperCase(), day: account.statements[0].periodTo ?? account.statements[0].createdAt }] : []))
  const answer = accounts.map((account): AccountNow => ({
    id: account.id, name: account.accountName, currency: account.currency.toUpperCase(),
    amount: account.statements[0] ? decimalToNumber(account.statements[0].closingBalance) : null, closing: account.statements[0] ? decimalToNumber(account.statements[0].closingBalance) : null, on: account.statements[0] ? dayOf(account.statements[0].periodTo ?? account.statements[0].createdAt) : null,
  }))
  if (known.length === 0) return answer
  const oldest = known.reduce((day, one) => (one.day < day ? one.day : day), known[0].day)
  const after = { gt: oldest }
  const [paid, carried, received, books] = await Promise.all([
    prisma.billPayment.findMany({ where: { organizationId: orgId, paymentDate: after, bankLine: { is: null }, bankPart: { is: null }, paymentMethod: { not: "cash" } }, select: { amount: true, currency: true, paymentDate: true, bankAccountId: true } }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, status: "executed", billId: null, executedAt: after, bankLine: { is: null }, paymentMethod: { not: "cash" } }, select: { amount: true, currency: true, executedAt: true, bankAccountId: true } }),
    // One a document of the books wrote is that document below: it knows its account.
    prisma.invoicePayment.findMany({ where: { organizationId: orgId, paymentDate: after, bankLine: { is: null }, bankPart: { is: null }, erpDocumentId: null, paymentMethod: { not: "cash" } }, select: { amount: true, currency: true, paymentDate: true } }),
    booksMoney(orgId, { gte: oldest, lte: new Date("2100-01-01T00:00:00Z") }),
  ]) as [{ amount: unknown; currency: string; paymentDate: Date; bankAccountId: string | null }[], { amount: number; currency: string; executedAt: Date; bankAccountId: string | null }[], { amount: unknown; currency: string; paymentDate: Date }[]]
  const move = (amount: number, currency: string, at: Date, accountId: string | null) => {
    const inCurrency = known.filter((one) => one.currency === currency.toUpperCase())
    const target = inCurrency.find((one) => one.id === accountId) ?? (accountId ? undefined : inCurrency.reduce<(typeof known)[number] | undefined>((last, one) => (!last || one.day > last.day ? one : last), undefined))
    // The statement's own day is in the statement.
    if (!target || dayOf(at) <= dayOf(target.day)) return
    const account = answer.find((one) => one.id === target.id)!
    account.amount = cents(account.amount! + amount)
  }
  for (const row of paid) move(-decimalToNumber(row.amount), row.currency, row.paymentDate, row.bankAccountId)
  for (const row of carried) move(-row.amount, row.currency, row.executedAt, row.bankAccountId)
  for (const row of received) move(decimalToNumber(row.amount), row.currency, row.paymentDate, null)
  for (const one of books.alone) if (one.accountId) move(one.direction === "in" ? one.amount : -one.amount, "AZN", one.on, one.accountId)
  return answer
}

// ─── The cash desk ───────────────────────────────────────────────────────────

/**
 * Nobody sends a statement of a drawer: a person counts it and writes the sum, and the CRM adds what is written down as
 * paid in cash after that. One desk, in one currency, kept in the organization's settings.
 */
export interface CashDesk { amount: number; currency: string; at: string; by: string | null }

export function readCashDesk(settings: unknown): CashDesk | null {
  const desk = (settings as { cashDesk?: Record<string, unknown> } | null)?.cashDesk
  if (!desk || typeof desk.amount !== "number" || !Number.isFinite(desk.amount) || typeof desk.currency !== "string" || typeof desk.at !== "string" || Number.isNaN(Date.parse(desk.at))) return null
  return { amount: desk.amount, currency: desk.currency.toUpperCase(), at: desk.at, by: typeof desk.by === "string" ? desk.by : null }
}

/** `inBooks`: the cash desk is kept in «Бухгалтерия» — its own sum, and nobody counts it here. */
export interface CashNow { amount: number; currency: string; countedAt: string | null; counted: number | null; inBooks: boolean }

/** `countedOn`: the organization's day the desk was counted on. A payment of that day counts when it was written later. */
export async function loadCashNow(orgId: string, settings: unknown, countedOn: (at: Date) => Date): Promise<CashNow | null> {
  const books = await deskOfBooks(orgId)
  if (books) return { ...books, countedAt: null, counted: null, inBooks: true }
  const desk = readCashDesk(settings)
  if (!desk) return null
  const at = new Date(desk.at)
  const day = countedOn(at)
  const next = new Date(day.getTime() + 86_400_000)
  const later = (field: "paymentDate" | "executedAt") => ({ OR: [{ [field]: { gte: next } }, { [field]: { gte: day }, [field === "executedAt" ? "updatedAt" : "createdAt"]: { gt: at } }] })
  const cash = { organizationId: orgId, paymentMethod: "cash", currency: desk.currency }
  const [received, paid, carried] = await Promise.all([
    prisma.invoicePayment.findMany({ where: { ...cash, ...later("paymentDate") }, select: { amount: true } }),
    prisma.billPayment.findMany({ where: { ...cash, ...later("paymentDate") }, select: { amount: true } }),
    prisma.paymentOrder.findMany({ where: { ...cash, status: "executed", billId: null, ...later("executedAt") }, select: { amount: true } }),
  ]) as { amount: unknown }[][]
  const sum = (rows: { amount: unknown }[]) => rows.reduce((total, row) => total + decimalToNumber(row.amount), 0)
  return { amount: cents(desk.amount + sum(received) - sum(paid) - sum(carried)), currency: desk.currency, countedAt: desk.at, counted: desk.amount, inBooks: false }
}

export async function saveCashDesk(orgId: string, userId: string | null, amount: number, currency: string, now = new Date()): Promise<void> {
  const before = readCashDesk((await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings)
  const desk: CashDesk = { amount: cents(amount), currency: currency.toUpperCase(), at: now.toISOString(), by: userId }
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{cashDesk}', ${JSON.stringify(desk)}::jsonb) WHERE "id" = ${orgId}`
  await logAudit(orgId, "update", "organization", orgId, "cashDesk", { oldValue: before && { amount: before.amount, currency: before.currency }, newValue: { amount: desk.amount, currency: desk.currency }, userId: userId ?? undefined })
}
