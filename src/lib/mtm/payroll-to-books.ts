/**
 * An approved month of pay in the company's own «Mühasibat» (ERP card 047d, rules D-11.1–D-11.9; mock-up docs/mockups/payroll-to-accounting): one press writes
 * it, and opening the month again takes it back. The only door between the two sections: what crosses it is the sums of the units and the lines made of them —
 * no names and no salaries.
 *
 * The accounts are those the program's own document writes on (src/lib/erp/wages.ts), not the ones of the file for a foreign program.
 *
 * Who: whoever approves the month. Nothing of the books is shown here beyond where the month stands.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { ErpRefusal, listLegalEntities } from "@/lib/erp/legal-entity-store"
import { sameUnits, sumOfWages, WAGE_COSTS, WAGE_DEBTS, type WageMonthInput } from "@/lib/erp/wages"
import { takeWagesBack, wageEntryOf, writeWages } from "@/lib/erp/wages-store"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { groupOf, payrollBook, slipSums, unitKey, unknownUnits, type BookAccounts, type PayrollBooksSetting } from "@/lib/mtm/payroll-books"
import { readPayrollBooksSetting, slipsOf, textOf } from "@/lib/mtm/payroll-books-store"
import { lockApprovedRun, payMonthName, reopenPayroll, type ApprovedRun } from "@/lib/mtm/payroll-store"
import { organizationHasModule } from "@/lib/org-module-check"

const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(`MTM_ATTENDANCE_PAYROLL_${code}`, status) }
const text = (cents: number) => (cents / 100).toFixed(2)
/** The pay and the company's insurance of a unit stand on one account of costs, by two articles. */
const OWN_ACCOUNTS: BookAccounts = {
  salesPay: WAGE_COSTS.sales, salesInsurance: WAGE_COSTS.sales, makingPay: WAGE_COSTS.making, makingInsurance: WAGE_COSTS.making, officePay: WAGE_COSTS.office, officeInsurance: WAGE_COSTS.office,
  people: WAGE_DEBTS.people, incomeTax: WAGE_DEBTS.incomeTax, social: WAGE_DEBTS.socialCompany, unemploymentPeople: WAGE_DEBTS.unemploymentPeople, unemploymentCompany: WAGE_DEBTS.unemploymentCompany,
  medicalPeople: WAGE_DEBTS.medicalPeople, medicalCompany: WAGE_DEBTS.medicalCompany, writ: WAGE_DEBTS.writ, held: WAGE_DEBTS.held,
}
const monthText = (month: string) => `${payMonthName(month, "az").toLocaleLowerCase("az")} ${month.slice(0, 4)}`

/** The month as the books take it: every sum from the frozen slips. */
export function wagesOf(run: Pick<ApprovedRun, "month" | "slips">, setting: PayrollBooksSetting, legalEntityId: string): WageMonthInput {
  const slips = slipsOf(run)
  if (unknownUnits(slips, setting).length) return refuse("BOOKS_UNITS")
  // The books are kept in manats: pay agreed in another money is written by the accountant.
  if (slips.some((slip) => slip.currency !== "AZN")) return refuse("BOOKS_CURRENCY")
  const { lines, totals: [total] } = payrollBook(slips, { units: setting.units, accounts: OWN_ACCOUNTS }), own = slips.map((slip) => ({ unit: unitKey(slip.person.unit), sums: slipSums(slip) }))
  if (!total) return refuse("BOOKS_EMPTY")
  return {
    month: run.month, legalEntityId, people: slips.length, toPeople: text(total.people), toState: text(total.state), toOthers: text(total.held),
    units: [...new Set(own.map((one) => one.unit))].sort((a, b) => a.localeCompare(b, "az")).map((unit) => {
      const mine = own.filter((one) => one.unit === unit), sum = (count: (sums: (typeof own)[number]["sums"]) => number) => text(mine.reduce((all, one) => all + count(one.sums), 0))
      return { name: unit, kind: setting.units[unit], people: mine.length, pay: sum((one) => one.gross), company: sum((one) => one.socialCompany + one.unemploymentCompany + one.medicalCompany) }
    }).filter((unit) => sumOfWages([unit.pay, unit.company]) !== "0.00"),
    lines: lines.map((line) => {
      const group = groupOf(line.key)
      // «DSMF, işçidən»: the program keeps the worker's pension apart from the company's.
      return { debit: line.debit, credit: line.key === "socialPeople" ? WAGE_DEBTS.socialPeople : line.credit, amount: text(line.cents), content: textOf(line, monthText(run.month)).slice(0, 200), article: group === "PAY" ? "pay" as const : group === "EMPLOYER" ? "insurance" as const : null }
    }),
  }
}

