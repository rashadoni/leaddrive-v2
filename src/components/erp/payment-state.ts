"use client"

/**
 * What the form of a payment knows (ERP card 032): one mind for both looks. The lines are the document; the simple look
 * says them in words — «с самого старого долга», the invoices pressed, «это аванс» (`linesFor`) — and shows what the
 * books will do by the server's own `repay`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { pressKey } from "@/components/erp/document-state"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import type { Contract } from "@/lib/erp/contracts"
import { formatFigure, fromUnits, readNumber, SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { comesIn, MONEY_JOURNALS, type MoneyJournalName, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import {
  asksParty, cashMoves, COUNTER_ACCOUNT, isBank, linesFor, OPERATION_FORMS, offeredOperations, payForOf, paymentCommands, paymentProblems, paymentTotal, RATE_OF_KIND, VAT_KINDS, repay, repayByLine, settlementChange, settlementSide, mayDivide, throughDeposit, vatInside,
  type PayFor, type PaymentField, type RepayWay, type VatKind,
} from "@/lib/erp/payments"
import type { InvoiceBasis } from "@/lib/erp/crm-invoice-store"
import type { InvoiceGlance } from "@/lib/erp/sale-invoice"
import type { StatementStart } from "@/lib/erp/statement-store"
import type { OpenRow, OpenSums, PaymentAction, PaymentCard, PaymentPlace } from "@/lib/erp/payments-store"

export interface PaymentStart extends PaymentPlace { /** What is on each of our places, the cash desk under "". */ places: Record<string, string>; mayWrite: boolean; /** The line of the bank's statement it is made from (card 034a). */ line?: StatementStart | null; /** The CRM invoice it is made from (card 036). */ crm?: InvoiceBasis | null }
export const paymentPage = (kind: MoneyKind, id = "new") => `/accounting/${isBank(kind) ? "bank" : "cash"}/${comesIn(kind) ? "in" : "out"}/${id}`
export const kindOfPage = (journal: MoneyJournalName, way: string | undefined): MoneyKind | null => (way === "in" || way === "out" ? MONEY_JOURNALS[journal].find((one) => one.endsWith(`_${way}`)) ?? null : null)

