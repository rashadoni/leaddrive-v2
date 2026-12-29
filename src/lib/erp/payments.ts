/**
 * The four documents of money as they are written (ERP card 032; rules D-04–D-08, D-10–D-12, D-25, D-27, D-28, D-34a, D-35): which
 * fields each kind of operation has, what keeps a payment from being posted, and what its money pays off. Read by the
 * screen and the server alike, so what the screen shows is what the books will say. The entries of a payment are card 033's.
 */
import { z } from "zod"
import { MAX_AMOUNT, SCALE, VAT_RATES, fromUnits, readNumber, toUnits, type VatRate } from "@/lib/erp/document-math"
import { DOCUMENT_DATE, type DocumentState } from "@/lib/erp/documents"
import type { ContractKind } from "@/lib/erp/contracts"
import { MONEY_OPERATIONS, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"

/** «Вид оплаты» («Ödəniş növü», rule D-27): there is no 20 % here, and nobody fills it in but a person. */
export const VAT_KINDS = ["vat18", "vat0", "exempt"] as const
export type VatKind = (typeof VAT_KINDS)[number]
/** The rate that goes with it in the simple look; the accountant's sheet keeps the two apart, as the program does. */
export const RATE_OF_KIND: Record<VatKind, VatRate> = { vat18: "18", vat0: "0", exempt: "none" }

/** «Погашение задолженности» (rule D-28): «Автоматически», «По документу», «Не погашать». */
export const REPAY_WAYS = ["auto", "document", "none"] as const
export type RepayWay = (typeof REPAY_WAYS)[number]

/**
 * What an operation is about. `settles` — whose debt it touches; `back` — the money of an earlier payment comes back;
 * `other` — the second place of our own money; `moves: false` — the twin of a document that has already moved the money (rules
 * D-21–D-23a): it is posted and writes nothing; `counter` — «Счёт дебета» or «Счёт кредита» is the accountant's.
 */
export interface OperationForm { settles: ContractKind | null; back?: true; other?: "bank" | "ourBank"; moves: boolean; counter: boolean; /** «Alan» is asked though there is no debt. */ party?: true; /** It is with an employee, not with a company (card 047i). */ person?: true }
const settling = (settles: ContractKind, back?: true): OperationForm => ({ settles, moves: true, counter: false, ...(back ? { back } : {}) })
export const OPERATION_FORMS: Record<MoneyOperation, OperationForm> = {
  supplier_payment: settling("supplier"), supplier_refund: settling("supplier", true),
  customer_payment: settling("customer"), customer_refund: settling("customer", true),
  other_settlement: settling("other"),
  own_transfer: { settles: null, other: "ourBank", moves: true, counter: false },
  from_own_account: { settles: null, other: "ourBank", moves: false, counter: false },
  to_bank: { settles: null, other: "bank", moves: true, counter: false },
  from_bank: { settles: null, other: "bank", moves: true, counter: false },
  cash_deposit: { settles: null, moves: false, counter: false },
  cash_withdrawal: { settles: null, moves: false, counter: false },
  tax: { settles: null, moves: true, counter: true },
  bank_fee: { settles: null, moves: true, counter: true, party: true },
  // «Təhtəlhesab şəxsə köçürmə» and what he brings back (card 047i): his account is the document's, as the program puts it.
  accountable_given: { settles: null, moves: true, counter: true, person: true },
  accountable_back: { settles: null, moves: true, counter: true, person: true },
  // «Xarici valyutanın əldə edilməsi» and its sale (card 047j): written on the page of currency, with a rate.
  currency_buy: { settles: null, other: "ourBank", moves: true, counter: false },
  currency_sell: { settles: null, other: "ourBank", moves: true, counter: false },
  other_in: { settles: null, moves: true, counter: true },
  other_out: { settles: null, moves: true, counter: true },
}
/** Currency is bought and sold on its own page (card 047j): the form of a payment does not have it. */
export const operationsOf = (kind: MoneyKind): readonly MoneyOperation[] => (MONEY_OPERATIONS[kind] as readonly MoneyOperation[]).filter((one) => one !== "currency_buy" && one !== "currency_sell")
export const hasOperation = (kind: MoneyKind, operation: string): operation is MoneyOperation => (operationsOf(kind) as readonly string[]).includes(operation)
/** «Перевод на другой счет организации» is there when there is another account to move to (rule D-10). */
export const offeredOperations = (kind: MoneyKind, ourAccounts: number): MoneyOperation[] => operationsOf(kind).filter((one) => OPERATION_FORMS[one].other !== "ourBank" || ourAccounts > 1)
export const isBank = (kind: MoneyKind): boolean => kind === "bank_in" || kind === "bank_out"
/** The side of the books «Прочие расчеты» stand on: 531.01 by themselves, whichever way the money goes (rule D-25). */
export const settlementSide = (settles: ContractKind): "supplier" | "customer" => (settles === "customer" ? "customer" : "supplier")

// «Сумма НДС»

/** The VAT that is inside a sum of this rate, to the kopeck; without VAT — nothing. */
export function vatInside(amount: string, rate: VatRate): string {
  const percent = rate === "none" ? 0n : BigInt(rate)
  const units = toUnits(amount, SCALE.money)
  if (percent === 0n || units <= 0n) return "0.00"
  const whole = 100n + percent
  return fromUnits((units * percent * 2n + whole) / (whole * 2n), SCALE.money)
}

// «Списать НДС с депозитного счета»

/** «ƏDV-nin depozit hesabı»: the account the tick itself puts, whatever the kind of the bank account says (rules D-31, A-60a). */
export const DEPOSIT_VAT_ACCOUNT = "224.04.1"
export interface DepositAsked { kind: MoneyKind; operation: MoneyOperation; vatFromDeposit?: boolean }
/** The one of the two operations at the bank whose VAT the deposit account may take part in: ours to a supplier (rules D-30, D-31), a buyer's to us (rule D-31a). */
export const mayDivide = (kind: MoneyKind, operation: MoneyOperation | null): boolean => kind === "bank_out" ? operation === "supplier_payment" : kind === "bank_in" && operation === "customer_payment"
/** Whether the VAT of this payment goes through the deposit account; of every other payment the tick says nothing. */
export const throughDeposit = ({ kind, operation, vatFromDeposit }: DepositAsked): boolean => vatFromDeposit === true && mayDivide(kind, operation)
export interface DividedLine { amount: string; vatAmount?: string }
/**
 * How much of a payment goes through the deposit account. Of ours it is 18/118 of the sum of each line, whatever its rate, «Сумма НДС» and «Это
 * оплата НДС» say (rules D-31b, D-31v); of a buyer's it is the VAT the payment names, «Сумма НДС» (rule D-31a). The rest, with the kopeck, is the
 * payment's own account's.
 */
export const depositShare = (operation: string, lines: readonly DividedLine[]): string =>
  fromUnits(lines.reduce((all, line) => all + toUnits(operation === "customer_payment" ? line.vatAmount ?? "0" : vatInside(line.amount, "18"), SCALE.money), 0n), SCALE.money)
/** What of a payment went through one of our accounts: the whole of it, or its part when the VAT went through the deposit one. */
export function partOn(accountId: string | null, one: { kind: MoneyKind; operation: string; vatFromDeposit?: boolean; otherBankAccountId: string | null; amount: string }, lines: readonly DividedLine[]): string {
  if (!one.otherBankAccountId || !throughDeposit({ ...one, operation: one.operation as MoneyOperation })) return one.amount
  const vat = depositShare(one.operation, lines)
  return accountId === one.otherBankAccountId ? vat : fromUnits(toUnits(one.amount, SCALE.money) - toUnits(vat, SCALE.money), SCALE.money)
}

// What a person writes

const id = z.string().trim().min(1).max(64)
const code = z.string().trim().min(1).max(40)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => { const at = new Date(`${text}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text })
const sum = z.string().max(40).transform((text, ctx) => {
  const read = text.trim() ? readNumber(text) : "0"
  if (read === null || read.startsWith("-") || toUnits(read, SCALE.money) > toUnits(MAX_AMOUNT, SCALE.money)) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "sum" }); return z.NEVER }
  return fromUnits(toUnits(read, SCALE.money), SCALE.money)
})
export const PURPOSE_MAX = 500
export const paymentLineSchema = z.object({
  contractId: id.nullable().default(null), amount: sum, vatRate: z.enum(VAT_RATES).default("none"), vatKind: z.enum(VAT_KINDS).nullable().default(null),
  /** Left out, the program counts it from the sum and the rate. */
  vatAmount: sum.optional(),
  repay: z.enum(REPAY_WAYS).default("auto"), settlementDocumentId: id.nullable().default(null),
  debtAccount: code.nullable().default(null), advanceAccount: code.nullable().default(null), cashFlowItemId: id.nullable().optional(),
}).strict()
export type PaymentLineInput = z.input<typeof paymentLineSchema>
const words = z.string().trim().max(200).default("")
export const paymentSchema = z.object({
  legalEntityId: id, date: z.string().regex(DOCUMENT_DATE).optional(), operation: z.string().max(40),
  bankAccountId: id.nullable().default(null), otherBankAccountId: id.nullable().default(null), counterpartyId: id.nullable().default(null), personId: id.nullable().default(null),
  /** Of an operation without a debt; of the others — the sum of the lines. */
  amount: sum.optional(),
  /** «По документу №», «от»: the bank's own paper. */
  paperNumber: z.string().trim().max(40).default(""), paperDate: day.nullable().default(null),
  purpose: z.string().trim().max(PURPOSE_MAX).default(""), comment: z.string().trim().max(1000).default(""),
  /** Left out — the program puts the article of the operation; null — a person emptied it (rule A-62a). */
  cashFlowItemId: id.nullable().optional(),
  moneyAccount: code.nullable().default(null), costAccount: code.nullable().default(null), costItemId: id.nullable().default(null),
  vatDue: z.boolean().default(false), vatPayment: z.boolean().default(false), vatFromDeposit: z.boolean().default(false), bankConfirmed: z.boolean().default(false),
  /** «Реквизиты печатной формы» of a cash order: from whom or to whom, on what ground, what is attached. */
  orderWords: z.object({ person: words, basis: words, attached: words }).strict().default({ person: "", basis: "", attached: "" }),
  lines: z.array(paymentLineSchema).max(100).default([]),
  /** The line of the bank's statement this payment is (card 034a). Left out, a payment keeps the one it has while its account and sum are the bank's. */
  statementLineId: id.optional(),
  /** «Счет на оплату» (card 036, rule CH-04): the CRM invoice the money came for; null — none; left out — as it stands. */
  invoiceId: id.nullable().optional(),
  /** The payment of the CRM a new document takes into the books (rule CH-08). */
  takesPaymentId: id.optional(),
  post: z.boolean().optional(), key: z.string().trim().min(8).max(80).optional(),
}).strict()
export type PaymentInput = z.output<typeof paymentSchema>
export type PaymentDraft = z.input<typeof paymentSchema>
export const paymentPatchSchema = paymentSchema.extend({ updatedAt: z.string().datetime().optional() }).strict()

/** What a payment is worth: its lines, or the one sum of an operation without a debt. */
export function paymentTotal(operation: MoneyOperation, input: { amount?: string | null; lines: readonly { amount: string }[] }): string {
  if (!OPERATION_FORMS[operation].settles) return input.amount || "0.00"
  return fromUnits(input.lines.reduce((all, line) => all + toUnits(line.amount, SCALE.money), 0n), SCALE.money)
}

export type PaymentField = "counterpartyId" | "personId" | "amount" | "contractId" | "vatKind" | "settlementDocumentId" | "bankAccountId" | "otherBankAccountId" | "costAccount"
export interface PaymentProblem { field: PaymentField; problem: "required" | "same"; line?: number }
/**
 * What the program does not post a payment without, the first one in the order of the form (rules D-25, D-27): a draft may be
 * kept with any of them. What is left on the account is not asked about at all (rule D-35), nor an empty article (A-62a).
 */
export function paymentProblems(kind: MoneyKind, operation: MoneyOperation, input: {
  bankAccountId?: string | null; otherBankAccountId?: string | null; counterpartyId?: string | null; personId?: string | null; amount?: string | null; costAccount?: string | null; vatFromDeposit?: boolean
  lines: readonly { contractId?: string | null; amount: string; vatKind?: VatKind | null; repay?: RepayWay; settlementDocumentId?: string | null }[]
}): PaymentProblem[] {
  const form = OPERATION_FORMS[operation]
  const found: PaymentProblem[] = []
  const need = (field: PaymentField, value: unknown, line?: number) => { if (!value) found.push({ field, problem: "required", ...(line ? { line } : {}) }) }
  if (isBank(kind)) need("bankAccountId", input.bankAccountId)
  if (form.settles || form.party) need("counterpartyId", input.counterpartyId)
  if (form.person) need("personId", input.personId)
  const positive = (text: string | null | undefined) => Boolean(text) && toUnits(text as string, SCALE.money) > 0n
  if (form.settles) {
    if (!input.lines.length) need("amount", null, 1)
    input.lines.forEach((line, index) => {
      need("amount", positive(line.amount), index + 1)
      need("contractId", line.contractId, index + 1)
      need("vatKind", line.vatKind, index + 1)
      if (line.repay === "document") need("settlementDocumentId", line.settlementDocumentId, index + 1)
    })
  } else {
    need("amount", positive(input.amount))
  }
  if (form.other && operation !== "from_own_account" || throughDeposit({ kind, operation, vatFromDeposit: input.vatFromDeposit })) {
    need("otherBankAccountId", input.otherBankAccountId)
    if (input.otherBankAccountId && input.otherBankAccountId === input.bankAccountId) found.push({ field: "otherBankAccountId", problem: "same" })
  }
  if (form.counter) need("costAccount", input.costAccount)
  return found
}

// «Погашение»: what the money pays off

/** An invoice that is not paid in full, or an advance that is not used up: what stands on it now. */
export interface OpenSum { documentId: string; contractId: string; /** With the time: of two on one day the earlier is the first. */ date: string; left: string }
/** An invoice of this contract that something was paid for: money that comes back opens its debt again. */
export interface PaidSum { documentId: string; contractId: string; date: string; paid: string }
export interface Standing { debts: readonly OpenSum[]; advances: readonly OpenSum[]; paid: readonly PaidSum[] }
/** A movement of the book of debts: above zero — the debt or the advance grows. `documentId: null` — the payment itself. */
export interface Repaid { contractId: string; documentId: string | null; debtKind: "debt" | "advance"; amount: string }
/** The same with the line of the payment it came from: the line names the accounts and the article of its entry. */
export interface RepaidByLine extends Repaid { line: number }

interface Purse { debts: { of: OpenSum; left: bigint }[]; advances: { of: OpenSum; left: bigint }[]; paid: { of: PaidSum; left: bigint }[] }
const earliest = <T extends { of: { date: string; documentId: string } }>(rows: T[]): T[] => rows.sort((a, b) => (a.of.date < b.of.date ? -1 : a.of.date > b.of.date ? 1 : a.of.documentId < b.of.documentId ? -1 : 1))
const units = (text: string) => toUnits(text, SCALE.money)

/**
 * What the lines of a payment do to the debts, one after another (rules D-28, D-34a). «Автоматически» takes the oldest invoice of the
 * contract first; what no invoice takes is an advance, and its document is the payment. «По документу» pays the named
 * invoice, «Не погашать» none. Money that comes back takes from the advances first, and then opens the debt of the invoice
 * that was paid last. «Прочие расчеты» have no invoices: the sum stands on the payment.
 */
export function repay(operation: MoneyOperation, into: boolean, lines: readonly { contractId: string; amount: string; repay: RepayWay; settlementDocumentId?: string | null }[], standing: Standing): Repaid[] {
  const together: Repaid[] = []
  for (const { contractId, documentId, debtKind, amount } of repayByLine(operation, into, lines, standing)) {
    const one: Repaid = { contractId, documentId, debtKind, amount }
    const same = together.find((other) => other.contractId === one.contractId && other.documentId === one.documentId && other.debtKind === one.debtKind)
    if (same) same.amount = fromUnits(units(same.amount) + units(one.amount), SCALE.money)
    else together.push(one)
  }
  return together
}
export function repayByLine(operation: MoneyOperation, into: boolean, lines: readonly { contractId: string; amount: string; repay: RepayWay; settlementDocumentId?: string | null }[], standing: Standing): RepaidByLine[] {
  const form = OPERATION_FORMS[operation]
  if (!form.settles) return []
  const purse: Purse = {
    debts: earliest(standing.debts.map((of) => ({ of, left: units(of.left) }))), advances: earliest(standing.advances.map((of) => ({ of, left: units(of.left) }))),
    paid: earliest(standing.paid.map((of) => ({ of, left: units(of.paid) }))).reverse(),
  }
  const made: RepaidByLine[] = []
  for (const [at, line] of lines.entries()) {
    const put = (contractId: string, documentId: string | null, debtKind: Repaid["debtKind"], sum: bigint) => { if (sum !== 0n) made.push({ line: at, contractId, documentId, debtKind, amount: fromUnits(sum, SCALE.money) }) }
    let left = units(line.amount)
    if (left <= 0n) continue
    if (form.settles === "other") {
      put(line.contractId, null, "debt", into ? left : -left)
      continue
    }
    /** Takes from the sums in their order; what is taken from each goes to `each`. */
    const take = <T extends { of: { documentId: string; contractId: string }; left: bigint }>(rows: readonly T[], each: (row: T, sum: bigint) => void, only?: string | null) => {
      for (const row of rows) {
        if (left === 0n) break
        if (row.left <= 0n || row.of.contractId !== line.contractId || (only && row.of.documentId !== only)) continue
        const sum = row.left < left ? row.left : left
        row.left -= sum
        left -= sum
        each(row, sum)
      }
    }
    const named = line.repay === "document" ? line.settlementDocumentId ?? null : null
    if (!form.back) {
      if (line.repay !== "none") take(purse.debts, (row, sum) => put(line.contractId, row.of.documentId, "debt", -sum), named)
      put(line.contractId, null, "advance", left)
      continue
    }
    if (line.repay === "none") { put(line.contractId, null, "advance", -left); continue }
    take(purse.advances, (row, sum) => put(line.contractId, row.of.documentId, "advance", -sum), named)
    take(purse.paid, (row, sum) => put(line.contractId, row.of.documentId, "debt", sum), named)
    // More than was ever paid here: the debt is open, and there is no invoice to stand on.
    put(line.contractId, null, "debt", left)
  }
  return made
}

// What the money does

export interface CashMove { /** "" — the cash desk. */ bankAccountId: string; direction: "in" | "out"; amount: string }
/** Where the money of a payment came to and left from: both places of our own when it only changed them, both accounts when the VAT goes through the deposit one. */
export function cashMoves(kind: MoneyKind, operation: MoneyOperation, input: { bankAccountId: string | null; otherBankAccountId: string | null; vatFromDeposit?: boolean }, amount: string, lines: readonly DividedLine[] = []): CashMove[] {
  const form = OPERATION_FORMS[operation]
  if (!form.moves || units(amount) <= 0n) return []
  const into = kind.endsWith("_in")
  if (throughDeposit({ kind, operation, vatFromDeposit: input.vatFromDeposit }) && input.otherBankAccountId) {
    const vat = depositShare(operation, lines)
    return [{ bankAccountId: input.bankAccountId ?? "", amount: fromUnits(units(amount) - units(vat), SCALE.money) }, { bankAccountId: input.otherBankAccountId, amount: vat }]
      .flatMap((one) => (units(one.amount) > 0n ? [{ ...one, direction: into ? "in" as const : "out" as const }] : []))
  }
  const own: CashMove = { bankAccountId: input.bankAccountId ?? "", direction: into ? "in" : "out", amount }
  return form.other && input.otherBankAccountId ? [own, { bankAccountId: input.otherBankAccountId, direction: into ? "out" : "in", amount }] : [own]
}

/** What a payment may be told: as every document, without «Создать на основании» until there is something to make. */
export type PaymentCommand = "write" | "post" | "unpost" | "mark" | "unmark"
export function paymentCommands(state: DocumentState | null): PaymentCommand[] {
  if (state === null) return ["write", "post"]
  if (state === "marked") return ["unmark"]
  return state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"]
}

/** «Təhtəlhesab şəxslərlə hesablaşmalar»: what an employee holds of ours stands on the debit, what we owe him — on the credit (card 047i, rule D-12.1). */
export const ACCOUNTABLE_ACCOUNT = "244.01"
/** «Счет дебета» the program puts by itself (rules D-20, D-24): other taxes and fees, other operating costs. A person changes it. */
export const COUNTER_ACCOUNT: Partial<Record<MoneyOperation, string>> = { tax: "521.10", bank_fee: "731.10", accountable_given: ACCOUNTABLE_ACCOUNT, accountable_back: ACCOUNTABLE_ACCOUNT }
/** Whether the form has «Получатель» or «Плательщик»: needed where there is a debt and of a bank's fee, free of the others that have a counter account. */
export const asksParty = (operation: MoneyOperation): boolean => Boolean(OPERATION_FORMS[operation].settles) || OPERATION_FORMS[operation].counter && !OPERATION_FORMS[operation].person

// What a payment is for, as a person says it: the lines of the document follow

/** «С самого старого долга», the invoices that were pressed, «это аванс»; null — the accountant divided it another way. */
export type PayFor = "oldest" | "picked" | "advance"
export interface PayForLine { contractId: string | null; amount: string; repay: RepayWay; settlementDocumentId: string | null }
export function payForOf(lines: readonly PayForLine[]): PayFor | null {
  if (!lines.length || lines.every((line) => line.repay === "auto")) return "oldest"
  if (lines.every((line) => line.repay === "none")) return lines.length === 1 ? "advance" : null
  // What no pressed invoice takes stands last, as an advance.
  return lines.every((line, index) => line.repay === "document" || (line.repay === "none" && index === lines.length - 1)) ? "picked" : null
}
/**
 * The lines of a payment said in words. `total` — what was typed; of pressed invoices with nothing typed it is their sum. A
 * line has one contract, so money that goes to invoices of two contracts is two lines.
 */
export function linesFor(payFor: PayFor, asked: { total: string | null; picked?: readonly string[]; contractId: string | null }, debts: readonly OpenSum[]): PayForLine[] {
  const whole = asked.total === null ? null : units(asked.total)
  const byAge = [...debts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.documentId < b.documentId ? -1 : 1))
  const line = (contractId: string | null, amount: bigint, repay: RepayWay, settlementDocumentId: string | null = null): PayForLine => ({ contractId, amount: fromUnits(amount, SCALE.money), repay, settlementDocumentId })
  if (payFor === "advance") return [line(asked.contractId, whole ?? 0n, "none")]
  if (payFor === "picked") {
    const picked = byAge.filter((one) => asked.picked?.includes(one.documentId))
    let left = whole ?? picked.reduce((all, one) => all + units(one.left), 0n)
    const lines: PayForLine[] = []
    for (const one of picked) {
      const sum = units(one.left) < left ? units(one.left) : left
      if (sum <= 0n) continue
      left -= sum
      lines.push(line(one.contractId, sum, "document", one.documentId))
    }
    if (left > 0n) lines.push(line(picked.at(-1)?.contractId ?? asked.contractId, left, "none"))
    return lines.length ? lines : [line(asked.contractId, whole ?? 0n, "auto")]
  }
  let left = whole ?? 0n
  const sums = new Map<string, bigint>()
  for (const one of byAge) {
    if (left <= 0n) break
    const sum = units(one.left) < left ? units(one.left) : left
    sums.set(one.contractId, (sums.get(one.contractId) ?? 0n) + sum)
    left -= sum
  }
  if (!sums.size) return [line(asked.contractId, whole ?? 0n, "auto")]
  // More than all the debts: the rest is an advance under the contract asked about, or under the last one that was paid.
  const last = asked.contractId && sums.has(asked.contractId) ? asked.contractId : [...sums.keys()].at(-1)!
  sums.set(last, sums.get(last)! + left)
  return [...sums].map(([contractId, sum]) => line(contractId, sum, "auto"))
}

/** What a payment changes between us and the counterparty: the debt grows below zero when it is paid. */
export function settlementChange(repaid: readonly Repaid[]): { debt: string; advance: string } {
  const sum = (kind: Repaid["debtKind"]) => fromUnits(repaid.filter((one) => one.debtKind === kind).reduce((all, one) => all + units(one.amount), 0n), SCALE.money)
  return { debt: sum("debt"), advance: sum("advance") }
}

/**
 * What a document of a journal does to the money that is looked at: comes, leaves, only changes our own place (`within`), or moves
 * nothing — its twin does (`none`). Money taken to the bank or from it is one document of the cash desk, and the bank shows it from its own side.
 */
export function rowWay(journal: "bank" | "cash", row: { kind: MoneyKind; operation: MoneyOperation; otherBankAccountId: string | null }, account = ""): "in" | "out" | "within" | "none" {
  if (!OPERATION_FORMS[row.operation].moves) return "none"
  if (journal === "bank" && !isBank(row.kind)) return row.kind === "cash_in" ? "out" : "in"
  // Currency bought or sold changes its place among ours too (card 047j).
  if (row.operation === "own_transfer" || row.operation === "currency_buy" || row.operation === "currency_sell") return !account ? "within" : row.otherBankAccountId === account ? "in" : "out"
  return row.kind.endsWith("_in") ? "in" : "out"
}

/**
 * «Сумма НДС» of a line between what the line pays (rules D-26, D-28a, D-29): each part by its own sum and the rate of the line,
 * to the kopeck, and the last one takes what is left — an advance stands last. The parts always make the whole.
 */
export function vatOfParts(vatAmount: string, rate: VatRate, parts: readonly string[]): string[] {
  let left = units(vatAmount)
  return parts.map((part, index) => {
    const own = units(vatInside(part, rate))
    const taken = index === parts.length - 1 ? left : own < left ? own : left
    left -= taken
    return fromUnits(taken, SCALE.money)
  })
}
/**
 * What the money of a buyer makes due to the budget, by the same parts (rules C-04, D-26v): «Сумма НДС» as it stands in the payment — and
 * of a sum «Без НДС» 18 % on top of it, as the program does, though its form shows 0,00.
 */
export const vatDueOfParts = (vatAmount: string, rate: VatRate, parts: readonly string[]): string[] =>
  rate === "none" ? parts.map((part) => fromUnits((units(part) * 36n + 100n) / 200n, SCALE.money)) : vatOfParts(vatAmount, rate, parts)
