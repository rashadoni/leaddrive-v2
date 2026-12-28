/** «Xərclərə nəzər» in the database (rules — expenses.ts): a year of the bank's outgoing lines, and what was answered. */
import { logAudit, prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { organizationToday } from "@/lib/finance/today"
import { booksMoney } from "@/lib/invoices/books-link"
import { checkExpenses, type ExpenseCheck, type ExpenseFinding, type SpentLine } from "./expenses"

const MONTHS = 12
const LINES_MAX = 20_000
const day = (date: Date) => date.toISOString().slice(0, 10)

export type ExpenseAnswerWord = "act" | "fine"
export interface ExpensePage {
  findings: (ExpenseFinding & { answer: ExpenseAnswerWord | null })[]
  regular: ExpenseCheck["regular"]
  /** Is there any statement at all: with none there is nothing to look at. */
  read: boolean
}

export async function loadExpenses(orgId: string, now = new Date()): Promise<ExpensePage> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const { today } = organizationToday(org?.settings, now)
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - MONTHS, 1))
  const [lines, answers, any, books] = await Promise.all([
    prisma.bankStatementLine.findMany({
      where: { organizationId: orgId, direction: "out", bookedAt: { gte: from } }, orderBy: { bookedAt: "desc" }, take: LINES_MAX,
      select: { id: true, bookedAt: true, amount: true, currency: true, counterpartyName: true, counterpartyTaxId: true, counterpartyAccount: true, purpose: true, category: true, paymentOrderId: true, billPayment: { select: { billId: true } }, parts: { select: { billPayment: { select: { billId: true } } } } },
    }) as Promise<{ id: string; bookedAt: Date; amount: unknown; currency: string; counterpartyName: string | null; counterpartyTaxId: string | null; counterpartyAccount: string | null; purpose: string | null; category: string | null; paymentOrderId: string | null; billPayment: { billId: string } | null; parts: { billPayment: { billId: string } | null }[] }[]>,
    prisma.expenseAnswer.findMany({ where: { organizationId: orgId }, select: { key: true, answer: true } }) as Promise<{ key: string; answer: string }[]>,
    prisma.bankStatement.findFirst({ where: { organizationId: orgId }, select: { id: true } }),
    booksMoney(orgId, { gte: from, lte: now }),
  ])
  const spent = lines.map((line): SpentLine => {
    // Answered in «Бухгалтерия»: what it was is said there.
    const move = books.lines.get(line.id)
    // One transfer for several bills is a payment by documents as well: by these very ones.
    const bills = [line.billPayment, ...line.parts.map((part) => part.billPayment)].flatMap((payment) => payment?.billId ?? []).sort()
    return {
      id: line.id, on: day(line.bookedAt), amount: decimalToNumber(line.amount), currency: line.currency, name: line.counterpartyName, taxId: line.counterpartyTaxId, account: line.counterpartyAccount, purpose: line.purpose,
      document: bills.length > 0 ? `bill:${bills.join(",")}` : line.paymentOrderId ? `order:${line.paymentOrderId}` : null,
      told: !!move && move.category !== "bank:expense", category: move ? (move.transfer ? "transfer" : move.category?.replace(/^bank:/, "") ?? null) : line.category,
    }
  })
  const { findings, regular } = checkExpenses(spent, day(today))
  const said = new Map(answers.map((row) => [row.key, row.answer as ExpenseAnswerWord]))
  return { findings: findings.map((one) => ({ ...one, answer: said.get(one.key) ?? null })), regular, read: !!any }
}

/** null takes the answer back. False — the program points at no such expense. */
export async function answerExpense(orgId: string, userId: string | null, key: string, answer: ExpenseAnswerWord | null, now = new Date()): Promise<boolean> {
  const finding = (await loadExpenses(orgId, now)).findings.find((one) => one.key === key)
  if (!finding) return false
  if (answer === null) await prisma.expenseAnswer.deleteMany({ where: { organizationId: orgId, key } })
  else {
    const data = { answer, answeredBy: userId, answeredAt: now }
    await prisma.expenseAnswer.upsert({ where: { organizationId_key: { organizationId: orgId, key } }, create: { organizationId: orgId, key, ...data }, update: data })
  }
  await logAudit(orgId, "update", "expense_answer", key.slice(0, 190), finding.name, { oldValue: { answer: finding.answer }, newValue: { answer }, userId: userId ?? undefined })
  return true
}

/** Those nobody has answered yet, for Monday's letter. */
export const expensesToLook = async (orgId: string, now = new Date()): Promise<ExpenseFinding[]> => (await loadExpenses(orgId, now)).findings.filter((one) => !one.answer)
