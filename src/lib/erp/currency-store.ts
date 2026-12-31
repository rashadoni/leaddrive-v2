/**
 * Payments from a currency account and currency bought or sold (ERP card 047j; rules D-13.4–D-13.9), and the page «Валюта». They are ordinary documents of the bank —
 * «Списание с расчётного счета» — with a currency and a rate of their own; the operations of manats stay in payments-store.ts.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { bankAccountLabel, BOOKS_CURRENCY, shortAccount, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { readCashFlowItems, suppliedItemId } from "@/lib/erp/cash-flow-items-store"
import { readContracts } from "@/lib/erp/contracts-store"
import {
  added, currencyPaymentProblem, inManats, isExchange, isForeign, isZero, RATE_SCALE, USUAL_CURRENCIES,
  type CurrencyBoard, type CurrencyDebt, type CurrencyMove, type CurrencyOperation, type CurrencyPaymentCard, type CurrencyPaymentInput, type CurrencyPlace, type RateRow,
} from "@/lib/erp/currency"
import { exchanged, heldDebts, heldMoney, moneyMoved, supplierPaid, together, type HeldDebt, type HeldMoney } from "@/lib/erp/currency-books"
import { rateFor, rateOn } from "@/lib/erp/currency-rates-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { factOf, NO_MONEY, type MoneyLines } from "@/lib/erp/money-books"
import { SETTLEMENT_KIND } from "@/lib/erp/documents"
import { cashItemOf } from "@/lib/erp/money-documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import { COUNTER_ACCOUNT, repayByLine, type RepayWay, type Standing } from "@/lib/erp/payments"
import { bringBookTo, lockDebts } from "@/lib/erp/posting-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const KIND = "bank_out" as const
const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)
const rateText = (value: unknown) => fromUnits(toUnits(String(value ?? "1"), RATE_SCALE), RATE_SCALE)
const ENDLESS = { id: "", date: "9999-12-31T23:59:59", last: true } as const

/** What is open with a supplier in currency, for a payment to divide itself by (rule D-13.5). */
export const standingInCurrency = (debts: readonly HeldDebt[], currency: string): Standing => {
  const of = (kind: HeldDebt["debtKind"]) => debts.filter((one) => one.debtKind === kind && one.currency === currency && toUnits(one.currencyAmount, SCALE.money) > 0n)
    .map((one) => ({ documentId: one.documentId, contractId: one.contractId, date: one.date, left: money(one.currencyAmount) }))
  return { debts: of("debt"), advances: of("advance"), paid: [] }
}

interface Head {
  id: string; legalEntityId: string; date: Date; state: string; operation: CurrencyOperation; amount: unknown; counterpartyId: string | null; bankAccountId: string; otherBankAccountId: string | null
  cashFlowItemId: string | null; costAccount: string | null; currency: string; rate: unknown; currencyAmount: unknown; postingNo: number
}
interface LineRow { lineNo: number; contractId: string; currencyAmount: unknown; repay: string; settlementDocumentId: string | null }

