"use client"

/** The words of «Üzləşmə»: days, sums and periods as people say them, how a customer's act stands, and the server's refusals. */
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { formatDate } from "@/lib/format-date"
import type { Period } from "@/lib/invoices/reconcile/rules"
import type { ReconcileRow } from "@/lib/invoices/reconcile/store"
import { daysBetween } from "@/lib/invoices/reminder-plan"
import { askInvoices, dayText, InvoiceRefused, localDay, useInvoiceWords } from "../board/kit"

const REFUSED = new Set(["SENT_ALREADY", "TRANSFER_MOVED", "BOOKS", "NOT_FOUND"])
const NEAR_DAYS = 300

export function useReconcileWords() {
  const t = useTranslations("invoiceReconcile")
  const words = useInvoiceWords()
  const { locale, money } = words
  const calendar = (value: string) => (value.length === 10 ? value : new Date(value).toLocaleDateString("en-CA"))
  const at = (value: string) => new Date(`${calendar(value)}T00:00:00.000Z`)
  /** «26 dekabr», with its year when it is far. */
  const day = (value: string) => (Math.abs(daysBetween(localDay(), calendar(value))) < NEAR_DAYS ? formatDate(at(value), locale, { day: "numeric", month: "long", timeZone: "UTC" }) : dayText(calendar(value), locale))
  /** «354 ₼» for a figure that is looked at, not copied. */
  const round = (amount: number, currency: string) => money(amount, currency).replace(/[.,]00(?=\u00a0)/, "")
  const row = (one: ReconcileRow): string => {
    const { act } = one
    if (one.state === "agreed") return one.settled ? t("row.settled") : one.stale ? t("row.moved") : act?.answeredBy && act.answeredAt ? t("row.by", { name: act.answeredBy, day: day(act.answeredAt) }) : ""
    if (one.state === "differs") return act?.answer?.kind === "invoice" ? t("row.notOurs", { number: act.answer.invoice ?? "" }) : t("row.difference", { sum: round(one.difference, one.currency) })
    if (one.state === "waiting" && act?.sentAt) {
      if (one.stale) return t("row.changed")
      return act.openedAt ? t("row.opened", { day: day(act.sentAt) }) : act.remindedAt ? t("row.reminded", { day: day(act.remindedAt) }) : t(act.email ? "row.unopened" : "row.linked", { day: day(act.sentAt) })
    }
    return one.unsent ? t("row.unsent") : one.outgrown ? t("row.outgrown", { day: day(one.outgrown) }) : one.email ? t("row.ready") : t("row.noEmail")
  }
  return {
    t, locale, money, round, day, row, /** The words «Счета» already has. */ invoice: words.t,
    short: (value: string) => formatDate(at(value), locale, { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\.$/, ""),
    month: (index: number, how: "short" | "long") => formatDate(new Date(Date.UTC(2026, index, 1)), locale, { month: how, timeZone: "UTC" }).replace(/\.$/, "").slice(0, how === "short" ? 3 : undefined),
    period: (one: Pick<Period, "year" | "quarter">) => (one.quarter ? t("period.quarter", { year: String(one.year), quarter: one.quarter }) : t("period.year", { year: String(one.year) })),
    refusal: (error: unknown) => (error instanceof InvoiceRefused && error.code && REFUSED.has(error.code) ? t(`refused.${error.code}`) : words.refusal(error)),
  }
}
export type ReconcileWords = ReturnType<typeof useReconcileWords>

const PART = 25
/** Hundreds of letters go in parts: the person sees them leave, and one request does not wait for all of them. */
export async function inParts<T>(all: readonly T[], send: (part: T[]) => Promise<boolean>, onGone?: (done: number) => void): Promise<void> {
  for (let from = 0; from < all.length; from += PART) {
    if (!await send(all.slice(from, from + PART))) return
    onGone?.(Math.min(all.length, from + PART))
  }
}

export const sendOne = (period: string, row: Pick<ReconcileRow, "key" | "currency">, again = false) =>
  askInvoices("/api/v1/invoices/reconcile/send", "POST", { period, targets: [{ key: row.key, currency: row.currency }], ...(again ? { again } : {}) })
export const remind = (ids: string[]) => askInvoices<{ sent: number }>("/api/v1/invoices/reconcile/remind", "POST", { ids })

/** The address of the customer's page, on the clipboard: for a customer without an e-mail, or for WhatsApp. */
export async function copyLink(words: ReconcileWords, period: string, row: Pick<ReconcileRow, "key" | "currency">): Promise<void> {
  const { url } = await askInvoices<{ url: string }>("/api/v1/invoices/reconcile/link", "POST", { period, key: row.key, currency: row.currency })
  // A browser that gives no clipboard still lets the person take it by hand.
  try { await navigator.clipboard.writeText(url); toast.success(words.t("done.link")) } catch { window.prompt(words.t("done.linkShown"), url) }
}
