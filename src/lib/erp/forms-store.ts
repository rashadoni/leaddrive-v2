/**
 * The balance sheet and the profit report in the database (ERP card 047o; rules D-16.1–D-16.8): one reading of the ledger for each year, what a person has written of the
 * time before the books, the capital put in by an «Операция», and what is still to be done before the report is given to anybody.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { readChart } from "@/lib/erp/chart-store"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { inTransaction } from "@/lib/erp/document-writes"
import { FIRST_DAY, readAccountSums, readSums } from "@/lib/erp/entries-store"
import {
  addSums, balanceOf, bothSides, capitalLines, isSupplierAccount, natureOf, nothing, profitOf, standings, typedProfit, unevenBy, BALANCE_LINES, NATURE_LINES, PROFIT_LINES, REFUND_LINE,
  type AccountPiece, type Balance, type FormsAction, type FormStep, type FormsView, type Pair, type Prepaid, type Sums, type TypedYear,
} from "@/lib/erp/forms"
import { ErpRefusal, readLegalEntity, readPrintSigners } from "@/lib/erp/legal-entity-store"
import { writeOperation } from "@/lib/erp/operations-store"
import { booksBegin, profitToRepeat, readProfitSettings } from "@/lib/erp/profit-store"
import { lastDayOf } from "@/lib/erp/vat-offset"

const LINES = { balance: BALANCE_LINES, profit: PROFIT_LINES as readonly string[], nature: NATURE_LINES as readonly string[] } as const
type Form = keyof typeof LINES
const units = (text: string) => toUnits(text, SCALE.money)
const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)

/** Whom an account of settlements is kept by. */
const PARTIES: readonly string[] = ["counterparties", "employees"]
/** What stands on accounts of settlements with each party and by each contract at the end of a day. */
async function readPieces(orgId: string, legalEntityId: string, day: string, codes: string[], names: Map<string, string>): Promise<AccountPiece[]> {
  const known = new Set(codes), rows = await readSums(orgId, { start: FIRST_DAY, to: day, legalEntityId, codes })
  return rows.flatMap((row) => ([[row.debit, row.amount], [row.credit, fromUnits(-units(row.amount), SCALE.money)]] as const).flatMap(([side, sum]) => {
    if (!side.code || !known.has(side.code)) return []
    const of = (kinds: readonly string[]) => { const about = side.about.find((one) => kinds.includes(one.kind)); const key = about?.id ?? about?.text ?? ""; if (about?.text) names.set(key, about.text); return key }
    return [{ code: side.code, party: of(PARTIES), contract: of(["contracts"]), sum }]
  }))
}

/** Whose money is asked back on a day, by supplier and contract. */
async function readRefunds(orgId: string, legalEntityId: string, day: string): Promise<Set<string>> {
  const on = new Date(`${day}T00:00:00.000Z`)
  const rows: { counterpartyId: string; contractId: string }[] = await prisma.erpRefundDue.findMany({ where: { organizationId: orgId, legalEntityId, since: { lte: on }, OR: [{ until: null }, { until: { gt: on } }] }, select: { counterpartyId: true, contractId: true } })
  return new Set(rows.map((row) => `${row.counterpartyId}|${row.contractId}`))
}

