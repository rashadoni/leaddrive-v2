/**
 * What every document of the books shares (ERP card 014): the number with the organization's prefix, the date with
 * the time, the three states, the price mode, the lines with «% НДС», «НДС», «Всего». Read by the screen and the
 * server alike; each document (card 015 on) adds its own fields to this frame.
 */
import { z } from "zod"
import { ADVANCE_MODES } from "@/lib/erp/advance-offset"
import { fromUnits, lineFigures, PRICE_MODES, SCALE, toUnits, VAT_RATES, type LineFigures, type LineProblem, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import { isMoneyKind, type MoneyKind } from "@/lib/erp/money-documents"

/**
 * The kinds of documents, each with its own counter of numbers: «Поступление (акты, накладные)» (card 015),
 * «Реализация (акт, накладная)» (016); without a counterparty (017): «Оприходование товаров», «Списание товаров»,
 * «Требование-накладная», and «Ввод остатков» of goods; «Перемещение товаров» and «Инвентаризация товаров» (018).
 */
export const DOCUMENT_KINDS = ["receipt", "sale", "transfer", "surplus", "writeoff", "requisition", "opening", "stocktaking"] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
/**
 * What follows an invoice (card 040, rule V-01): the goods a buyer brings back, the goods that go back to a supplier, a price the supplier
 * changed. Each is made from one invoice and takes everything but the quantities or the new prices from it (`lib/erp/returns.ts`).
 */
export const RETURN_KINDS = ["customer_return", "supplier_return", "receipt_correction"] as const
export type ReturnKind = (typeof RETURN_KINDS)[number]
export const isReturnKind = (kind: string): kind is ReturnKind => (RETURN_KINDS as readonly string[]).includes(kind)
/**
 * «Отчёт производства за смену» (card 047a, rules B-491–B-499b): one document takes the materials off the warehouse and brings what the workshop made
 * of them. It has three tables of lines and a composition behind them — `lib/erp/production.ts`.
 */
export const PRODUCTION_KIND = "production"
export type ProductionKind = typeof PRODUCTION_KIND
export const PRODUCTION_PAGE = "/warehouse/production"
/** Everything the warehouse sees among its documents. */
export type StockKind = DocumentKind | ReturnKind | ProductionKind
/** The kinds that live in «Склад»: their routes ask the warehouse's right. */
export const WAREHOUSE_DOCUMENT_KINDS: readonly DocumentKind[] = DOCUMENT_KINDS
export const isWarehouseKind = (kind: string): kind is DocumentKind => (WAREHOUSE_DOCUMENT_KINDS as readonly string[]).includes(kind)
/** The kinds whose posting is there so far. */
export const POSTED_KINDS: readonly DocumentKind[] = DOCUMENT_KINDS
/** «Инвентаризация» records the count alone: posted, it moves no goods and makes no entries (rule B-433). */
export const WITHOUT_MOVES: readonly DocumentKind[] = ["stocktaking"]
/**
 * Which way a posted document moves the goods of its lines: «Приход» or «Расход». «Перемещение» does both at once — off
 * the warehouse it leaves, onto the one it goes to (rule B-422).
 */
export const STOCK_DIRECTION: Partial<Record<StockKind, "in" | "out">> = {
  receipt: "in", sale: "out", transfer: "out", surplus: "in", writeoff: "out", requisition: "out", opening: "in", customer_return: "in", supplier_return: "out",
}
/** The kinds made with «Вид операции» (rules B-401, B-411). */
export const OPERATION_KINDS: readonly DocumentKind[] = ["receipt", "sale"]
/** The kinds that are posted only with a counterparty; the others move goods of the organization's own accord. */
export const WITH_COUNTERPARTY: readonly DocumentKind[] = ["receipt", "sale"]
/**
 * What a line of a kind holds besides the item and the quantity: «Цена» with VAT; «Цена» and «Сумма» without it (rule
 * B-442); nothing (B-421, B-452, B-461); the warehouse and «Стоимость» (A-81); «Кол-во учет» beside «Кол-во факт» (B-432).
 */
export type LineForm = "vat" | "price" | "quantity" | "cost" | "count"
export const LINE_FORM: Record<DocumentKind, LineForm> = {
  receipt: "vat", sale: "vat", transfer: "quantity", surplus: "price", writeoff: "quantity", requisition: "quantity", opening: "cost", stocktaking: "count",
}
/** The kinds whose lines have sums. */
export const hasSums = (kind: StockKind): boolean => kind === PRODUCTION_KIND || isReturnKind(kind) || (LINE_FORM[kind] !== "quantity" && LINE_FORM[kind] !== "count")
/** Where a document of each kind is opened. */
export const DOCUMENT_PAGES: Record<DocumentKind, string> = {
  receipt: "/warehouse/receipts", sale: "/warehouse/sales", transfer: "/warehouse/transfers",
  surplus: "/warehouse/surpluses", writeoff: "/warehouse/write-offs", requisition: "/warehouse/requisitions", opening: "/warehouse/opening-stock",
  stocktaking: "/warehouse/stocktakings",
}
/**
 * The document of «Бухгалтерия» beside them (card 027): «Операция», entered by hand, or the storno of another document.
 * It has no goods in its lines and none of the commands above — `lib/erp/operations.ts`; it is named and opened where
 * documents of every kind are.
 */
export const OPERATION_KIND = "operation"
/** «Verilmiş hesab-faktura» of an advance (card 035, rule C-06b): the program makes it from the payment, nobody writes it. */
export const ADVANCE_INVOICE_KIND = "advance_invoice"
/** «Корректировка долга» (card 036, rule R-05): debts and advances that close one another; no money moves. */
export const ADJUSTMENT_KIND = "debt_adjustment"
/** «Акт сверки расчетов» (card 036, rule R-07): it is kept and printed, the books do not know of it. */
export const RECONCILIATION_KIND = "reconciliation"
/** «Взаимозачет НДС» (card 039, rule P-03): one of an organization a month, on its last day. */
export const VAT_OFFSET_KIND = "vat_offset"
/** «Списание НДС» (card 040a, rule P-13): made from a receipt — the VAT of it that will not be taken. */
export const VAT_WRITEOFF_KIND = "vat_writeoff"
/** «Ввод остатков» of a section of the books (card 042, rules A-79–A-86): its section stands in "operation"; the goods have the document `opening` of «Склад». */
export const OPENING_BALANCE_KIND = "opening_balance"
/** «Документ расчётов с контрагентом» (rule A-80): the card the program makes for a row of the balances; it is opened as the row. */
export const SETTLEMENT_KIND = "settlement"
/** «Регламентная операция» (rule D-5.4): the document of an operation of «Закрытие месяца», dated the last second of the month; it opens in the month. */
export const MONTH_OPERATION_KIND = "month_operation"
export const MONTH_CLOSE_PAGE = "/accounting/month"
/**
 * «Принятие к учёту ОС» and what takes the thing off the books (card 047h): the id of the first is the id of the thing itself, so both open its card.
 */
export const ASSET_IN_KIND = "asset_in"
export const ASSET_OUT_KIND = "asset_out"
export const ASSETS_PAGE = "/accounting/assets"
/** «Avans hesabatı» (card 047i): what an employee did with the money he was given. */
export const EXPENSE_REPORT_KIND = "expense_report"
export const ACCOUNTABLE_PAGE = "/accounting/accountable"
/** «Yük gömrük bəyannaməsi (idxal)» and «Əlavə xərclərin mədaxili» (card 047k): what was paid at the border and to a carrier for the goods of an invoice. */
export const LANDED_KIND = "landed_cost"
export const LANDED_PAGE = "/accounting/landed"
/** «Валюта» (ERP card 047j). */
export const CURRENCY_PAGE = "/accounting/currency"
const inForeign = (currency: string | null | undefined) => Boolean(currency) && currency !== "AZN"
/** «Себестоимость выпущенной продукции» of a month (card 047b). */
export const OUTPUT_COST_PAGE = "/accounting/month/output"
export const OPENING_PAGE = "/accounting/settings/opening"
export const RETURNS_PAGE = "/warehouse/returns"
/** «Создать на основании» → what follows this invoice (rules B-405, B-415): opened to be looked at, not written at once. */
/** A receipt in another currency has none yet (card 047j): they are counted in manats. */
export const returnsOf = (kind: DocumentKind, id: string, currency: string | null = null): { kind: ReturnKind; href: string }[] => {
  if (inForeign(currency)) return []
  const open = (one: ReturnKind) => ({ kind: one, href: `${BOOK_PAGES[one]}/new?source=${encodeURIComponent(id)}` })
  return kind === "receipt" ? [open("supplier_return"), open("receipt_correction")] : kind === "sale" ? [open("customer_return")] : []
}
const OF_ACCOUNTING = [OPERATION_KIND, ADVANCE_INVOICE_KIND, ADJUSTMENT_KIND, RECONCILIATION_KIND, VAT_OFFSET_KIND, VAT_WRITEOFF_KIND, OPENING_BALANCE_KIND, SETTLEMENT_KIND, MONTH_OPERATION_KIND, ASSET_IN_KIND, ASSET_OUT_KIND, EXPENSE_REPORT_KIND, LANDED_KIND] as const
type AccountingKind = (typeof OF_ACCOUNTING)[number] | MoneyKind
export type BookKind = StockKind | AccountingKind
export const BOOK_PAGES: Record<BookKind, string> = {
  ...DOCUMENT_PAGES, production: PRODUCTION_PAGE, customer_return: `${RETURNS_PAGE}/customer_return`, supplier_return: `${RETURNS_PAGE}/supplier_return`, receipt_correction: `${RETURNS_PAGE}/receipt_correction`,
  operation: "/accounting/operations", advance_invoice: "/accounting/advance-invoices", debt_adjustment: "/accounting/adjustments", reconciliation: "/accounting/reconciliations", vat_offset: "/accounting/vat", vat_writeoff: "/accounting/vat/writeoff", asset_in: ASSETS_PAGE, landed_cost: LANDED_PAGE, asset_out: ASSETS_PAGE, expense_report: `${ACCOUNTABLE_PAGE}/report`, opening_balance: `${OPENING_PAGE}/document`, settlement: `${OPENING_PAGE}/document`, month_operation: `${MONTH_CLOSE_PAGE}/operation`, bank_in: "/accounting/bank/in", bank_out: "/accounting/bank/out", cash_in: "/accounting/cash/in", cash_out: "/accounting/cash/out",
}
/** The documents that open in «Бухгалтерия» itself: a person without «Склад» opens them too. */
export const ofAccounting = (kind: BookKind): kind is AccountingKind => (OF_ACCOUNTING as readonly string[]).includes(kind) || isMoneyKind(kind)
/**
 * «Создать на основании»: what a document makes, in the program's order (rules B-405, B-425, B-434). The payment and what
 * follows an invoice are not in the list: they are opened to be looked at, not written at once (`paymentsOf`, `returnsOf`).
 */
export const BASED_ON: Record<DocumentKind, readonly DocumentKind[]> = {
  receipt: ["transfer", "sale"], sale: [], transfer: ["requisition"], surplus: [], writeoff: [], requisition: [], opening: [],
  stocktaking: ["surplus", "writeoff"],
}
/** «Создать на основании» → the payments of an invoice (rules B-405, B-415, D-28b): by the bank, and money for a sale by the cash desk too. */
export const paymentsOf = (kind: StockKind, id: string, /** A receipt in currency is paid on its own page (card 047j). */ currency: string | null = null): { kind: MoneyKind; href: string }[] => {
  if (kind === "receipt" && inForeign(currency)) return [{ kind: "bank_out", href: `${CURRENCY_PAGE}/new?operation=supplier_payment&invoice=${encodeURIComponent(id)}` }]
  const open = (money: MoneyKind, operation: string) => ({ kind: money, href: `${BOOK_PAGES[money]}/new?operation=${operation}&invoice=${encodeURIComponent(id)}` })
  switch (kind) {
    case "receipt": return [open("bank_out", "supplier_payment")]
    case "sale": return [open("bank_in", "customer_payment"), open("cash_in", "customer_payment")]
    // The money of a return goes the other way (rules D-19, D-19a).
    case "customer_return": return [open("bank_out", "customer_refund"), open("cash_out", "customer_refund")]
    case "supplier_return": return [open("bank_in", "supplier_refund")]
    default: return []
  }
}
/**
 * «Вид операции», chosen when the document is made (rules B-401, B-411, CH-09): «Товары (накладная)», and of a «Поступление» — «Услуги (акт)»,
 * whose lines are costs: nothing comes to a warehouse.
 */
export const OPERATIONS = ["goods", "services"] as const
export type Operation = (typeof OPERATIONS)[number]
export const isServices = (kind: DocumentKind, operation: Operation | null | undefined): boolean => kind === "receipt" && operation === "services"

/**
 * Three states and no field «Статус» (rule B-302): «не проведён», «проведён», «помечен на удаление». A written
 * document starts not posted; posting is card 015.
 */
export const DOCUMENT_STATES = ["draft", "posted", "marked"] as const
export type DocumentState = (typeof DOCUMENT_STATES)[number]

/**
 * The commands a document offers so far (rule D-1.1): «Записать», «Пометить на удаление / Снять пометку» (014),
 * «Провести», «Провести и закрыть», «Отменить проведение», «Создать на основании» (015). «ДтКт» — 026, «Печать» — 037.
 * A command that is not there is not drawn; a kind not posted yet offers no posting. «Связанные документы» (016) only
 * reads: it stands on every written document, for anyone who sees it, and is not in this list.
 */
export const DOCUMENT_COMMANDS = ["write", "post", "postAndClose", "unpost", "mark", "unmark", "basedOn"] as const
export type DocumentCommand = (typeof DOCUMENT_COMMANDS)[number]

/** What the person can press on a document of this kind in this state; null — a new one. */
export function commandsOf(state: DocumentState | null, kind: DocumentKind = "receipt"): DocumentCommand[] {
  const posts = POSTED_KINDS.includes(kind)
  const based: DocumentCommand[] = BASED_ON[kind].length ? ["basedOn"] : []
  if (state === null) return posts ? ["write", "post", "postAndClose"] : ["write"]
  if (state === "marked") return ["write", "unmark"]
  if (state === "posted") return ["write", "post", "postAndClose", "unpost", "mark", ...based]
  return posts ? ["write", "post", "postAndClose", "mark", ...based] : ["write", "mark", ...based]
}

/** «Накладная №» of an e-qaimə as it is kept (rule E-01): «MT» and twelve digits, spaces dropped; "" — not given. */
export function incomingNumberOf(text: string): string | null {
  const plain = text.replace(/\s+/g, "").toUpperCase()
  if (!plain) return ""
  return /^MT\d{12}$/.test(plain) ? plain : null
}

/**
 * The number (rules A-66, A-68): the organization's prefix, «00-», six digits — LD00-000001. Without a prefix the
 * two places are zeros, as the ready firm of the demo shows: 0000-000018. A one-letter prefix is filled the same way.
 */
export function documentNumber(prefix: string, counter: number, kind?: BookKind): string {
  // «Взаимозачет НДС» has a counter of its own, eleven digits and no prefix (rule A-68).
  if (kind === VAT_OFFSET_KIND) return String(counter).padStart(11, "0")
  return `${prefix.padEnd(2, "0")}00-${String(counter).padStart(6, "0")}`
}

/** «20.09.2024 12:00:00» from «2024-09-20T12:00:00» (rule B-304). */
export function documentDateText(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(iso)
  return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}:${match[6]}` : iso
}

/** A document's date is the organization's wall clock, to the second, without a zone — as the program keeps it. */
export const DOCUMENT_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/

export const DOCUMENT_LIMITS = { comment: 1000, basis: 200, responsible: 150, lines: 500, openingLines: 5000 } as const
/** The opening stock comes from a table of thousands of rows, a stocktaking from the whole warehouse; the others are typed. */
export const linesLimit = (kind: DocumentKind): number => (kind === "opening" || kind === "stocktaking" ? DOCUMENT_LIMITS.openingLines : DOCUMENT_LIMITS.lines)

const amountText = z.union([z.string().trim().min(1).max(40), z.number()])

export const documentLineSchema = z.object({
  itemId: z.string().trim().min(1).max(64),
  quantity: amountText,
  /** A document that needs a price says so at its line; «Оприходование» does without (rule B-442). */
  price: amountText.optional(),
  /** «Сумма» of a line of an e-qaimə: it stands, the price follows from it (rule E-12b). */
  amount: amountText.optional(),
  vatRate: z.enum(VAT_RATES).optional(),
  /** «Склад» and «Стоимость» of a line of the opening stock (rule A-81). */
  warehouseId: z.string().trim().min(1).max(64).optional(),
  cost: amountText.optional(),
  /** «Кол-во учет» of a line of «Инвентаризация»; not given — the server reads it from the books (rule B-432). */
  accounted: amountText.optional(),
  /** «Счёт учёта» of that line: one item goes in separate lines by its accounts (rule B-435). */
  account: z.string().trim().max(40).optional(),
  /** «Счёт затрат» and its cost item of a line of «Требование-накладная» (rule A-46a) or of a service (CH-09); left out — they stay as they are. */
  costAccount: z.string().trim().max(40).nullable().optional(),
  costItemId: z.string().trim().max(64).nullable().optional(),
  /** «Malın qiymətinə» of a service in one receipt with the goods (rule B-907); left out — it stays as it is. */
  intoPrice: z.boolean().optional(),
}).strict()

/** The documents whose lines may be goods and services together (rules B-905, B-906): one invoice, one debt. */
export const MIXED_KINDS: readonly DocumentKind[] = ["receipt", "sale"]
/** Nothing in it comes to a warehouse or leaves one: services alone (rule B-905). */
export const onlyServices = (kind: DocumentKind, lines: readonly { service?: boolean }[]): boolean => MIXED_KINDS.includes(kind) && lines.length > 0 && lines.every((line) => line.service === true)

export interface LineEntry { quantity: string | number; price?: string | number; amount?: string | number; vatRate?: VatRate; cost?: string | number }
/**
 * A line's figures as its kind counts them, the same on the screen and on the server. A price left empty is a problem
 * where a document needs one, and nothing in «Оприходование»: until the day the cost of goods is kept from is set
 * (rules B-112, B-442) it is posted by quantity. «Стоимость» of the opening stock may be empty for the same reason.
 */
export function figuresOf(kind: DocumentKind, line: LineEntry, mode: PriceMode): LineFigures | { problem: LineProblem | "cost" } {
  const form = LINE_FORM[kind]
  if (form === "vat") return lineFigures({ quantity: line.quantity, price: line.price ?? "", vatRate: line.vatRate ?? "18", amount: line.amount }, mode)
  const bare = (value: string | number | undefined) => value === undefined || String(value).trim() === ""
  if (form === "price") return lineFigures({ quantity: line.quantity, price: bare(line.price) ? "0" : (line.price as string), vatRate: "none" }, "on_top")
  // «Цена» of a stocktaking's line gives its two sums (rules B-432, B-435a).
  const counted = lineFigures({ quantity: line.quantity, price: form === "count" && !bare(line.price) ? (line.price as string) : "0", vatRate: "none" }, "on_top")
  if (form !== "cost" || "problem" in counted || bare(line.cost)) return counted
  const cost = lineFigures({ quantity: "1", price: line.cost as string, vatRate: "none" }, "on_top")
  if ("problem" in cost) return { problem: cost.problem === "tooBig" ? "tooBig" : "cost" }
  return { ...counted, amount: cost.amount, total: cost.total }
}

/** «Отклонение»: what was counted less what the books hold; below zero — a shortage (rule B-432). */
export function deviationOf(quantity: string, accounted: string): string {
  return fromUnits(toUnits(quantity, SCALE.quantity) - toUnits(accounted, SCALE.quantity), SCALE.quantity)
}

const id = z.string().trim().min(1).max(64)

export const documentSchema = z.object({
  legalEntityId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  priceMode: z.enum(PRICE_MODES).optional(),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(documentLineSchema).max(DOCUMENT_LIMITS.openingLines).default([]),
  // The head of a stock document (cards 015, 016): the operation, the counterparty, the warehouse, «Накладная №» and «от».
  operation: z.enum(OPERATIONS).optional(),
  counterpartyId: id.nullable().optional(),
  /** «Договор» (rule A-59); left out or empty — the only open one of this counterparty stands there by itself. */
  contractId: id.nullable().optional(),
  warehouseId: id.nullable().optional(),
  incomingNumber: z.string().max(40).optional(),
  incomingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  /** «Срок оплаты» a person chose (card 031, rule A-28); null — the program's own again; left out — as it stands. */
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  /** «Расчёты» of a receipt and a sale (card 035, rule R-02): how the advance is taken, and — «По документу» — which ones; left out — as it stands. */
  advanceMode: z.enum(ADVANCE_MODES).optional(),
  /** Of a receipt in currency (card 047j): the rate a person wrote; null — the one of the Central Bank; left out — as it stands. Its prices are in currency. */
  rate: z.string().regex(/^(?!0+(\.0+)?$)\d{1,6}(\.\d{1,6})?$/).nullable().optional(),
  advances: z.array(z.object({ documentId: id, amount: z.string().regex(/^(?!0+(\.0+)?$)\d{1,15}(\.\d{1,2})?$/) }).strict()).max(100).optional(),
  // «Счет на оплату» of a «Реализация» (card 016): the CRM invoice.
  invoiceId: id.nullable().optional(),
  /** The supplier's bill of the CRM a new «Поступление» of services is made from (card 036); a written document keeps its own. */
  billId: id.optional(),
  /** The incoming e-qaimə a new «Поступление» is made from (card 024a); a written document keeps its own. */
  eqaimeId: id.optional(),
  // «Основание» of «Оприходование» and «Списание»; «Счета затрат на закладке «Материалы»» of «Требование-накладная» (card 017).
  basis: z.string().trim().max(DOCUMENT_LIMITS.basis).optional(),
  costAccountsInLines: z.boolean().optional(),
  // «Счёт затрат» and its cost item in the head (card 023); left out — they stay as they are, a new document takes the program's own.
  costAccount: z.string().trim().max(40).nullable().optional(),
  costItemId: z.string().trim().max(64).nullable().optional(),
  // «Подписан» of «Реализация», «Оригинал получен» of «Поступление» (card 019); left out — they stay as they are.
  signed: z.boolean().optional(),
  originalReceived: z.boolean().optional(),
  // «ƏDV qiymətə daxil et» of a receipt (card 047m); left out — it stays as it is, a new receipt takes what the organization is on its day.
  vatInCost: z.boolean().optional(),
  // «Получатель» of «Перемещение», «Məsul şəxs» of «Инвентаризация», the stocktaking of «Оприходование» and «Списание» (card 018).
  toWarehouseId: id.nullable().optional(),
  responsible: z.string().trim().max(DOCUMENT_LIMITS.responsible).optional(),
  stocktakingId: id.nullable().optional(),
  /** Write and post in one press: «Провести», «Провести и закрыть». */
  post: z.boolean().optional(),
  /** The press's own key: the same key gets the same answer. */
  key: z.string().min(8).max(100).optional(),
}).strict()
export const documentPatchSchema = documentSchema.extend({ updatedAt: z.string().min(1) }).strict()
export const pressSchema = z.object({ key: z.string().min(8).max(100).optional(), updatedAt: z.string().min(1).optional() }).strict()
export const basedOnSchema = z.object({ kind: z.enum(DOCUMENT_KINDS) }).strict()

export type DocumentInput = z.infer<typeof documentSchema>

/** The general setting «Способ расчёта НДС» (rule N-09a): what a new document opens with. */
export const DEFAULT_PRICE_MODE: PriceMode = "on_top"
