/**
 * What every document of the books shares (ERP card 014): the number with the organization's prefix, the date with
 * the time, the three states, the price mode, the lines with «% НДС», «НДС», «Всего». Read by the screen and the
 * server alike; each document (card 015 on) adds its own fields to this frame.
 */
import { z } from "zod"
import { PRICE_MODES, VAT_RATES, type PriceMode } from "@/lib/erp/document-math"

/** The kinds of documents, each with its own counter of numbers. «Поступление» is the first (card 015). */
export const DOCUMENT_KINDS = ["receipt"] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
/** The kinds that live in «Склад»: their routes ask the warehouse's right. */
export const WAREHOUSE_DOCUMENT_KINDS: readonly DocumentKind[] = ["receipt"]
export const isWarehouseKind = (kind: string): kind is DocumentKind => (WAREHOUSE_DOCUMENT_KINDS as readonly string[]).includes(kind)

/**
 * Three states and no field «Статус» (rule B-302): «не проведён», «проведён», «помечен на удаление». A written
 * document starts not posted; posting is card 015.
 */
export const DOCUMENT_STATES = ["draft", "posted", "marked"] as const
export type DocumentState = (typeof DOCUMENT_STATES)[number]

/**
 * The commands a document offers so far (rule D-1.1). «Записать» and «Пометить на удаление / Снять пометку» are this
 * card's; «Провести», «Провести и закрыть», «Отменить проведение», «Создать на основании» — 015, «Связанные
 * документы» — 016, «ДтКт» — 026, «Печать» — 037. A command that is not there is not drawn.
 */
export const DOCUMENT_COMMANDS = ["write", "mark", "unmark"] as const
export type DocumentCommand = (typeof DOCUMENT_COMMANDS)[number]

/** What the person can press on a document in this state. */
export function commandsOf(state: DocumentState | null): DocumentCommand[] {
  if (state === null) return ["write"]
  if (state === "draft") return ["write", "mark"]
  if (state === "marked") return ["write", "unmark"]
  return []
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

export const documentSchema = z.object({
  legalEntityId: z.string().trim().min(1).max(64),
  date: z.string().regex(DOCUMENT_DATE).optional(),
  priceMode: z.enum(PRICE_MODES).optional(),
  comment: z.string().max(DOCUMENT_LIMITS.comment).default(""),
  lines: z.array(documentLineSchema).max(DOCUMENT_LIMITS.lines).default([]),
}).strict()
export const documentPatchSchema = documentSchema.extend({ updatedAt: z.string().min(1) }).strict()

export type DocumentInput = z.infer<typeof documentSchema>

/** The general setting «Способ расчёта НДС» (rule N-09a): what a new document opens with. */
export const DEFAULT_PRICE_MODE: PriceMode = "on_top"