async function readBalance(orgId: string, legalEntityId: string, day: string): Promise<Balance & { prepaid: Prepaid[] }> {
  const [chart, sums] = [await readChart(orgId), await readAccountSums(orgId, { start: FIRST_DAY, to: day, legalEntityId })]
  const accounts = new Map(chart.map((one) => [one.code, one]))
  const moved = new Set(sums.map((one) => one.code)), settling = chart.filter((one) => moved.has(one.code) && one.subkonto.some(({ kind }) => PARTIES.includes(kind))).map((one) => one.code)
  const names = new Map<string, string>(), refunds = await readRefunds(orgId, legalEntityId, day)
  const stands = settling.length ? standings(await readPieces(orgId, legalEntityId, day, settling, names)) : []
  const held = stands.filter((one) => isSupplierAccount(one.code) && one.party !== "" && units(one.sum) > 0n), asked = (one: AccountPiece) => refunds.has(`${one.party}|${one.contract}`)
  const back = held.filter(asked), sides = bothSides(stands.filter((one) => !back.includes(one)))
  // An account that has nothing but what is asked back is told by its sides too, not by its whole.
  for (const { code } of back) if (!sides.has(code)) sides.set(code, { owed: "0", owing: "0" })
  const prepaid = new Map<string, Prepaid>()
  for (const one of held) {
    const key = `${one.party}|${one.contract}`, stood = prepaid.get(key)
    prepaid.set(key, { counterpartyId: one.party, contractId: one.contract, name: names.get(one.party) ?? "", contract: names.get(one.contract) ?? "", refund: asked(one), sum: fromUnits(units(one.sum) + units(stood?.sum ?? "0"), SCALE.money) })
  }
  const stand = sums.flatMap((one) => {
    const own = { code: one.code, name: accounts.get(one.code)?.name ?? "", kind: accounts.get(one.code)?.kind ?? null }, both = sides.get(one.code)
    const parts = both ? [both.owed, both.owing] : [fromUnits(units(one.opening) + units(one.debit) - units(one.credit), SCALE.money)]
    return [...parts.map((sum) => ({ ...own, sum })), ...back.filter((piece) => piece.code === one.code).map(({ sum }) => ({ ...own, sum, line: REFUND_LINE }))]
  })
  // The names of the three-digit accounts go with them: a part of a line is told by its account.
  const here = new Set(stand.map((one) => one.code))
  const balance = balanceOf([...stand, ...chart.filter((one) => /^\d{3}$/.test(one.code) && !here.has(one.code)).map((one) => ({ code: one.code, name: one.name, kind: one.kind, sum: "0" }))])
  return { ...balance, prepaid: [...prepaid.values()].sort((a, b) => Number(b.sum) - Number(a.sum)) }
}

/** The turnovers of income, expense and of what is made, by the two accounts of an entry. */
const readPairs = async (orgId: string, legalEntityId: string, from: string, to: string): Promise<Pair[]> => (await prisma.$queryRaw`
  SELECT l."debit", l."credit", SUM(l."amount")::text AS "amount" FROM acc_ledger(${orgId}, ${from}::date, ${to}::date) l
   WHERE l."legalEntityId" = ${legalEntityId} AND l."debit" IS NOT NULL AND l."credit" IS NOT NULL AND (l."debit" ~ '^([6-9]|20[24])' OR l."credit" ~ '^([6-9]|20[24])')
   GROUP BY 1, 2 HAVING SUM(l."amount") <> 0`) as Pair[]

async function readTyped(orgId: string, legalEntityId: string, year: number): Promise<TypedYear | null> {
  const rows: { form: Form; line: string; amount: unknown }[] = await prisma.erpFormFigure.findMany({ where: { organizationId: orgId, legalEntityId, year }, select: { form: true, line: true, amount: true } })
  const of = (form: Form): Sums | null => { const own = rows.filter((row) => row.form === form); return own.length ? Object.fromEntries(own.map((row) => [row.line, money(row.amount)])) : null }
  return rows.length ? { balance: of("balance"), profit: of("profit"), nature: of("nature") } : null
}

/** The day the helper account got its first entry: the day the balances stand on; null — the books began from nothing. */
async function openingDay(orgId: string, legalEntityId: string, to: string): Promise<string | null> {
  const [row] = (await prisma.$queryRaw`
    SELECT to_char(MIN(l."date"), 'YYYY-MM-DD') AS "day" FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${to}::date) l WHERE l."legalEntityId" = ${legalEntityId} AND (l."debit" = '000' OR l."credit" = '000')`) as { day: string | null }[]
  return row?.day ?? null
}
/** The capital has been named once: what stands on «000» after it is a mistake to be found, not more capital. */
async function capitalNamed(orgId: string, legalEntityId: string, to: string): Promise<boolean> {
  const [row] = (await prisma.$queryRaw`
    SELECT COALESCE(SUM(CASE WHEN l."credit" LIKE '3%' THEN l."amount" WHEN l."debit" LIKE '3%' THEN -l."amount" END), 0) <> 0 AS "named"
      FROM acc_ledger(${orgId}, ${FIRST_DAY}::date, ${to}::date) l WHERE l."legalEntityId" = ${legalEntityId} AND (l."debit" = '000' AND l."credit" LIKE '3%' OR l."credit" = '000' AND l."debit" LIKE '3%')`) as { named: boolean }[]
  return row.named
}
/** Documents of the organization that no account was found for: they stand in no line. */
async function waitingDocuments(orgId: string, legalEntityId: string, to: string): Promise<number> {
  const [row] = (await prisma.$queryRaw`
    SELECT COUNT(DISTINCT r."documentId")::int AS "count" FROM acc_reflection(${orgId}, ${FIRST_DAY}::date, ${to}::date) r WHERE r."legalEntityId" = ${legalEntityId} AND (r."debit" IS NULL OR r."credit" IS NULL)`) as { count: number }[]
  return row.count
}
async function closingOf(orgId: string, legalEntityId: string, month: string): Promise<FormsView["closing"]> {
  const settings = await readProfitSettings(prisma, orgId, legalEntityId)
  if (!settings || month < settings.from) return "uncounted"
  const done: { month: Date }[] = await prisma.erpMonthOperation.findMany({ where: { organizationId: orgId, legalEntityId, operation: "profit", state: { not: "cancelled" } }, select: { month: true } })
  const months = done.map((one) => one.month.toISOString().slice(0, 7))
  if (!months.includes(month)) return "open"
  return (await profitToRepeat(prisma, orgId, legalEntityId, months)).size ? "repeat" : "done"
}

