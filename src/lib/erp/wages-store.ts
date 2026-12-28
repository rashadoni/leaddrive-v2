/**
 * Wages in the books (ERP card 047d, rules D-11.1–D-11.9): a month approved in «Кадры» stands here by one «Операция» of its last day. It is written by «Кадры»
 * and taken back by them when the month is opened again; by hand it is only read. What is still owed to people and to the State is read from the accounts, so a
 * payment of the bank lowers it whatever form it was written by.
 */
import { prisma } from "@/lib/prisma"
import { closedFor } from "@/lib/erp/change-ban-store"
import { ErpRefusal, listLegalEntities } from "@/lib/erp/legal-entity-store"
import { OPERATION_KIND } from "@/lib/erp/documents"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { markOperation, readBalances, readOperation, writeOperation, type OperationLine } from "@/lib/erp/operations-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { leftOf, sameUnits, STATE_ACCOUNTS, sumOfWages, WAGE_COST_ITEMS, WAGE_DEBTS, wageDay, wageProblem, type WageArticle, type WageMonthInput, type WageUnit } from "@/lib/erp/wages"

const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)
const first = (month: string) => new Date(`${month}-01T00:00:00.000Z`)
interface Row { month: Date; legalEntityId: string; documentId: string; people: number; expense: unknown; toPeople: unknown; toState: unknown; toOthers: unknown; units: unknown; sentById: string; sentAt: Date; takenBackAt: Date | null }
export interface WageMonth {
  month: string; legalEntityId: string; legalEntityName: string; documentId: string; number: string; people: number
  expense: string; toPeople: string; toState: string; toOthers: string; /** What of it is still to be paid. */ peopleLeft: string; stateLeft: string; /** Income tax and each insurance by its own account: how much, and what of it is left. */ state: { account: string; sum: string; left: string }[]; units: WageUnit[]; sentByName: string; sentAt: string
}

/** «Əmək haqqı» and «Sığorta xərcləri»: the articles of the program; a person's own of that name is taken as it is. */
async function articles(orgId: string): Promise<Record<WageArticle, string>> {
  const both = Object.values(WAGE_COST_ITEMS)
  const own: { id: string; name: string }[] = await prisma.erpCostItem.findMany({ where: { organizationId: orgId, name: { in: both.map((one) => one.name) } }, select: { id: true, name: true } })
  const missing = both.filter((one) => !own.some((row) => row.name === one.name))
  if (missing.length) await prisma.erpCostItem.createMany({ data: missing.map((one) => ({ organizationId: orgId, id: one.id, name: one.name })), skipDuplicates: true })
  const idOf = (article: WageArticle) => own.find((row) => row.name === WAGE_COST_ITEMS[article].name)?.id ?? WAGE_COST_ITEMS[article].id
  return { pay: idOf("pay"), insurance: idOf("insurance") }
}

const rowOf = (orgId: string, month: string): Promise<Row | null> => prisma.erpWageMonth.findFirst({ where: { organizationId: orgId, month: first(month) } })

/** Where the month stands in the books: not there, there, or taken out of them; `closed` — till which day the books of that day may not be changed. */
export async function wageEntryOf(orgId: string, month: string, who: { userId: string; closes: boolean }): Promise<{ written: boolean; documentId: string; legalEntityId: string; units: WageUnit[]; closed: string | null } | null> {
  const row = await rowOf(orgId, month)
  if (!row) return null
  return { written: row.takenBackAt === null, documentId: row.documentId, legalEntityId: row.legalEntityId, units: row.units as WageUnit[], closed: await closedFor(orgId, { legalEntityId: row.legalEntityId, kind: OPERATION_KIND, date: `${wageDay(month)}T23:59:59` }, who) }
}

/** «Записать в бухгалтерию» (rules D-11.1–D-11.5). Pressed again, it answers the same entry; a unit said to do another work, or the month approved anew, and the same document takes the new lines. */
export async function writeWages(orgId: string, userId: string, input: WageMonthInput, content: string): Promise<{ documentId: string; number: string }> {
  const problem = wageProblem(input)
  if (problem) throw new ErpRefusal("WAGES_WRONG", 400, { problem })
  const before = await rowOf(orgId, input.month)
  if (before && before.takenBackAt === null && before.legalEntityId === input.legalEntityId && sameUnits(before.units as WageUnit[], input.units)) return { documentId: before.documentId, number: (await readOperation(orgId, before.documentId)).number }
  const article = await articles(orgId)
  const operation = {
    legalEntityId: input.legalEntityId, date: `${wageDay(input.month)}T23:59:59`, content, comment: "",
    lines: input.lines.map((line) => ({ debit: line.debit, credit: line.credit, amount: line.amount, content: line.content, debitAbout: line.article ? [{ kind: "costItems", id: article[line.article], text: "" }] : [], creditAbout: [] })),
  }
  let card
  if (before) {
    if (before.takenBackAt && (await readOperation(orgId, before.documentId)).state === "marked") await markOperation(orgId, userId, before.documentId, false, "wages")
    card = await writeOperation(orgId, userId, operation, before.documentId, "wages")
  } else card = await writeOperation(orgId, userId, { ...operation, key: `wages:${input.month}:${input.legalEntityId}`.slice(0, 100) }, undefined, "wages")
  const data = {
    legalEntityId: input.legalEntityId, documentId: card.id, people: input.people, expense: input.units.reduce((all, one) => all + Number(one.pay) + Number(one.company), 0).toFixed(2), toPeople: input.toPeople, toState: input.toState, toOthers: input.toOthers,
    units: input.units as object[], sentById: userId, sentAt: new Date(), takenBackAt: null,
  }
  await prisma.erpWageMonth.upsert({ where: { organizationId_month: { organizationId: orgId, month: first(input.month) } }, create: { organizationId: orgId, month: first(input.month), ...data }, update: data })
  return { documentId: card.id, number: card.number }
}