/** «Провести» of a locked document in currency: what it says to the books by the rate it stands at. */
export async function postCurrencyLocked(tx: Tx, orgId: string, userId: string, id: string, now: string): Promise<number> {
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as Head
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const date = wallClock(head.date), place = { legalEntityId: head.legalEntityId, date }, at = { id, date }
  const rate = rateText(head.rate), { currency, operation } = head, cashFlowItemId = head.cashFlowItemId ?? "", currencyAmount = money(head.currencyAmount)
  // The money of an account is brought to the rate by one document at a time.
  const foreign = operation === "currency_buy" ? head.otherBankAccountId! : head.bankAccountId
  for (const account of [foreign, ...(operation === "own_transfer" ? [head.otherBankAccountId!] : [])].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_currency:${orgId}:${account}`}))`
  const held = async (account: string): Promise<HeldMoney | undefined> => (await heldMoney(tx, orgId, head.legalEntityId, at, account)).find((one) => one.currency === currency)
  let said: Partial<MoneyLines>
  let amount = money(head.amount)
  if (operation === "supplier_payment") {
    const counterpartyId = head.counterpartyId!
    await lockDebts(tx, orgId, [{ legalEntityId: head.legalEntityId, side: "supplier", counterpartyId }])
    const rows: LineRow[] = await tx.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" } })
    const debts = await heldDebts(tx, orgId, head.legalEntityId, at, { counterpartyId })
    const parts = repayByLine("supplier_payment", false, rows.map((row) => ({ contractId: row.contractId, amount: money(row.currencyAmount), repay: row.repay as RepayWay, settlementDocumentId: row.settlementDocumentId })), standingInCurrency(debts, currency))
    const { sum, ...lines } = supplierPaid(place, id, { counterpartyId, bankAccountId: foreign, currency, cashFlowItemId }, parts, { debts, money: await held(foreign) }, rate)
    said = lines
    amount = sum
  } else if (isExchange(operation)) {
    const buys = operation === "currency_buy"
    said = exchanged(place, { buys, manatAccountId: buys ? head.bankAccountId : head.otherBankAccountId!, currencyAccountId: foreign, currency, currencyAmount, manats: amount, cashFlowItemId }, await held(foreign), rate)
  } else if (operation === "own_transfer") {
    const other = head.otherBankAccountId!, there = await held(other)
    said = together([
      moneyMoved(place, await held(foreign), { bankAccountId: foreign, currency, direction: "out", currencyAmount, amount }, rate),
      moneyMoved(place, there, { bankAccountId: other, currency, direction: "in", currencyAmount, amount }, rate),
      { facts: [factOf({ ...place, kind: "transfer.money", itemId: "", amount, placeId: foreign, otherPlaceId: other, cashFlowItemId, currency, currencyAmount })] },
    ])
  } else {
    said = together([
      moneyMoved(place, await held(foreign), { bankAccountId: foreign, currency, direction: "out", currencyAmount, amount }, rate),
      { facts: [factOf({ ...place, kind: "payment.expense", itemId: "", amount, placeId: foreign, account: head.costAccount ?? COUNTER_ACCOUNT.bank_fee!, cashFlowItemId, currency, currencyAmount })] },
    ])
  }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date }, [], now, { ...NO_MONEY, ...said })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, amount, updatedAt: new Date() } })
  return postingNo
}

// Writing

async function checked(orgId: string, input: CurrencyPaymentInput) {
  const problem = currencyPaymentProblem(input)
  if (problem) throw new ErpRefusal("PAYMENT_FIELD", 400, problem)
  const { operation, legalEntityId } = input
  if (!(await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true } }))) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  // The articles of the cash flow the program supplies are there from the first reading on.
  const [accounts] = await Promise.all([readBankAccounts(orgId, legalEntityId), readCashFlowItems(orgId)])
  const account = (id: string | null, field: string): BankAccountRow => {
    const found = accounts.find((one) => one.id === id)
    if (!found) throw new ErpRefusal("BANK_ACCOUNT_NOT_FOUND", 404, { field })
    return found
  }
  const own = account(input.bankAccountId, "bankAccountId"), needsOther = isExchange(operation) || operation === "own_transfer"
  const other = needsOther ? account(input.otherBankAccountId, "otherBankAccountId") : null
  const foreign = operation === "currency_buy" ? other! : own, field = operation === "currency_buy" ? "otherBankAccountId" : "bankAccountId"
  if (!isForeign(foreign.currency)) throw new ErpRefusal("BANK_ACCOUNT_CURRENCY", 409, { field })
  if (isExchange(operation) && (operation === "currency_buy" ? own : other!).currency !== BOOKS_CURRENCY) throw new ErpRefusal("BANK_ACCOUNT_CURRENCY", 409, { field: operation === "currency_buy" ? "bankAccountId" : "otherBankAccountId" })
  if (operation === "own_transfer" && other!.currency !== own.currency) throw new ErpRefusal("BANK_ACCOUNT_CURRENCY", 409, { field: "otherBankAccountId" })
  const { currency } = foreign
  if (operation !== "supplier_payment") return { currency, counterpartyId: null, lines: [] }
  const counterpartyId = input.counterpartyId!
  if (!(await prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }))) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const contracts = await readContracts(orgId, { kind: "supplier", legalEntityId, counterpartyId })
  const named = [...new Set(input.lines.flatMap((line) => (line.repay === "document" && line.settlementDocumentId ? [line.settlementDocumentId] : [])))]
  const documents: { id: string; contractId: string | null }[] = named.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: named }, legalEntityId, counterpartyId }, select: { id: true, contractId: true } }) : []
  input.lines.forEach((line, index) => {
    const contract = contracts.find((one) => one.id === line.contractId)
    if (!contract) throw new ErpRefusal("CONTRACT_NOT_FOUND", 404, { field: "contractId", line: index + 1 })
    // Dollars are owed under a contract in dollars: money of another currency does not pay them (rule D-13.5).
    if (contract.currency !== currency) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "bankAccountId", currency: contract.currency })
    if (line.repay === "document" && !documents.some((one) => one.id === line.settlementDocumentId && one.contractId === line.contractId)) throw new ErpRefusal("SETTLEMENT_DOCUMENT_NOT_FOUND", 404, { field: "settlementDocumentId", line: index + 1 })
  })
  return { currency, counterpartyId, lines: input.lines }
}