export async function readForms(orgId: string, legalEntityId: string, month: string): Promise<FormsView> {
  const found = await readLegalEntity(orgId, legalEntityId)
  if (!found) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  const day = lastDayOf(month), year = Number(month.slice(0, 4)), whole = month.endsWith("-12"), lastDay = `${year - 1}-12-31`
  const card: { activity: string; ownership: string; email: string } = await prisma.erpLegalEntity.findFirstOrThrow({ where: { organizationId: orgId, id: legalEntityId }, select: { activity: true, ownership: true, email: true } })
  // The first reading makes sure of the chart and of the rules of accounts; the others lean on them.
  const now = await readBalance(orgId, legalEntityId, day)
  const [begins, opened, signers, typedBefore, typedEarlier, pairs, closing, waiting, named] = await Promise.all([
    booksBegin(orgId, legalEntityId), openingDay(orgId, legalEntityId, day), readPrintSigners(orgId, legalEntityId, day), readTyped(orgId, legalEntityId, year - 1), readTyped(orgId, legalEntityId, year),
    readPairs(orgId, legalEntityId, `${year}-01-01`, day), closingOf(orgId, legalEntityId, month), waitingDocuments(orgId, legalEntityId, day), capitalNamed(orgId, legalEntityId, day),
  ])
  const own = {
    balance: begins !== null && (begins <= `${year - 1}-12` || (opened !== null && opened <= lastDay)),
    profit: begins !== null && begins <= `${year - 1}-01`, thisYear: begins === null || begins <= `${year}-01`,
  }
  const partly = begins !== null && begins <= `${year - 1}-12`
  const [balanceBefore, pairsBefore] = [own.balance ? await readBalance(orgId, legalEntityId, lastDay) : null, partly ? await readPairs(orgId, legalEntityId, `${year - 1}-01-01`, lastDayOf(`${year - 1}${month.slice(4)}`)) : []]
  const counted = profitOf(pairs), earlier = own.thisYear ? null : typedEarlier
  // The part of last year before the books is known as a whole: beside a part of this year it says nothing.
  const said = whole ? typedBefore : null
  const profitBefore = own.profit ? profitOf(pairsBefore).lines : said?.profit ? addSums(profitOf(pairsBefore).lines, typedProfit(said.profit)) : null
  const natureBefore = own.profit ? natureOf(pairsBefore) : said?.nature ? addSums(natureOf(pairsBefore), said.nature) : null
  const names = new Map((await readChart(orgId)).map((one) => [one.code, one.name]))
  const { entity } = found
  const missing: Record<FormStep, boolean> = {
    month: closing !== "done", capital: !nothing(now.capital) && !named, before: (!own.balance && !typedBefore?.balance) || (whole && !own.profit && !typedBefore?.profit), earlier: !own.thisYear && !typedEarlier?.profit,
    details: !card.activity || !card.ownership || !entity.address || !entity.voen || !signers.director?.fullName || !signers.chief_accountant?.fullName, waiting: waiting > 0, stray: now.stray.length > 0, helper: !nothing(now.capital) && named,
  }
  return {
    legalEntityId, month, day, begins,
    head: { voen: entity.voen, name: entity.fullName || entity.name, activity: card.activity, ownership: card.ownership, address: entity.address, email: card.email, director: signers.director?.fullName ?? "", accountant: signers.chief_accountant?.fullName ?? "" },
    balance: { now: now.lines, before: balanceBefore?.lines ?? typedBefore?.balance ?? null },
    profit: { now: earlier?.profit ? addSums(counted.lines, typedProfit(earlier.profit)) : counted.lines, before: profitBefore },
    // The expenses of a part of a year are no answer for the whole of it.
    nature: { now: own.thisYear ? natureOf(pairs) : earlier?.nature ? addSums(natureOf(pairs), earlier.nature) : null, before: natureBefore },
    parts: { balance: now.parts, profit: Object.fromEntries(Object.entries(counted.parts).map(([line, parts]) => [line, parts.map((one) => ({ ...one, name: names.get(one.account) ?? "" }))])) },
    steps: begins === null ? [] : (Object.keys(missing) as FormStep[]).filter((step) => missing[step]),
    closing, prepaid: now.prepaid, capital: nothing(now.capital) || named || !opened ? null : { sum: now.capital, day: opened },
    helper: nothing(now.capital) || !named ? null : fromUnits(-units(now.capital), SCALE.money), waiting, stray: now.stray, typed: { before: typedBefore, earlier: typedEarlier }, own,
  }
}

