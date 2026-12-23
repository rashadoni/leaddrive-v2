/**
 * What every document of the books shares (ERP card 014): the number with the organization's prefix, the date with
 * the time, the three states, the price mode, the lines with «% НДС», «НДС», «Всего». Read by the screen and the
 * server alike; each document (card 015 on) adds its own fields to this frame.
 */
import { z } from "zod"
import { PRICE_MODES, VAT_RATES, type PriceMode } from "@/lib/erp/document-math"

/**
 * The kinds of documents, each with its own counter of numbers: «Поступление (акты, накладные)» (card 015),
 * «Реализация (акт, накладная)» (016), «Перемещение товаров» — made «на основании» and written now, posted by its own
 * card (018).
 */
export const DOCUMENT_KINDS = ["receipt", "sale", "transfer"] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
/** The kinds that live in «Склад»: their routes ask the warehouse's right. */
export const WAREHOUSE_DOCUMENT_KINDS: readonly DocumentKind[] = ["receipt", "sale", "transfer"]
export const isWarehouseKind = (kind: string): kind is DocumentKind => (WAREHOUSE_DOCUMENT_KINDS as readonly string[]).includes(kind)
/** The kinds whose posting is there so far. */
export const POSTED_KINDS: readonly DocumentKind[] = ["receipt", "sale"]
/** Which way a posted document moves the goods of its lines: «Приход» or «Расход». */
export const STOCK_DIRECTION: Partial<Record<DocumentKind, "in" | "out">> = { receipt: "in", sale: "out" }
/** The kinds made with «Вид операции» (rules B-401, B-411). */
export const OPERATION_KINDS: readonly DocumentKind[] = ["receipt", "sale"]
/** Where a document of each kind is opened. */
export const DOCUMENT_PAGES: Record<DocumentKind, string> = { receipt: "/warehouse/receipts", sale: "/warehouse/sales", transfer: "/warehouse/transfers" }
/** «Создать на основании» (rule B-405): what a document makes, in the program's order. The payment — 034, the return to the supplier — 040. */
export const BASED_ON: Record<DocumentKind, readonly DocumentKind[]> = { receipt: ["transfer", "sale"], sale: [], transfer: [] }
/** «Вид операции», chosen when the document is made (rules B-401, B-411): «Товары (накладная)». */
export const OPERATIONS = ["goods"] as const
export type Operation = (typeof OPERATIONS)[number]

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
export function documentNumber(prefix: string, counter: number): string {
  return `${prefix.padEnd(2, "0")}00-${String(counter).padStart(6, "0")}`
}

/** «20.09.2024 12:00:00» from «2024-09-20T12:00:00» (rule B-304). */
export function documentDateText(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(iso)
  return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}:${match[6]}` : iso
}

/** A document's date is the organization's wall clock, to the second, without a zone — as the program keeps it. */
export const DOCUMENT_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/

export const DOCUMENT_LIMITS = { comment: 1000, lines: 500 } as const

const amountText = z.union([z.string().trim().min(1).max(40), z.number()])

export const documentLineSchema = z.object({
  itemId: z.string().trim().min(1).max(64),
  quantity: amountText,
  price: amountText,
  vatRate: z.enum(VAT_RATES).optional(),
}).strict()

const id = z.string().trim().min(1).max(64)

export const documentSchema = z.object({
  legalEntityId: id,
  date: z.string().regex(DOCUMENT_DATE).optional(),
  priceMode: z.enum(PRICE_MODES).optional(),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(documentLineSchema).max(DOCUMENT_LIMITS.lines).default([]),
  // The head of a stock document (cards 015, 016): the operation, the counterparty, the warehouse, «Накладная №» and «от».
  operation: z.enum(OPERATIONS).optional(),
  counterpartyId: id.nullable().optional(),
  warehouseId: id.nullable().optional(),
  incomingNumber: z.string().max(40).optional(),
  incomingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  // «Счет на оплату» of a «Реализация» (card 016): the CRM invoice.
  invoiceId: id.nullable().optional(),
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