/** «Записать», and «Провести» when asked or when it is posted already. */
export async function writeCurrencyPayment(orgId: string, userId: string, input: CurrencyPaymentInput, id?: string): Promise<CurrencyPaymentCard> {
  const pressed = await pressedBefore(orgId, input.key)
  if (pressed) return readCurrencyPayment(orgId, pressed.documentId)
  const { currency, counterpartyId, lines } = await checked(orgId, input)
  const now = await organizationNow(orgId), date = input.date ?? now, year = Number(date.slice(0, 4))
  const rate = input.rate ? rateText(input.rate) : (await rateFor(orgId, currency, date.slice(0, 10))).rate
  const amount = isExchange(input.operation) ? money(input.manats) : inManats(input.amount, rate)
  const stood = id ? await readCurrencyPayment(orgId, id) : null
  const fields = {
    date: asWallClock(date), operation: input.operation, counterpartyId, bankAccountId: input.bankAccountId, otherBankAccountId: isExchange(input.operation) || input.operation === "own_transfer" ? input.otherBankAccountId : null,
    amount, currency, rate, rateByHand: input.rate !== null, currencyAmount: money(input.amount), purpose: input.purpose, comment: input.comment, paperNumber: input.paperNumber,
    cashFlowItemId: suppliedItemId(cashItemOf(input.operation)), costAccount: input.operation === "bank_fee" ? input.costAccount ?? COUNTER_ACCOUNT.bank_fee : null,
  }
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string, state = "draft"
      if (!id) {
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind: KIND, legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, KIND, year), numberYear: year, priceMode: "in_sum", authorId: userId, ...fields }, select: { id: true },
        })
        documentId = row.id
      } else {
        await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
        const [locked] = (await tx.$queryRaw`SELECT "state", "updatedAt", "legalEntityId" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" = ${KIND} AND "id" = ${id} AND "currency" <> ${BOOKS_CURRENCY} FOR UPDATE`) as { state: string; updatedAt: Date; legalEntityId: string }[]
        if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
        state = locked.state
        const renumber = locked.legalEntityId === input.legalEntityId ? {} : { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, KIND, year), numberYear: year }
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, updatedAt: new Date() } })
        await tx.erpPaymentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        documentId = id
      }
      if (lines.length) {
        await tx.erpPaymentLine.createMany({ data: lines.map((line, index) => ({
          organizationId: orgId, documentId, lineNo: index + 1, contractId: line.contractId, amount: inManats(line.amount, rate), currencyAmount: money(line.amount), vatRate: "none", vatKind: "exempt", vatAmount: "0.00",
          repay: line.repay, settlementDocumentId: line.repay === "document" ? line.settlementDocumentId : null,
        })) })
      }
      if (input.post || state === "posted") await keepReceipt(tx, orgId, input.key, documentId, "post", await postCurrencyLocked(tx, orgId, userId, documentId, now))
      return documentId
    })
  } catch (error) {
    const first = isPrisma(error, "P2002") && input.key ? await pressedBefore(orgId, input.key) : null
    if (!first) throw error
    return readCurrencyPayment(orgId, first.documentId)
  }
  const card = await readCurrencyPayment(orgId, written)
  const facts = (one: CurrencyPaymentCard) => ({ date: one.date, operation: one.operation, state: one.state, currency: one.currency, currencyAmount: one.currencyAmount, rate: one.rate, amount: one.amount, counterpartyId: one.counterpartyId })
  await logAudit(orgId, id ? "update" : "create", `erp_document_${KIND}`, written, card.number, { ...(stood ? { oldValue: facts(stood) } : {}), newValue: facts(card), userId })
  return card
}

// Reading

const GAINS = ["rate.moneyUp", "rate.debtDown", "rate.advanceUp", "exchange.gain"], LOSSES = ["rate.moneyDown", "rate.debtUp", "rate.advanceDown", "exchange.loss"]
const nameOf = (one: Pick<BankAccountRow, "accountNumber" | "bankName"> | undefined) => (one ? [one.bankName, one.accountNumber && shortAccount(one.accountNumber)].filter(Boolean).join(" ") || bankAccountLabel(one) : "")