async function keepFigures(orgId: string, by: { id: string; name: string }, legalEntityId: string, year: number, said: Partial<Record<Form, Sums>>): Promise<void> {
  const key = { organizationId: orgId, legalEntityId, year }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
  await inTransaction(async (tx: any) => {
    for (const [form, sums] of Object.entries(said) as [Form, Sums | undefined][]) {
      if (!sums) continue
      await tx.erpFormFigure.deleteMany({ where: { ...key, form } })
      // A line left empty is a nothing that was said: the year is known.
      await tx.erpFormFigure.createMany({ data: LINES[form].map((line) => ({ ...key, form, line, amount: sums[line] ?? "0", setById: by.id, setByName: by.name })) })
    }
  })
}

/** What a person says of the years before the books, of the head of the form and of the capital. */
export async function writeForms(orgId: string, by: { id: string; name: string }, asked: FormsAction): Promise<void> {
  const { legalEntityId } = asked
  if (asked.action === "details") {
    const { activity, ownership, email } = asked
    await prisma.erpLegalEntity.updateMany({ where: { organizationId: orgId, id: legalEntityId }, data: { activity, ownership, email } })
  } else {
    const view = await readForms(orgId, legalEntityId, asked.month), year = Number(asked.month.slice(0, 4))
    if (asked.action === "refund") {
      const { counterpartyId, contractId } = asked, of = { organizationId: orgId, legalEntityId, counterpartyId, contractId }, since = new Date(`${asked.month}-01T00:00:00.000Z`)
      const one = view.prepaid.find((held) => held.counterpartyId === counterpartyId && held.contractId === contractId)
      if (!one) throw new ErpRefusal("FORM_MOVED", 409)
      if (one.refund === asked.back) return
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
      await inTransaction(async (tx: any) => {
        await tx.erpRefundDue.deleteMany({ where: { ...of, since: asked.back ? { gte: since } : since } })
        if (asked.back) await tx.erpRefundDue.create({ data: { ...of, since, setById: by.id, setByName: by.name } })
        else await tx.erpRefundDue.updateMany({ where: { ...of, since: { lt: since }, OR: [{ until: null }, { until: { gt: since } }] }, data: { until: since } })
      })
    } else if (asked.action === "capital") {
      if (!view.capital || view.capital.sum !== money(asked.sum)) throw new ErpRefusal("FORM_MOVED", 409)
      await writeOperation(orgId, by.id, {
        legalEntityId, date: `${view.capital.day}T23:59:59`, content: "Kapitalın ilkin qalığı", comment: "", key: asked.key,
        lines: capitalLines(view.capital.sum, asked.nominal).map((line) => ({ ...line, content: line.credit === "301.09" ? "Nizamnamə kapitalı" : "Əvvəlki illərin mənfəəti (zərəri)", debitAbout: [], creditAbout: [] })),
      })
    } else if (asked.action === "earlier") {
      if (view.own.thisYear) throw new ErpRefusal("FORM_OWN", 409)
      await keepFigures(orgId, by, legalEntityId, year, { profit: asked.profit, nature: asked.nature })
    } else {
      if ((asked.balance && view.own.balance) || (asked.profit && view.own.profit) || (!asked.balance && !asked.profit)) throw new ErpRefusal("FORM_OWN", 409)
      const uneven = asked.balance ? unevenBy(asked.balance) : "0"
      if (!nothing(uneven)) throw new ErpRefusal("FORM_UNEVEN", 400, { by: uneven })
      await keepFigures(orgId, by, legalEntityId, year - 1, { balance: asked.balance, profit: asked.profit, nature: asked.nature })
    }
  }
  await logAudit(orgId, "update", "erp_forms", legalEntityId, asked.action, { newValue: asked, userId: by.id })
}
