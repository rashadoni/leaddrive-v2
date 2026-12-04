/**
 * «Создать документы» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): the price protocol, the
 * invoice and the acceptance act for a contract in one press, the lines entered once.
 *
 * Before it, a contract got its documents in three goes, the lines typed again each time: the protocol on the card,
 * the invoice by its own button and only for a contract in force, the act only from an invoice. Now, right after the
 * wizard, «Что сделать сейчас» offers the three at once — as DRAFTS: the protocol prices the contract, the invoice and
 * the act are ready to check and print together with it. Nothing goes to the client: an invoice is sent, and an act is
 * signed, only once the contract has taken effect — the same rule as «Выставить счёт» (`contractTookEffect`).
 *
 * Pure: the route (src/app/api/v1/contracts/[id]/documents/pack) reads and writes, under the contract's row lock.
 */
import { DEFAULT_PAYMENT_DAYS } from "@/lib/clm/payment-schedule"
import { NOT_INVOICEABLE_STATUSES } from "@/lib/clm/contract-money"
import type { DocumentLine } from "@/lib/clm/contract-documents"

export const PACK_DOCUMENTS = ["protocol", "invoice", "act"] as const
export type PackDocument = (typeof PACK_DOCUMENTS)[number]
export type PackChoice = Record<PackDocument, boolean>

/**
 * A contract that is being written or agreed, or is in force, gets its documents; one that is over — rejected,
 * cancelled, ended, renewed by another — does not.
 */
export const PACK_STATUSES = ["draft", "pending_approval", "approved", "active", "renewing"] as const

export function packStatusRefusal(status: string | null | undefined): "CONTRACT_CLOSED" | null {
  return status && (PACK_STATUSES as readonly string[]).includes(status) ? null : "CONTRACT_CLOSED"
}

/**
 * Whether a contract has taken effect for what reaches the client: an invoice is sent and an act is signed only then
 * («Выставить счёт» reads the same list, src/lib/clm/contract-money.ts). A document without a contract is not held.
 */
export function contractTookEffect(status: string | null | undefined): boolean {
  return !status || !(NOT_INVOICEABLE_STATUSES as readonly string[]).includes(status)
}

/** An act is made from the invoice, so it needs one; without the invoice the act goes too. */
export function packChoice(input: Partial<PackChoice>): PackChoice {
  const invoice = Boolean(input.invoice)
  return { protocol: Boolean(input.protocol), invoice, act: invoice && Boolean(input.act) }
}

export function chosenDocuments(choice: PackChoice): PackDocument[] {
  return PACK_DOCUMENTS.filter((kind) => choice[kind])
}

export const PACK_MAX_LINES = 100

export interface PackLine {
  productId?: string | null
  name: string
  unit?: string | null
  quantity: number
  unitPrice: number
}

export type PackProblem = "NO_DOCUMENTS" | "NO_LINES" | "TOO_MANY_LINES" | "LINE_NAME" | "LINE_QUANTITY" | "LINE_PRICE" | "NOTHING_TO_PAY"

/** What stops the pack, with the line it is about; null — it can be made. The screen and the route ask the same. */
export function packProblem(lines: readonly PackLine[], choice: PackChoice): { code: PackProblem; line?: number } | null {
  if (chosenDocuments(choice).length === 0) return { code: "NO_DOCUMENTS" }
  if (lines.length === 0) return { code: "NO_LINES" }
  if (lines.length > PACK_MAX_LINES) return { code: "TOO_MANY_LINES" }
  for (const [line, row] of lines.entries()) {
    if (!row.name.trim()) return { code: "LINE_NAME", line }
    if (!Number.isFinite(row.quantity) || row.quantity <= 0 || row.quantity > 1_000_000) return { code: "LINE_QUANTITY", line }
    if (!Number.isFinite(row.unitPrice) || row.unitPrice < 0 || row.unitPrice > 10_000_000_000) return { code: "LINE_PRICE", line }
  }
  // An invoice for nothing is not an invoice.
  if (choice.invoice && lines.every((row) => row.quantity * row.unitPrice <= 0)) return { code: "NOTHING_TO_PAY" }
  return null
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** The lines as every document of the pack writes them: names trimmed, money to the cent. */
export function packDocumentLines(lines: readonly PackLine[]): DocumentLine[] {
  return lines.map((row) => ({
    productId: row.productId ?? null,
    name: row.name.trim().slice(0, 300),
    unit: row.unit?.trim() ? row.unit.trim().slice(0, 40) : null,
    quantity: Math.round(row.quantity * 1000) / 1000,
    unitPrice: round2(row.unitPrice),
  }))
}

/** The act is dated the last day of the month the pack is made in; the document's page changes it. */
export function defaultActDate(today: Date): Date {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0))
}

/** The invoice is due in so many days — the same as a payment share's invoice. */
export const PACK_PAYMENT_DAYS = DEFAULT_PAYMENT_DAYS

/** `2026-12-31` for a day, as the API speaks it. */
/**
 * The one line a pack starts from when the deal has no products: the contract's own name, not «Xidmət müqaviləsi —
 * «Kapital» ASC» — the invoice and the act are already addressed to the counterparty, and its name inside the line read
 * as if it were the thing sold (prod walk 2026-12-04). The wizard names a contract «<template> — <counterparty>»; that
 * tail goes, and the number comes in so the line says which contract it is paid under. The person can rewrite it.
 */
export function packValueLineName(title: string, contractNumber: string, counterpartyNames: readonly (string | null | undefined)[]): string {
  let name = title.trim()
  for (const party of counterpartyNames) {
    const tail = party?.trim()
    if (tail && name.length > tail.length && name.endsWith(` — ${tail}`)) {
      name = name.slice(0, -(tail.length + 3)).trim()
      break
    }
  }
  const number = contractNumber.trim()
  return number && !name.includes(number) ? `${name} № ${number}` : name
}

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}