export async function readCurrencyPayment(orgId: string, id: string): Promise<CurrencyPaymentCard> {
  const head: (Head & { number: string; purpose: string; comment: string; paperNumber: string; authorId: string; updatedAt: Date; rateByHand: boolean }) | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id, kind: KIND, currency: { not: BOOKS_CURRENCY } } })
  if (!head) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const [entity, accounts, party, author, rows, repaid, facts] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: head.legalEntityId }, select: { name: true } }) as Promise<{ name: string } | null>,
    readBankAccounts(orgId),
    (head.counterpartyId ? prisma.company.findFirst({ where: { organizationId: orgId, id: head.counterpartyId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
    (head.authorId ? prisma.user.findFirst({ where: { organizationId: orgId, id: head.authorId }, select: { name: true } }) : null) as Promise<{ name: string | null } | null> | null,
    prisma.erpPaymentLine.findMany({ where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" } }) as Promise<LineRow[]>,
    prisma.$queryRaw`
      SELECT s."settlementDocumentId" AS "documentId", s."debtKind", ABS(SUM(s."currencyAmount"))::text AS "currencyAmount", (SELECT COALESCE(SUM(f."amount"), 0)::text FROM "erp_facts" f WHERE f."organizationId" = ${orgId} AND f."documentId" = ${id} AND f."settlementDocumentId" = s."settlementDocumentId"
             AND f."kind" = CASE s."debtKind" WHEN 'debt' THEN 'payment.supplier' ELSE 'payment.supplierAdvance' END) AS "amount", CASE WHEN d."kind" = ${SETTLEMENT_KIND} AND d."paperNumber" <> '' THEN d."paperNumber" ELSE d."number" END AS "number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date"
        FROM "erp_settlements" s JOIN "erp_documents" d ON d."organizationId" = s."organizationId" AND d."id" = s."settlementDocumentId"
       WHERE s."organizationId" = ${orgId} AND s."documentId" = ${id} GROUP BY 1, 2, d."kind", d."paperNumber", d."number", d."date" HAVING SUM(s."currencyAmount") <> 0 ORDER BY d."date", d."number"` as Promise<{ documentId: string; debtKind: "debt" | "advance"; currencyAmount: string; amount: string; number: string; date: string }[]>,
    prisma.$queryRaw`SELECT "kind", SUM("amount")::text AS "amount" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "documentId" = ${id} AND ("kind" LIKE 'rate.%' OR "kind" IN ('exchange.gain', 'exchange.loss')) GROUP BY 1` as Promise<{ kind: string; amount: string }[]>,
  ])
  const contracts = await readContracts(orgId, { ids: rows.map((row) => row.contractId) })
  const sumOf = (kinds: readonly string[]) => added(facts.filter((one) => kinds.includes(one.kind)).map((one) => money(one.amount)))
  return {
    id, number: head.number, date: wallClock(head.date), state: head.state as CurrencyPaymentCard["state"], operation: head.operation, legalEntityId: head.legalEntityId, legalEntityName: entity?.name ?? "",
    bankAccountId: head.bankAccountId, bankAccountName: nameOf(accounts.find((one) => one.id === head.bankAccountId)), otherBankAccountId: head.otherBankAccountId, otherBankAccountName: nameOf(accounts.find((one) => one.id === head.otherBankAccountId)),
    counterpartyId: head.counterpartyId, counterpartyName: party?.name ?? "", currency: head.currency, rate: rateText(head.rate), rateByHand: head.rateByHand, currencyAmount: money(head.currencyAmount), amount: money(head.amount), costAccount: head.costAccount,
    purpose: head.purpose, comment: head.comment, paperNumber: head.paperNumber, authorName: author?.name ?? "", updatedAt: head.updatedAt.toISOString(),
    lines: rows.map((row) => ({ contractId: row.contractId, contractName: contracts.find((one) => one.id === row.contractId)?.name ?? "", amount: money(row.currencyAmount), repay: row.repay as RepayWay, settlementDocumentId: row.settlementDocumentId })),
    repaid: repaid.map((one) => ({ ...one, own: one.documentId === id, currencyAmount: money(one.currencyAmount), amount: money(one.amount) })), difference: { gain: sumOf(GAINS), loss: sumOf(LOSSES) },
  }
}

/** `documentId` — the payment that is open: what it has paid is still to be paid, as if it were not there. */
export async function readCurrencyPlace(orgId: string, asked: { legalEntityId?: string; invoiceId?: string; documentId?: string }): Promise<Omit<CurrencyPlace, "mayWrite">> {
  const now = await organizationNow(orgId)
  const legalEntities: { id: string; name: string }[] = await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })
  const paper: { id: string; legalEntityId: string; counterpartyId: string | null; contractId: string | null; currency: string } | null = asked.invoiceId
    ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: asked.invoiceId, kind: "receipt", state: "posted", currency: { not: BOOKS_CURRENCY } }, select: { id: true, legalEntityId: true, counterpartyId: true, contractId: true, currency: true } }) : null
  if (asked.invoiceId && !paper) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const legalEntityId = legalEntities.find((one) => one.id === (paper?.legalEntityId ?? asked.legalEntityId))?.id ?? legalEntities[0]?.id ?? ""
  const at = { ...ENDLESS, id: asked.documentId ?? "" }
  const [accounts, moneys, debts, contracts] = await Promise.all([readBankAccounts(orgId, legalEntityId), heldMoney(prisma, orgId, legalEntityId, at), heldDebts(prisma, orgId, legalEntityId, at), readContracts(orgId, { kind: "supplier", legalEntityId })])
  const inCurrency = contracts.filter((one) => isForeign(one.currency))
  const shown = await shownDebts(orgId, debts, inCurrency, null)
  const suppliers = [...new Map(inCurrency.map((one) => [one.counterpartyId, one.counterpartyName])).entries()].map(([id, name]) => ({
    id, name, contracts: inCurrency.filter((one) => one.counterpartyId === id && (!one.closed || debts.some((debt) => debt.contractId === one.id))).map((one) => ({ id: one.id, name: one.name, currency: one.currency })), debts: shown.filter((one) => one.counterpartyId === id),
  }))
  const owed = (one: { debts: CurrencyDebt[] }) => one.debts.some((debt) => debt.debtKind === "debt")
  return {
    legalEntityId, legalEntities, now,
    accounts: accounts.filter((one) => one.kind !== "vat_deposit" && !one.closedOn).map((one) => {
      const own = moneys.find((held) => held.bankAccountId === one.id && held.currency === one.currency)
      return { id: one.id, name: nameOf(one), currency: one.currency, kind: one.kind, ...(isForeign(one.currency) ? { balance: money(own?.currencyAmount), held: money(own?.amount) } : { balance: one.balance, held: one.balance }) }
    }),
    suppliers: suppliers.sort((a, b) => Number(owed(b)) - Number(owed(a)) || a.name.localeCompare(b.name, "az")),
    invoice: paper && { documentId: paper.id, counterpartyId: paper.counterpartyId!, contractId: paper.contractId!, currency: paper.currency },
  }
}
/** The debts as a person knows them; `rates` — what each is worth today, null — as the books hold it. */
async function shownDebts(orgId: string, debts: readonly HeldDebt[], contracts: readonly { id: string; name: string }[], rates: ReadonlyMap<string, string> | null): Promise<CurrencyDebt[]> {
  const open = debts.filter((one) => !isZero(one.currencyAmount))
  if (!open.length) return []
  const [papers, parties]: [{ id: string; kind: string; number: string; paperNumber: string; dueDate: Date | null }[], { id: string; name: string }[]] = await Promise.all([
    prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: open.map((one) => one.documentId) } }, select: { id: true, kind: true, number: true, paperNumber: true, dueDate: true } }),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: open.map((one) => one.counterpartyId) } }, select: { id: true, name: true } }),
  ])
  return open.map((one) => {
    const paper = papers.find((other) => other.id === one.documentId), amount = money(one.amount), currencyAmount = money(one.currencyAmount), rate = rates?.get(one.currency)
    return {
      documentId: one.documentId, kind: paper?.kind ?? "", /** What was owed before the books is known by its own number (card 042). */ number: (paper?.kind === SETTLEMENT_KIND && paper.paperNumber) || (paper?.number ?? ""), date: one.date.slice(0, 19), dueDate: paper?.dueDate ? paper.dueDate.toISOString().slice(0, 10) : null, counterpartyId: one.counterpartyId,
      counterpartyName: parties.find((other) => other.id === one.counterpartyId)?.name ?? "", contractId: one.contractId, contractName: contracts.find((other) => other.id === one.contractId)?.name ?? "", debtKind: one.debtKind,
      currency: one.currency, currencyAmount, amount, today: rate ? inManats(currencyAmount, rate) : amount,
    }
  })
}

