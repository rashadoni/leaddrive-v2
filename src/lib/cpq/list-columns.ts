/**
 * The columns of the quotes list (owner 2026-12-14: «нет конструктора столбцов… хочу понять, какой
 * продукт в каком КП»). The quote's number is not a column: it always comes first, the rest is chosen.
 * The rules are every list's — src/lib/list-columns.ts.
 *
 * The customer and the deal are two columns: in one they stood side by side, and a deal named after
 * its customer read as the same name twice.
 */
import type { ListColumnCatalog } from "@/lib/list-columns"

/** In the order the chooser offers them. */
export const QUOTE_COLUMNS = [
  "customer", "deal", "products", "status", "total", "validUntil", "created",
  "lines", "addressee", "creator", "sentAt", "viewedAt",
] as const
export type QuoteColumn = (typeof QUOTE_COLUMNS)[number]

export const QUOTE_DEFAULT_COLUMNS: readonly QuoteColumn[] = ["customer", "deal", "products", "status", "total", "validUntil", "created"]

export const QUOTE_COLUMN_CATALOG: ListColumnCatalog = { standard: QUOTE_COLUMNS, defaults: QUOTE_DEFAULT_COLUMNS, ownFields: [] }

/** The products a row names before «и ещё N». */
export const QUOTE_PRODUCTS_SHOWN = 2

/** The quote's products as its row says them: every name once, the first ones and how many more. */
export function quoteProducts(lines: readonly { productName: string }[] | undefined): { all: string[]; shown: string[]; more: number } {
  const all = [...new Set((lines ?? []).map((line) => line.productName.trim()).filter(Boolean))]
  return { all, shown: all.slice(0, QUOTE_PRODUCTS_SHOWN), more: Math.max(0, all.length - QUOTE_PRODUCTS_SHOWN) }
}
