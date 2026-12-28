"use client"

/**
 * The words of «E-qaimə» (owner 2026-12-28, docs/mockups/e-qaime — «Давай, строй»): what an invoice waits for, how a
 * payment and a check are called, and the way to the portal. The band, the rows and the fields are those of the other
 * screens of «Finance».
 *
 * The CRM never talks to the tax portal: only the accountant's browser can (the portal answers Azerbaijani addresses, and
 * its pass stays there). The LeadDrive extension marks every LeadDrive page it runs on, so the screen knows whether to
 * offer «Yenilə» or the steps to install it.
 */
import { useSyncExternalStore } from "react"
import { useLocale, useTranslations } from "next-intl"
import { dayText, sumText } from "@/components/invoices/board/kit"
import type { EQaimeRow } from "@/lib/finance/e-qaime-board-store"
import { FinanceApiError } from "@/lib/finance/hooks"
import { formatDateTime } from "@/lib/format-date"
import { monthName } from "../bank/money-feed"
import { payState, usePayWords } from "../pay/kit"

export const PORTAL_URL = "https://new.e-taxes.gov.az/"
export const E_QAIME_EXTENSION_ZIP = "/downloads/leaddrive-e-qaime.zip"
/** The extension's page in the Chrome Web Store, once it is there (docs/e-qaime-chrome-web-store.md); until then — the file and four steps. */
export const E_QAIME_STORE_URL: string | null = null
/** The attribute the extension's content script puts on <html> of LeadDrive pages. */
const EXTENSION_MARK = "data-leaddrive-eqaime"

function subscribeToMark(onChange: () => void): () => void {
  // The content script runs at document_idle, possibly after the first render.
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [EXTENSION_MARK] })
  return () => observer.disconnect()
}
export const useExtensionInstalled = (): boolean => useSyncExternalStore(subscribeToMark, () => document.documentElement.hasAttribute(EXTENSION_MARK), () => false)

/** The extension opens e-Taxes and starts reading as soon as the accountant has signed in there. */
export const readPortal = (): void => window.postMessage({ source: "leaddrive-crm", type: "eqaime-open-portal" }, window.location.origin)

export const E_QAIME_PATH = "/finance/e-qaime"
export const TONE = {
  bad: "text-red-700 dark:text-red-400", wait: "text-amber-800 dark:text-amber-300", good: "text-emerald-700 dark:text-emerald-400", off: "text-muted-foreground",
} as const
export type Tone = keyof typeof TONE
export const WARM = "border-orange-200 bg-orange-50 text-orange-800 hover:border-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"
export const LINK = "inline-flex min-h-9 items-center gap-1.5 self-start rounded-md text-[14.5px] font-semibold text-[#a53a06] underline decoration-[#e8b89a] underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300"

export function useEQaimeWords() {
  const t = useTranslations("eqaimeBoard")
  const portal = useTranslations("finance.eqaime")
  const pay = usePayWords()
  const locale = useLocale()
  /** The portal's own word for a status or a kind; one we do not know is shown as it came. */
  const said = (group: "status" | "kind", key: string | null) => (!key ? "" : portal.has(`${group}.${key}`) ? portal(`${group}.${key}`) : key)
  return {
    t, pay, locale,
    money: (amount: number) => sumText(amount, "AZN", locale),
    /** Under a column whose sums are all in manats. */
    bare: (amount: number) => sumText(amount, "AZN", locale).replace(/\u00a0[^\u00a0]*$/, ""),
    /** A price keeps up to four decimals: 0,2227 is not 0,22. */
    price: (amount: number) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount),
    quantity: (amount: number) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { maximumFractionDigits: 3 }).format(amount),
    /** How much a figure moved, without its sign: from ten per cent on the tenths say nothing. */
    percent: (change: number) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { maximumFractionDigits: Math.abs(change) < 10 ? 1 : 0 }).format(Math.abs(change)),
    day: (value: string | null | undefined) => dayText(value, locale),
    moment: (iso: string) => formatDateTime(iso, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }),
    period: (id: string, today: string) => (id.length === 4 ? t("whole", { year: id }) : monthName(id, locale, id.slice(0, 4) !== today.slice(0, 4))),
    status: (key: string | null) => said("status", key),
    kind: (key: string | null) => said("kind", key),
    refusal: (error: unknown) => {
      const code = error instanceof FinanceApiError ? error.code : undefined
      return code && t.has(`refused.${code}`) ? t(`refused.${code}`) : t("refused.other")
    },
  }
}
export type EQaimeWords = ReturnType<typeof useEQaimeWords>

/** After so many days without our answer an invoice burns. */
const LONG = 7

/** What an invoice waits for, and the one thing worth adding to it. */
export function invoiceState(row: EQaimeRow, { t, pay, status, kind }: EQaimeWords): { tone: Tone; title: string; sub: string } {
  switch (row.group) {
    case "answer": return { tone: row.days > LONG ? "bad" : "wait", title: t("state.waits", { days: row.days }), sub: t(row.risk === "bad" ? "state.risky" : "state.answer") }
    case "pay": return row.similar ? { tone: "wait", title: t("state.similar"), sub: t("state.sameSum", { number: row.similar.number }) } : { tone: "wait", title: t("state.unpaid", { days: row.days }), sub: status(row.status) }
    case "refused": return { tone: "bad", title: t("state.notSold"), sub: t("state.sendAgain") }
    case "sent": return { tone: "wait", title: t("state.sent", { days: row.days }), sub: t("state.remind") }
    case "off": return { tone: "off", title: status(row.status), sub: t("state.inNoSum") }
    case "agreed": return { tone: "good", title: status(row.status), sub: row.kind && row.kind !== "defaultInvoice" ? kind(row.kind) : "" }
    case "done":
      if (row.pay) return payState(row.pay, pay)
      if (row.received) return { tone: "good", title: t("state.received"), sub: row.receipt ? row.receipt.number : "" }
      return { tone: "off", title: t("state.noNeed"), sub: row.hidden ? t("state.setAside") : kind(row.kind) }
  }
}