/** «Валюта» (rule D-13.9): what there is in it and what is owed, what the rate is today and what it did this month. */
export async function readCurrencyBoard(orgId: string, asked: { legalEntityId?: string } = {}): Promise<Omit<CurrencyBoard, "mayWrite">> {
  const now = await organizationNow(orgId), today = now.slice(0, 10), month = `${today.slice(0, 7)}-01`
  const legalEntities: { id: string; name: string }[] = await prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } })
  const legalEntityId = legalEntities.find((one) => one.id === asked.legalEntityId)?.id ?? legalEntities[0]?.id ?? ""
  const [accounts, moneys, debts, facts, moves] = await Promise.all([
    readBankAccounts(orgId, legalEntityId), heldMoney(prisma, orgId, legalEntityId, ENDLESS), heldDebts(prisma, orgId, legalEntityId, ENDLESS),
    prisma.$queryRaw`SELECT "kind", SUM("amount")::text AS "amount" FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "legalEntityId" = ${legalEntityId} AND "date" >= ${month}::date AND ("kind" LIKE 'rate.%' OR "kind" IN ('exchange.gain', 'exchange.loss')) GROUP BY 1` as Promise<{ kind: string; amount: string }[]>,
    prisma.$queryRaw`
      SELECT d."id", d."operation", d."number", to_char(d."date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", d."state", d."currency", d."currencyAmount"::text AS "currencyAmount", d."amount"::text AS "amount", COALESCE(c."name", '') AS "counterpartyName"
        FROM "erp_documents" d LEFT JOIN "companies" c ON c."organizationId" = d."organizationId" AND c."id" = d."counterpartyId"
       WHERE d."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."kind" = ${KIND} AND d."currency" <> ${BOOKS_CURRENCY} AND d."state" <> 'marked' ORDER BY d."date" DESC, d."number" DESC LIMIT 12` as Promise<CurrencyMove[]>,
  ])
  const foreign = accounts.filter((one) => isForeign(one.currency) && (!one.closedOn || one.closedOn > today || moneys.some((held) => held.bankAccountId === one.id)))
  const used = [...new Set([...foreign.map((one) => one.currency), ...debts.map((one) => one.currency)])]
  const shown = [...used, ...USUAL_CURRENCIES.filter((one) => !used.includes(one))].slice(0, Math.max(4, used.length))
  const rates: RateRow[] = []
  for (const currency of shown) {
    const known = await rateOn(orgId, currency, today)
    if (!known) continue
    const before: { rate: unknown } | null = await prisma.erpCurrencyRate.findFirst({ where: { organizationId: orgId, currency, day: { lt: new Date(`${known.day}T00:00:00Z`) } }, orderBy: { day: "desc" }, select: { rate: true } })
    rates.push({ currency, ...known, before: before && rateText(before.rate) })
  }
  const rateOf = new Map(rates.map((one) => [one.currency, one.rate]))
  const worth = (currency: string, currencyAmount: string, amount: string) => { const rate = rateOf.get(currency); return rate ? inManats(currencyAmount, rate) : amount }
  const owed = await shownDebts(orgId, debts, debts.length ? await readContracts(orgId, { ids: debts.map((one) => one.contractId) }) : [], rateOf)
  const sumOf = (kinds: readonly string[]) => added(facts.filter((one) => kinds.includes(one.kind)).map((one) => money(one.amount)))
  return {
    legalEntityId, legalEntities, today, rates,
    money: foreign.map((one) => {
      const held = moneys.find((other) => other.bankAccountId === one.id && other.currency === one.currency), amount = money(held?.amount), currencyAmount = money(held?.currencyAmount)
      return { bankAccountId: one.id, name: nameOf(one), currency: one.currency, currencyAmount, amount, today: worth(one.currency, currencyAmount, amount) }
    }),
    debts: owed,
    month: { gain: sumOf(GAINS.slice(0, 3)), loss: sumOf(LOSSES.slice(0, 3)), exchange: sumOf(["exchange.loss"]) },
    moves: moves.map((one) => ({ ...one, currencyAmount: money(one.currencyAmount), amount: money(one.amount) })),
    manatAccounts: accounts.filter((one) => one.currency === BOOKS_CURRENCY && one.kind !== "vat_deposit" && !one.closedOn).map((one) => ({ id: one.id, name: nameOf(one), amount: one.balance })),
  }
}