export interface PayrollEntryView {
  /** The company keeps its books here and has an organization in them. */
  available: boolean
  entities: { id: string; name: string }[]
  written: boolean
  /** The work of a unit was named anew after the month was written: the entry still stands by the old answer. */
  changed: boolean
  /** Till which day the books may not be changed: the month cannot be opened again before the accountant opens it there. */
  closed: string | null
}
const approved = (actor: AttendanceReviewer, month: unknown, now: Date): Promise<ApprovedRun> => prisma.$transaction((tx: Prisma.TransactionClient) => lockApprovedRun(tx, actor, month, now), { timeout: 20_000 }) as Promise<ApprovedRun>
const who = (actor: AttendanceReviewer) => ({ userId: actor.userId, closes: false })

export async function readPayrollEntry(actor: AttendanceReviewer, month: unknown, now = new Date()): Promise<PayrollEntryView> {
  const run = await approved(actor, month, now), none = { available: false, entities: [], written: false, changed: false, closed: null }
  if (!(await organizationHasModule(actor.organizationId, "accounting"))) return none
  const entities = (await listLegalEntities(actor.organizationId)).map(({ id, name }) => ({ id, name })), entry = await wageEntryOf(actor.organizationId, run.month, who(actor))
  if (!entities.length) return none
  const setting = entry?.written ? await readPayrollBooksSetting(actor.organizationId) : null
  return { available: true, entities, written: entry?.written ?? false, changed: Boolean(entry && setting && !unknownUnits(slipsOf(run), setting).length && !sameUnits(entry.units, wagesOf(run, setting, entry.legalEntityId).units)), closed: entry?.closed ?? null }
}

export async function sendPayrollToBooks(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ ok: true }> {
  const { organizationId, userId } = actor, asked = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; legalEntityId?: unknown }
  const run = await approved(actor, asked.month, now)
  if (!(await organizationHasModule(organizationId, "accounting"))) return refuse("BOOKS_OFF", 403)
  const entities = await listLegalEntities(organizationId), stands = await wageEntryOf(organizationId, run.month, who(actor))
  // A month stands with one organization: written once, it stays there.
  const entity = stands?.written ? entities.find((one) => one.id === stands.legalEntityId) : asked.legalEntityId ? entities.find((one) => one.id === asked.legalEntityId) : entities.length === 1 ? entities[0] : undefined
  if (!entity) return refuse("BOOKS_ENTITY", 400)
  try {
    await writeWages(organizationId, userId, wagesOf(run, await readPayrollBooksSetting(organizationId), entity.id), `Əmək haqqı, ${monthText(run.month)}`)
  } catch (error) {
    if (error instanceof ErpRefusal) return refuse(error.code === "PERIOD_CLOSED" ? "BOOKS_CLOSED" : "BOOKS_REFUSED")
    throw error
  }
  // Opened again while it was being written: the entry does not outlive the month.
  const still: { approvedAt: Date | null } | null = await prisma.mtmPayrollRun.findFirst({ where: { organizationId, id: run.id }, select: { approvedAt: true } })
  if (!still?.approvedAt) { await takeWagesBack(organizationId, userId, run.month); return refuse("NOT_APPROVED") }
  return { ok: true }
}

/** The month opened again leaves the books as well. A month the accountant has closed stays: it is opened there first. */
export async function reopenPayrollEverywhere(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ ok: true }> {
  const asked = (raw && typeof raw === "object" ? raw : {}) as { month?: unknown; kind?: unknown }, month = typeof asked.month === "string" ? asked.month : "", whole = asked.kind !== "advance" && /^\d{4}-\d{2}$/.test(month)
  const entry = whole ? await wageEntryOf(actor.organizationId, month, who(actor)) : null
  if (entry?.written && entry.closed) return refuse("BOOKS_CLOSED")
  const done = await reopenPayroll(actor, raw, now)
  if (entry?.written) await takeWagesBack(actor.organizationId, actor.userId, month)
  return done
}