/** The month was opened again in «Кадры» (rule D-11.6): its entry leaves the books and waits for the new one. */
export async function takeWagesBack(orgId: string, userId: string, month: string): Promise<void> {
  const row = await rowOf(orgId, month)
  if (!row || row.takenBackAt) return
  await markOperation(orgId, userId, row.documentId, true, "wages")
  await prisma.erpWageMonth.updateMany({ where: { organizationId: orgId, month: first(month) }, data: { takenBackAt: new Date() } })
}

/** The months that stand in the books, the latest first, with what is still to be paid of each. */
export async function listWages(orgId: string, legalEntityId?: string): Promise<{ months: WageMonth[]; today: string }> {
  const today = (await organizationNow(orgId)).slice(0, 10)
  const rows: Row[] = await prisma.erpWageMonth.findMany({ where: { organizationId: orgId, takenBackAt: null, ...(legalEntityId ? { legalEntityId } : {}) }, orderBy: { month: "desc" }, take: 60 })
  if (!rows.length) return { months: [], today }
  const entities = new Map((await listLegalEntities(orgId)).map((one) => [one.id, one.name])), left = new Map<string, { people: string; state: WageMonth["state"] }>()
  const taxes: { documentId: string; credit: string; _sum: { amount: unknown } }[] = await prisma.erpOperationLine.groupBy({ by: ["documentId", "credit"], where: { organizationId: orgId, documentId: { in: rows.map((one) => one.documentId) }, credit: { in: [...STATE_ACCOUNTS] } }, _sum: { amount: true } })
  const taxOf = (documentId: string, account: string) => money(taxes.find((one) => one.documentId === documentId && one.credit === account)?._sum.amount)
  for (const entity of new Set(rows.map((one) => one.legalEntityId))) {
    const own = rows.filter((one) => one.legalEntityId === entity), stands = await readBalances(orgId, { legalEntityId: entity, day: today, codes: [WAGE_DEBTS.people, ...STATE_ACCOUNTS] })
    // Debit less credit: what is owed stands below zero.
    const owed = (code: string) => fromUnits(-toUnits(stands[code], SCALE.money), SCALE.money)
    const people = leftOf(owed(WAGE_DEBTS.people), own.map((one) => money(one.toPeople)))
    // Every tax by its own account: a payment of one does not close another.
    const state = STATE_ACCOUNTS.map((account) => ({ account, left: leftOf(owed(account), own.map((one) => taxOf(one.documentId, account))) }))
    own.forEach((one, index) => left.set(one.documentId, { people: people[index], state: state.map((tax) => ({ account: tax.account, sum: taxOf(one.documentId, tax.account), left: tax.left[index] })).filter((tax) => /[1-9]/.test(tax.sum)) }))
  }
  const [documents, people]: [{ id: string; number: string }[], { id: string; name: string | null }[]] = await Promise.all([
    prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.documentId) } }, select: { id: true, number: true } }),
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.map((one) => one.sentById))] } }, select: { id: true, name: true } }),
  ])
  return {
    today,
    months: rows.map((one) => ({
      month: one.month.toISOString().slice(0, 7), legalEntityId: one.legalEntityId, legalEntityName: entities.get(one.legalEntityId) ?? "", documentId: one.documentId, number: documents.find((row) => row.id === one.documentId)?.number ?? "", people: one.people,
      expense: money(one.expense), toPeople: money(one.toPeople), toState: money(one.toState), toOthers: money(one.toOthers), peopleLeft: left.get(one.documentId)!.people, stateLeft: sumOfWages(left.get(one.documentId)!.state.map((tax) => tax.left)), state: left.get(one.documentId)!.state, units: one.units as WageUnit[],
      sentByName: people.find((row) => row.id === one.sentById)?.name ?? "", sentAt: one.sentAt.toISOString(),
    })),
  }
}

/** One month with the lines of its entry. */
export async function readWages(orgId: string, month: string): Promise<{ wages: WageMonth; lines: OperationLine[]; today: string }> {
  const { months, today } = await listWages(orgId), wages = months.find((one) => one.month === month)
  if (!wages) throw new ErpRefusal("WAGES_NOT_FOUND", 404)
  return { wages, lines: (await readOperation(orgId, wages.documentId)).lines, today }
}
