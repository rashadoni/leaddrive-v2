"use client"

import { useCallback } from "react"
import { useTranslations } from "next-intl"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { plainQuantity } from "@/lib/erp/warehouse-work"

/** A refusal of the books' API: the code, and the fields it names. */
export class ErpError extends Error {
  constructor(readonly code: string, readonly status: number, readonly problems: Record<string, string> = {}, readonly more: Record<string, unknown> = {}) {
    super(code)
    this.name = "ErpError"
  }
}

async function call<T>(url: string, init?: { method?: string; body?: unknown; form?: FormData }): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      method: init?.method ?? (init?.form ? "POST" : "GET"),
      ...(init?.form ? { body: init.form } : {}),
      ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    })
  } catch {
    throw new ErpError("OFFLINE", 0)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) throw new ErpError(body?.code ?? (res.status === 403 ? "FORBIDDEN" : "FAILED"), res.status, body?.problems, body ?? {})
  return body.data as T
}

/** A request to the books' API of «Бухгалтерия». */
export const erpRequest = <T>(path: string, init?: { method?: string; body?: unknown }) => call<T>(`/api/v1/accounting${path}`, init)
/** A file for «Бухгалтерия» (the bank's statement). */
export const accountingUpload = <T>(path: string, form: FormData) => call<T>(`/api/v1/accounting${path}`, { form })
/** A request to the API of «Склад»; a form goes as it is (a file). */
export const warehouseRequest = <T>(path: string, init?: { method?: string; body?: unknown; form?: FormData }) => call<T>(`/api/v1/warehouse${path}`, init)

/** The refusal in the reader's language. */
export function useErpProblem() {
  const t = useTranslations("accountingSettings.errors")
  const store = useTranslations("erpNomenclature.errors")
  return useCallback((error: unknown) => {
    const code = error instanceof ErpError ? error.code : "FAILED"
    // A shortage names the item, the warehouse, the moment and how much is missing (ERP card 016, rule B-312); of a
    // document that takes goods — its line and how much there is as well (rule B-313).
    if (error instanceof ErpError && code === "NEGATIVE_STOCK" && typeof error.more.item === "string" && error.more.item) {
      const { item, warehouse, at, missing } = error.more as { item: string; warehouse: string; at: string; missing: string }
      const named = { item, warehouse, at: documentDateText(at), missing: plainQuantity(missing) }
      const { line, stock } = error.more as { line?: number; stock?: string }
      return line && stock !== undefined ? store("NEGATIVE_STOCK_LINE", { ...named, line, stock: plainQuantity(stock) }) : store("NEGATIVE_STOCK_OF", named)
    }
    // Goods promised to customers: how many are free and to whom the rest (card 047f, rule B-624) — for the documents that have no shelf of their own to say it on.
    if (error instanceof ErpError && code === "KEPT_FOR_OTHERS" && Array.isArray(error.more.kept)) {
      const { item, unit, free, kept } = error.more as unknown as { item: string; unit: string; free: string; kept: { counterparty: string }[] }
      return store("KEPT_OF", { item, free: `${plainQuantity(free)}${unit ? ` ${unit}` : ""}`, customers: [...new Set(kept.map((one) => one.counterparty))].join(", ") })
    }
    // A sale cheaper than the purchase names its lines, never the purchase itself (card 047g, rule B-637).
    if (error instanceof ErpError && code === "SALE_AT_LOSS" && Array.isArray(error.more.lines) && error.more.lines.length) return store("SALE_AT_LOSS_LINES", { lines: (error.more.lines as number[]).slice(0, 10).join(", ") })
    // A closed day is named, and who may move the date (card 046, rule D-1.6).
    if (error instanceof ErpError && code === "PERIOD_CLOSED" && typeof error.more.until === "string") return t("PERIOD_CLOSED_UNTIL", { day: error.more.until.split("-").reverse().join(".") })
    // Customs and carriage name the thing that is equipment by now, or the paper that stands on the invoice (card 047k, rule D-14.7).
    if (error instanceof ErpError && (code === "LANDED_WORKING" || code === "LANDED_ON_INVOICE" || code === "VAT_ON_INVOICE")) return store(code, { name: String(error.more.name ?? ""), number: String(error.more.number ?? "").replace(/^.*?-?0*(\d+)$/, "$1") })
    if (store.has(code as never)) return store(code as never)
    // An earlier month whose products are not counted yet, and how much the workshop has spent (card 047b, rules B-513, B-517).
    if (error instanceof ErpError && code === "MONTH_ORDER" && typeof error.more.month === "string") return t(error.more.operation === "profit" ? "MONTH_ORDER_PROFIT" : "MONTH_ORDER_OF", { month: error.more.month.split("-").reverse().join(".") })
    if (error instanceof ErpError && code === "UNFINISHED_OVER" && typeof error.more.spent === "string") return t("UNFINISHED_OVER", { spent: formatFigure(error.more.spent, SCALE.money) })
    return t.has(code as never) ? t(code as never) : t("FAILED")
  }, [t, store])
}