/** What a form opens with; `saved` — the written one. */
export function usePaymentStart(kind: MoneyKind, id: string | null, organization: string, { invoice = "", line = "", crmInvoice = "", crmPayment = "" }: { invoice?: string; line?: string; crmInvoice?: string; crmPayment?: string } = {}) {
  const problemText = useErpProblem()
  const [data, setData] = useState<{ of: string; start: PaymentStart; saved: PaymentCard | null } | null>(null)
  const [failed, setFailed] = useState("")
  const of = `${kind}|${id ?? ""}|${organization}|${invoice}|${line}|${crmInvoice}|${crmPayment}`
  useEffect(() => {
    let live = true
    const read = async () => {
      const saved = id ? (await erpRequest<{ payment: PaymentCard }>(`/payments/${kind}/${encodeURIComponent(id)}`)).payment : null
      const query = new URLSearchParams({ ...(saved ? { organization: saved.legalEntityId, day: saved.date.slice(0, 10) } : { ...(organization ? { organization } : {}), ...(invoice ? { invoice } : {}), ...(line ? { line } : {}), ...(crmInvoice ? { crmInvoice } : {}), ...(crmPayment ? { crmPayment } : {}) }) })
      return { start: await erpRequest<PaymentStart>(`/payments/new${query.size ? `?${query}` : ""}`), saved }
    }
    read().then((next) => { if (live) { setData({ of, ...next }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [crmInvoice, crmPayment, id, invoice, kind, line, of, organization, problemText])
  const take = useCallback(async (saved: PaymentCard) => {
    // Posted or taken back, the money of our places is another: the form is shown what stands now.
    const start = await erpRequest<PaymentStart>(`/payments/new?${new URLSearchParams({ organization: saved.legalEntityId, day: saved.date.slice(0, 10) })}`).catch(() => null)
    setData((before) => before && { ...before, saved, start: start ?? before.start })
  }, [])
  return { data: data?.of === of ? data : null, failed, take }
}

export interface DraftLine {
  key: string; contractId: string | null; amount: string; vatRate: VatRate; vatKind: VatKind | null; /** null — counted from the sum and the rate. */ vatAmount: string | null
  repay: RepayWay; settlementDocumentId: string | null; debtAccount: string | null; advanceAccount: string | null; cashFlowItemId: string | null
}
export interface PaymentForm {
  legalEntityId: string; date: string; operation: MoneyOperation | null; counterpartyId: string | null; counterpartyName: string; /** The employee it is given to or comes back from. */ personId: string | null; personName: string; bankAccountId: string | null; otherBankAccountId: string | null
  /** Of an operation without a debt. */ amount: string; lines: DraftLine[]
  paperNumber: string; paperDate: string; /** null — the program's own words. */ purpose: string | null; comment: string; /** undefined — the article of the operation; null — emptied. */ cashFlowItemId: string | null | undefined
  moneyAccount: string | null; costAccount: string | null; costItemId: string | null; vatDue: boolean; vatPayment: boolean; vatFromDeposit: boolean; bankConfirmed: boolean
  orderWords: { person: string; basis: string; attached: string }
  /** «Счет на оплату» of the money of a buyer (rule CH-04). */ invoice: InvoiceGlance | null
}
export type FormField = PaymentField | "operation" | "legalEntityId" | "vatAmount"
export interface Wrong { field: FormField; line?: number; problem: string }

/** A sum as it is typed, ready for the books; null — it is not a number. */
export const readSum = (text: string): string | null => { const read = text.trim() ? readNumber(text) : "0"; return read === null || read.startsWith("-") ? null : fromUnits(toUnits(read, SCALE.money), SCALE.money) }
export const isSum = (text: string | null | undefined) => /[1-9]/.test(text ?? "")
const typed = (sum: string) => (isSum(sum) ? formatFigure(sum, SCALE.money) : "")
export const freshLine = (): DraftLine => ({ key: pressKey(), contractId: null, amount: "", vatRate: "none", vatKind: null, vatAmount: null, repay: "auto", settlementDocumentId: null, debtAccount: null, advanceAccount: null, cashFlowItemId: null })
/** `toTake` — of a payment to a supplier: the VAT the month of its day may take by now. */
type OpenOf = OpenSums & { contracts: Contract[]; toTake?: string | null }
const NO_OPEN: OpenOf = { debts: [], advances: [], paid: [], contracts: [] }

/** The account a payment starts from: the asked one, or the only one, or the first of ours that is not the deposit of VAT. */
export function usualAccount(start: Pick<PaymentStart, "accounts">, legalEntityId: string, asked = ""): string | null {
  const ours = start.accounts.filter((one) => (one.legalEntityId ?? legalEntityId) === legalEntityId && one.currency === BOOKS_CURRENCY && !one.closedOn)
  return ours.find((one) => one.id === asked)?.id ?? (ours.find((one) => one.kind !== "vat_deposit") ?? ours[0])?.id ?? null
}

/** The deposit accounts of the VAT a payment may take its VAT from: none, and nothing is asked of it (rules D-30, D-31). */
export const depositsOf = (start: Pick<PaymentStart, "accounts">, legalEntityId: string, without: string | null = null) =>
  start.accounts.filter((one) => one.kind === "vat_deposit" && one.id !== without && (one.legalEntityId ?? legalEntityId) === legalEntityId && one.currency === BOOKS_CURRENCY && !one.closedOn)

export interface Asked { /** Of a transfer: the account the money is to come to, how much is short there, and the draft it is short for. */ to?: string; sum?: string; then?: string; /** «Счёт» the money goes against, when the page that asks knows it: what is owed for the wages (card 047d). */ against?: string; organization: string; operation: string; account: string; counterpartyId: string; counterpartyName: string; /** Of a return: what is still to be given back, when its page asks for that much. */ rest?: string }
function formOf(kind: MoneyKind, start: PaymentStart, saved: PaymentCard | null, asked: Asked): PaymentForm {
  if (saved) {
    return {
      ...saved, amount: typed(saved.amount), paperDate: saved.paperDate ?? "", purpose: saved.purpose || null,
      lines: saved.lines.length ? saved.lines.map((line) => ({ ...line, key: pressKey(), amount: typed(line.amount), vatAmount: line.vatAmount === vatInside(line.amount, line.vatRate) ? null : typed(line.vatAmount) || "0" })) : [freshLine()],
    }
  }
  const { based } = start, line = start.line ?? null, crm = start.crm ?? null
  const legalEntityId = based ? based.legalEntityId : line ? line.legalEntityId : crm?.legalEntityId ? crm.legalEntityId : start.legalEntities.some((one) => one.id === asked.organization) ? asked.organization : start.legalEntities.length === 1 ? start.legalEntities[0].id : ""
  const operation = offeredOperations(kind, start.accounts.length).find((one) => one === asked.operation) ?? null
  return {
    legalEntityId, date: line?.date ?? (crm?.takes ? `${crm.takes.date}T12:00:00` : start.now), invoice: crm?.invoice ?? null, operation, counterpartyId: based?.counterpartyId ?? line?.counterpartyId ?? crm?.invoice.counterpartyId ?? (asked.counterpartyId || null), counterpartyName: based?.counterpartyName ?? crm?.invoice.counterpartyName ?? (line?.counterpartyName || asked.counterpartyName), bankAccountId: line ? line.bankAccountId : isBank(kind) ? usualAccount(start, legalEntityId, asked.account) : null,
    otherBankAccountId: operation && OPERATION_FORMS[operation].other === "bank" ? usualAccount(start, legalEntityId) : operation === "own_transfer" && start.accounts.some((one) => one.id === asked.to) ? asked.to! : null, amount: line ? typed(line.amount) : operation === "own_transfer" || (operation && asked.against) ? typed(readSum(asked.sum ?? "") ?? "") : "", lines: based && based.lines.length === 1 && asked.rest && isSum(readSum(asked.rest)) ? [{ ...freshLine(), ...based.lines[0], amount: typed(readSum(asked.rest)!), vatAmount: null }] : based ? based.lines.map((line) => ({ ...freshLine(), ...line, amount: typed(line.amount), vatAmount: line.vatAmount === vatInside(line.amount, line.vatRate) ? null : typed(line.vatAmount), repay: "document" as RepayWay, settlementDocumentId: based.documentId }))
      // What is left of the invoice and of its VAT, to the kopeck: 120,00 and 18,30 after 80,00 of 200,00 (rule CH-04a).
      : [{ ...freshLine(), ...(line ? { amount: typed(line.amount) } : crm ? { amount: typed(crm.line.amount), vatRate: crm.line.vatRate, vatAmount: crm.line.vatAmount === vatInside(crm.line.amount, crm.line.vatRate) ? null : typed(crm.line.vatAmount) || "0" } : operation && OPERATION_FORMS[operation].settles && asked.sum ? { amount: typed(readSum(asked.sum) ?? "") } : {}) }], paperNumber: line?.paperNumber ?? "", paperDate: line?.day ?? "", purpose: line?.purpose || null, comment: "", cashFlowItemId: undefined,
    personId: null, personName: "", moneyAccount: null, costAccount: (operation && ((OPERATION_FORMS[operation].counter && asked.against) || COUNTER_ACCOUNT[operation])) || null, costItemId: null, vatDue: false, vatPayment: false, vatFromDeposit: false, bankConfirmed: Boolean(line), orderWords: { person: "", basis: "", attached: "" },
  }
}

export type PaymentWork = ReturnType<typeof usePayment>
export function usePayment({ kind, start, saved, asked, onSaved }: { kind: MoneyKind; start: PaymentStart; saved: PaymentCard | null; asked: Asked; onSaved: (card: PaymentCard) => void | Promise<void> }) {
  const t = useTranslations("erpWork.payment")
  const problemText = useErpProblem()
  const [form, setForm] = useState<PaymentForm>(() => formOf(kind, start, saved, asked))
  const [wrong, setWrong] = useState<Wrong[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** The sum of pressed invoices follows the presses until a person types their own. */
  const [ownTotal, setOwnTotal] = useState(Boolean(saved) || Boolean(start.based) || Boolean(start.line) || Boolean(start.crm))
  /** One key for one press as the form stands: a second press of the same makes no second document. */
  const key = useRef<string | null>(null)
  const operation = form.operation
  const op = operation ? OPERATION_FORMS[operation] : null
  const settles = op?.settles ?? null
  const posted = saved?.state === "posted", marked = saved?.state === "marked"

  // What is open with the counterparty on this day
  const place = settles && form.counterpartyId && form.legalEntityId ? new URLSearchParams({ side: settles, organization: form.legalEntityId, counterparty: form.counterpartyId, at: form.date, ...(saved ? { without: saved.id } : {}) }).toString() : ""
  const [read, setRead] = useState<{ of: string; open: OpenOf } | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!place) return
    let live = true
    erpRequest<OpenOf>(`/payments/open?${place}`).then((open) => { if (live) setRead({ of: place, open }) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [again, place, problemText])
  const open = read && read.of === place ? read.open : null
  const contracts = useMemo(() => (open?.contracts ?? []).filter((one) => (!one.closed || form.lines.some((line) => line.contractId === one.id)) && !(settles === "other" && one.without)), [form.lines, open, settles])
  /** The contract that stands by itself: the only open one. */
  const usual = contracts.filter((one) => !one.closed).length === 1 ? contracts.find((one) => !one.closed)!.id : null

  const touched = () => { key.current = null; setDirty(true); setFailed("") }
  const forget = (...fields: FormField[]) => setWrong((before) => before.filter((one) => !fields.includes(one.field)))
  const change = (next: Partial<PaymentForm>) => { touched(); forget(...(Object.keys(next) as FormField[])); setForm((before) => ({ ...before, ...next })) }
  const changeLine = (line: string, next: Partial<DraftLine>) => {
    touched()
    forget(...(Object.keys(next) as FormField[]))
    setForm((before) => ({ ...before, lines: before.lines.map((one) => (one.key === line ? { ...one, ...next } : one)) }))
  }
  const chooseOperation = (next: MoneyOperation) => {
    touched()
    setWrong([])
    setForm((before) => {
      const now = OPERATION_FORMS[next], was = before.operation ? OPERATION_FORMS[before.operation] : null
      const keepsParty = asksParty(next) && now.settles === was?.settles
      const lines = now.settles ? (keepsParty ? before.lines.map((line) => ({ ...line, repay: "auto" as RepayWay, settlementDocumentId: null })) : [{ ...freshLine(), amount: before.lines[0]?.amount || before.amount }]) : [freshLine()]
      return {
        ...before, operation: next, cashFlowItemId: undefined, costAccount: COUNTER_ACCOUNT[next] ?? null, costItemId: null, lines, amount: now.settles ? "" : before.amount || typed(paymentTotal("customer_payment", { lines: before.lines.map((line) => ({ amount: readSum(line.amount) ?? "0" })) })),
        ...(now.person ? {} : { personId: null, personName: "" }), otherBankAccountId: now.other === "bank" ? before.otherBankAccountId ?? usualAccount(start, before.legalEntityId) : null, vatFromDeposit: false, ...(keepsParty ? {} : { counterpartyId: null, counterpartyName: "" }),
      }
    })
  }
  const chooseOrganization = (legalEntityId: string) => {
    touched()
    forget("legalEntityId", "bankAccountId", "otherBankAccountId")
    setForm((before) => ({
      ...before, legalEntityId, bankAccountId: isBank(kind) ? usualAccount(start, legalEntityId) : null, otherBankAccountId: op?.other === "bank" ? usualAccount(start, legalEntityId) : before.vatFromDeposit ? depositsOf(start, legalEntityId)[0]?.id ?? null : null,
      // The contracts and the invoices are of the organization.
      lines: before.lines.map((line) => ({ ...line, contractId: null, settlementDocumentId: null, repay: line.repay === "document" ? "auto" : line.repay })),
    }))
  }
  /** «Списать НДС с депозитного счета», and of a buyer's money its coming there: the only deposit account stands by itself, of two the first is offered (rules D-31, D-31a). */
  const takeFromDeposit = (vatFromDeposit: boolean) => {
    touched()
    forget("otherBankAccountId")
    setForm((before) => ({ ...before, vatFromDeposit, ...(mayDivide(kind, before.operation) ? { otherBankAccountId: vatFromDeposit ? depositsOf(start, before.legalEntityId, before.bankAccountId)[0]?.id ?? null : null } : {}) }))
  }
  const chooseParty = (party: { id: string; name: string } | null) => {
    touched()
    forget("counterpartyId", "contractId", "settlementDocumentId")
    setOwnTotal(false)
    setForm((before) => {
      const [first] = before.lines
      return { ...before, invoice: null, counterpartyId: party?.id ?? null, counterpartyName: party?.name ?? "", lines: [{ ...freshLine(), ...(first ? { amount: ownTotal ? first.amount : "", vatKind: first.vatKind, vatRate: first.vatRate } : {}) }] }
    })
  }

  // The payment in words
  const sums = form.lines.map((line) => readSum(line.amount))
  const total = settles ? (sums.includes(null) ? null : fromUnits(sums.reduce((all, one) => all + toUnits(one as string, SCALE.money), 0n), SCALE.money)) : readSum(form.amount)
  /** Lines of different rates are an invoice taken whole: they are not rewritten in words. */
  const mixed = settles !== null && new Set(form.lines.map((line) => line.vatRate)).size > 1
  const payFor = settles && !mixed ? payForOf(form.lines.map((line) => ({ ...line, amount: "" }))) : null
  const picked = form.lines.flatMap((line) => (line.repay === "document" && line.settlementDocumentId ? [line.settlementDocumentId] : []))
  /** Rewrites the lines by what the person said; what they told of VAT stays. */
  const say = (next: { payFor?: PayFor; picked?: string[]; /** null — follows the pressed invoices. */ total?: string | null; contractId?: string | null }) => {
    touched()
    forget("amount", "contractId", "settlementDocumentId")
    const how = next.payFor ?? payFor ?? "oldest"
    const own = next.total === undefined ? ownTotal : next.total !== null
    const text = next.total ?? (own ? typedTotal : null)
    const chosen = next.contractId === undefined ? form.lines.find((line) => line.repay !== "document")?.contractId ?? usual : next.contractId
    const sum = text === null ? null : readSum(text)
    setOwnTotal(own)
    if (text !== null && sum === null) { setForm((before) => ({ ...before, lines: [{ ...freshLine(), ...told(before.lines), contractId: chosen, amount: text, repay: how === "advance" ? "none" : "auto" }] })); return }
    // Of the oldest debts and of an advance the sum is always the person's; a contract that was named keeps to itself.
    const debts = next.contractId && how === "oldest" ? open?.debts.filter((one) => one.contractId === next.contractId) : open?.debts
    const lines = linesFor(how, { total: how === "picked" ? sum : sum ?? "0", picked: next.picked ?? picked, contractId: chosen }, debts ?? [])
    setForm((before) => ({ ...before, lines: lines.map((line, index) => ({ ...freshLine(), ...told(before.lines), ...line, key: before.lines[index]?.key ?? pressKey(), amount: lines.length === 1 && text !== null ? text : typed(line.amount) })) }))
  }
  const told = (lines: readonly DraftLine[]) => ({ vatKind: lines[0]?.vatKind ?? null, vatRate: lines[0]?.vatRate ?? "none", cashFlowItemId: lines[0]?.cashFlowItemId ?? null })
  const typedTotal = form.lines.length === 1 ? form.lines[0].amount : typed(total ?? "")
  const chooseVat = (vatKind: VatKind) => {
    touched()
    forget("vatKind")
    setForm((before) => ({ ...before, lines: before.lines.map((line) => ({ ...line, vatKind, vatRate: RATE_OF_KIND[vatKind], vatAmount: line.vatRate === RATE_OF_KIND[vatKind] ? line.vatAmount : null })) }))
  }
  /** «Вид оплаты» of every line by its own rate, once a person says that the rates are right. */
  const confirmRates = () => {
    touched()
    forget("vatKind")
    setForm((before) => ({ ...before, lines: before.lines.map((line) => ({ ...line, vatKind: VAT_KINDS.find((one) => RATE_OF_KIND[one] === line.vatRate) ?? "vat18" })) }))
  }
  /** The only open contract stands by itself as soon as it is known (rule A-59). */
  useEffect(() => {
    if (!usual) return
    setForm((before) => (before.lines.some((line) => !line.contractId) ? { ...before, lines: before.lines.map((line) => (line.contractId ? line : { ...line, contractId: usual })) } : before))
  }, [usual])

  // What the books will say
  const lineVat = (line: DraftLine) => (line.vatAmount !== null ? readSum(line.vatAmount) : vatInside(readSum(line.amount) ?? "0", line.vatRate))
  const vat = settles ? fromUnits(form.lines.reduce((all, line) => all + toUnits(lineVat(line) ?? "0", SCALE.money), 0n), SCALE.money) : "0.00"
  const repaid = useMemo(() => {
    if (!operation || !open || !settles) return []
    return repay(operation, comesIn(kind), form.lines.map((line) => ({ contractId: line.contractId ?? "", amount: readSum(line.amount) ?? "0", repay: line.repay, settlementDocumentId: line.settlementDocumentId })), open)
  }, [form.lines, kind, open, operation, settles])
  const openTotal = (rows: readonly OpenRow[] | undefined) => fromUnits((rows ?? []).reduce((all, one) => all + toUnits(one.left, SCALE.money), 0n), SCALE.money)
  const debtNow = openTotal(open?.debts), advanceNow = openTotal(open?.advances)
  const moved = settlementChange(repaid)
  /** Our places before this payment and after it: what a posted one has already moved is put back first. */
  const places = useMemo(() => {
    if (!operation || total === null) return []
    const moves = cashMoves(kind, operation, form, total, form.lines.map((line) => ({ amount: readSum(line.amount) ?? "0", vatAmount: (line.vatAmount !== null ? readSum(line.vatAmount) : vatInside(readSum(line.amount) ?? "0", line.vatRate)) ?? "0" })))
    const stood = saved?.state === "posted" ? cashMoves(kind, saved.operation, saved, saved.amount, saved.lines) : []
    const signed = (rows: typeof moves, id: string) => rows.filter((one) => one.bankAccountId === id).reduce((all, one) => all + (one.direction === "in" ? 1n : -1n) * toUnits(one.amount, SCALE.money), 0n)
    return moves.map(({ bankAccountId, amount }) => {
      const before = toUnits(start.places[bankAccountId] ?? "0", SCALE.money) - signed(stood, bankAccountId)
      return { id: bankAccountId, amount, before: fromUnits(before, SCALE.money), after: fromUnits(before + signed(moves, bankAccountId), SCALE.money) }
    })
  }, [form, kind, operation, saved, start.places, total])
  /** The payment is of two of our accounts: the goods go through one, the VAT through the other (rules D-31, D-31a, D-31b). */
  const divided = operation !== null && throughDeposit({ kind, operation, vatFromDeposit: form.vatFromDeposit })
  /** What the month may take after it (rules P-04, D-26v): by the sum and the rate of what each invoice gets. A posted payment is in that figure already. */
  const taken = useMemo(() => {
    if (kind !== "bank_out" || operation !== "supplier_payment" || posted || !open?.toTake) return null
    const parts = repayByLine(operation, false, form.lines.map((line) => ({ contractId: line.contractId ?? "", amount: readSum(line.amount) ?? "0", repay: line.repay, settlementDocumentId: line.settlementDocumentId })), open)
    const more = parts.reduce((all, one) => all + (one.debtKind === "debt" ? toUnits(vatInside(one.amount.replace("-", ""), form.lines[one.line]?.vatRate ?? "none"), SCALE.money) : 0n), 0n)
    return more > 0n ? { before: open.toTake, after: fromUnits(toUnits(open.toTake, SCALE.money) + more, SCALE.money) } : null
  }, [form.lines, kind, open, operation, posted])
  const contractName = form.lines.length ? contracts.find((one) => one.id === form.lines[0].contractId && !one.without)?.name ?? "" : ""
  /** «Назначение платежа» in the program's own words, until a person writes their own. */
  const suggested = () => {
    if (!operation || !isSum(total)) return ""
    if (!settles) return operation === "bank_fee" ? t("purpose.fee") : operation === "tax" ? t("purpose.tax") : op?.other ? t("purpose.own") : ""
    const about = settles === "other" ? "contract" : op?.back ? "back" : comesIn(kind) ? "came" : "went"
    return [contractName ? t(`purpose.${about}Of`, { contract: contractName }) : t(`purpose.${about}`), isSum(vat) ? t("purpose.vat", { vat: formatFigure(vat, SCALE.money) }) : ""].filter(Boolean).join(", ")
  }
  const purpose = form.purpose ?? suggested()

  const check = (): Wrong[] => {
    if (!operation) return [{ field: "operation", problem: "required" }]
    const found: Wrong[] = []
    if (!form.legalEntityId) found.push({ field: "legalEntityId", problem: "required" })
    form.lines.forEach((line, index) => {
      if (!settles) return
      if (readSum(line.amount) === null) found.push({ field: "amount", line: index + 1, problem: "number" })
      const inside = lineVat(line)
      if (inside === null) found.push({ field: "vatAmount", line: index + 1, problem: "number" })
      else if (toUnits(inside, SCALE.money) > toUnits(readSum(line.amount) ?? "0", SCALE.money)) found.push({ field: "vatAmount", line: index + 1, problem: "tooMuch" })
    })
    if (!settles && readSum(form.amount) === null) found.push({ field: "amount", problem: "number" })
    const known = paymentProblems(kind, operation, { ...form, amount: readSum(form.amount) ?? "0", lines: form.lines.map((line) => ({ ...line, amount: readSum(line.amount) ?? "0" })) })
    return [...found, ...known.filter((one) => !found.some((other) => other.field === one.field && other.line === one.line))]
  }
  const has = (field: FormField, line?: number) => wrong.some((one) => one.field === field && (line === undefined || one.line === undefined || one.line === line))
  const problemOf = (field: FormField, line?: number) => wrong.find((one) => one.field === field && (line === undefined || one.line === undefined || one.line === line))?.problem ?? null

  const body = () => ({
    legalEntityId: form.legalEntityId, date: form.date, operation: operation as string, bankAccountId: form.bankAccountId, otherBankAccountId: form.otherBankAccountId, counterpartyId: form.counterpartyId, ...(op?.person ? { personId: form.personId } : {}), ...(settles ? {} : { amount: form.amount }),
    paperNumber: form.paperNumber, paperDate: form.paperDate || null, purpose, comment: form.comment, ...(form.cashFlowItemId === undefined ? {} : { cashFlowItemId: form.cashFlowItemId }), moneyAccount: form.moneyAccount, costAccount: form.costAccount, costItemId: form.costItemId,
    vatDue: form.vatDue, vatPayment: form.vatPayment, vatFromDeposit: form.vatFromDeposit, bankConfirmed: form.bankConfirmed, orderWords: form.orderWords, ...(!saved && start.line ? { statementLineId: start.line.id } : {}),
    invoiceId: operation === "customer_payment" ? form.invoice?.id ?? null : null, ...(!saved && start.crm?.takes && form.invoice?.id === start.crm.invoice.id ? { takesPaymentId: start.crm.takes.id } : {}),
    lines: settles ? form.lines.map((line) => ({
      contractId: line.contractId, amount: line.amount, vatRate: line.vatRate, vatKind: line.vatKind, ...(line.vatAmount === null ? {} : { vatAmount: line.vatAmount }), repay: line.repay, settlementDocumentId: line.repay === "document" ? line.settlementDocumentId : null,
      debtAccount: line.debtAccount, advanceAccount: line.advanceAccount, ...(form.lines.length > 1 ? { cashFlowItemId: line.cashFlowItemId } : {}),
    })) : [],
  })
  const refused = (error: unknown) => {
    if (error instanceof ErpError && error.code === "PAYMENT_FIELD") {
      const { field, problem, line } = error.more as { field: FormField; problem?: string; line?: number }
      setWrong([{ field, problem: problem ?? "required", ...(line ? { line } : {}) }])
      return
    }
    setFailed(problemText(error))
  }
  /** «Записать» or «Провести»: null — something is missing, and it is said where it stands. */
  const write = async (how: "write" | "post"): Promise<PaymentCard | null> => {
    if (busy) return null
    // A draft is kept with what there is; a posted one is always written whole.
    const all = check()
    const stops = how === "post" || posted ? all : all.filter((one) => one.problem !== "required" || one.field === "operation" || one.field === "legalEntityId" || one.field === "bankAccountId")
    setWrong(stops)
    if (stops.length) return null
    setBusy(true)
    setFailed("")
    key.current ??= pressKey()
    try {
      const sent = { ...body(), key: key.current, ...(how === "post" ? { post: true } : {}) }
      const { payment } = saved
        ? await erpRequest<{ payment: PaymentCard }>(`/payments/${kind}/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...sent, updatedAt: saved.updatedAt } })
        : await erpRequest<{ payment: PaymentCard }>(`/payments/${kind}`, { method: "POST", body: sent })
      key.current = null
      setDirty(false)
      if (saved) setForm(formOf(kind, start, payment, asked))
      await onSaved(payment)
      return payment
    } catch (error) {
      refused(error)
      return null
    } finally {
      setBusy(false)
    }
  }
  const press = async (action: PaymentAction): Promise<boolean> => {
    if (!saved || busy) return false
    setBusy(true)
    setFailed("")
    try {
      const { payment } = await erpRequest<{ payment: PaymentCard }>(`/payments/${kind}/${encodeURIComponent(saved.id)}/state`, { method: "POST", body: { action, key: pressKey() } })
      setForm(formOf(kind, start, payment, asked))
      setDirty(false)
      await onSaved(payment)
      return true
    } catch (error) {
      refused(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  /** A contract written on the way: it stands in the payment at once. */
  const addContract = async (input: { without: true } | { number: string; date: string | null; validTo: string | null }): Promise<boolean> => {
    if (!settles || !form.counterpartyId || busy) return false
    setBusy(true)
    setFailed("")
    try {
      const { contract } = await erpRequest<{ contract: Contract }>("/payments/contract", { method: "POST", body: { kind: settles, legalEntityId: form.legalEntityId, counterpartyId: form.counterpartyId, ...input } })
      setRead((before) => before && { ...before, open: { ...before.open, contracts: [...before.open.contracts, contract] } })
      setForm((before) => ({ ...before, lines: before.lines.map((line) => (line.repay === "document" ? line : { ...line, contractId: contract.id })) }))
      forget("contractId")
      return true
    } catch (error) {
      setFailed(problemText(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  return {
    kind, start, saved, form, operation, op, settles, side: settles ? settlementSide(settles) : null, posted, marked, busy, failed, dirty, wrong, has, problemOf, editable: start.mayWrite && !marked,
    commands: start.mayWrite ? paymentCommands(saved?.state ?? null) : [], operations: offeredOperations(kind, start.accounts.length),
    open: open ?? (place ? null : NO_OPEN), reread: () => setAgain((times) => times + 1), contracts, usual, payFor, picked, total, typedTotal, vat, lineVat, repaid, debtNow, advanceNow, moved, places, purpose, divided, taken, deposits: depositsOf(start, form.legalEntityId, form.bankAccountId),
    change, takeFromDeposit, changeLine, chooseOperation, chooseOrganization, chooseParty, chooseVat, confirmRates, mixed, say, check, setWrong, write, press, addContract,
    addLine: () => { touched(); setForm((before) => ({ ...before, lines: [...before.lines, { ...freshLine(), contractId: usual, vatKind: before.lines[0]?.vatKind ?? null, vatRate: before.lines[0]?.vatRate ?? "none" }] })) },
    removeLine: (line: string) => { touched(); setWrong([]); setForm((before) => { const left = before.lines.filter((one) => one.key !== line); return { ...before, lines: left.length ? left : [freshLine()] } }) },
  }
}
