"use client"

/**
 * The small parts «Biz ödəyirik» is made of (owner 2026-12-27, docs/mockups/we-pay). The band, the fields and the letters
 * are those of «Счета»: money coming in and money going out look and answer alike.
 */
import { useLocale, useTranslations } from "next-intl"
import { Copy } from "lucide-react"
import { toast } from "sonner"
import { sumText, dayText } from "@/components/invoices/board/kit"
import type { PayGroup, PayRow } from "@/lib/finance/pay/board"
import type { PayRequisites } from "@/lib/finance/pay/store"
import { cn } from "@/lib/utils"

/** A refusal of the server with its code: the screen says it in its own words. */
export class PayRefused extends Error {
  constructor(readonly status: number, readonly code: string | null, readonly details: Record<string, unknown>) { super(code ?? String(status)) }
}

export async function askPay<T = unknown>(url: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const answer = await response.json().catch(() => ({})) as { data?: T; code?: string; details?: Record<string, unknown> }
  if (!response.ok) throw new PayRefused(response.status, answer.code ?? null, answer.details ?? {})
  return answer.data as T
}

export function usePayWords() {
  const t = useTranslations("payBoard")
  const books = useTranslations("financeBooks")
  const locale = useLocale()
  const money = (amount: number, currency: string) => sumText(amount, currency, locale)
  return {
    t, books, locale, money,
    day: (value: string | null | undefined) => dayText(value, locale),
    /** The code of a refusal in the reader's words; one the screen does not know is not shown as it came. */
    refusal: (error: unknown) => {
      if (!(error instanceof PayRefused)) return t("refused.other")
      const { left, currency, orderNumber, paid } = error.details as { left?: number; currency?: string; orderNumber?: string; paid?: number }
      if (error.code && t.has(`refused.${error.code}`)) return t(`refused.${error.code}`, { left: typeof left === "number" ? money(left, currency ?? "") : "", currency: currency ?? "", number: orderNumber ?? "", paid: typeof paid === "number" ? money(paid, currency ?? "") : "" })
      return t(error.status === 403 ? "refused.right" : "refused.other")
    },
  }
}
export type PayWords = ReturnType<typeof usePayWords>

export const PAY_API = "/api/finance/pay"
export const pagePath = (key: string) => `/finance/pay/${key}`

export const PAY_TONE: Record<"bad" | "wait" | "good" | "off", string> = {
  bad: "text-red-700 dark:text-red-400", wait: "text-amber-800 dark:text-amber-300", good: "text-emerald-700 dark:text-emerald-400", off: "text-muted-foreground",
}

/** The state of a payment in words, and the one thing worth adding to it. */
export function payState(row: PayRow, words: PayWords): { tone: keyof typeof PAY_TONE; title: string; sub: string } {
  const { t, day, books } = words
  const due = row.dueDate ? t("state.until", { day: day(row.dueDate) }) : t("state.noDay")
  const agreed = row.consent.state === "given" && row.consent.by ? t("state.agreed", { name: row.consent.by }) : null
  // Its debt is kept in the accounting: what is said beside the day is where it is paid.
  const there = row.books ? books("pay.there") : null
  const left = row.late === null ? t("state.canPay") : row.late === 0 ? t("state.today") : t("state.left", { days: -row.late })
  const states: Record<PayGroup, () => ReturnType<typeof payState>> = {
    late: () => ({ tone: "bad", title: t("state.late", { days: row.late ?? 0 }), sub: there ?? agreed ?? t("state.canPay") }),
    ask: () => ({ tone: "wait", title: t("state.asks"), sub: row.late !== null && row.late > 0 ? t("state.late", { days: row.late }) : due }),
    week: () => ({ tone: "good", title: left, sub: there ?? agreed ?? due }),
    later: () => ({ tone: "good", title: left, sub: there ?? agreed ?? due }),
    paid: () => ({ tone: "good", title: t("state.paid"), sub: row.books && row.payment ? books("pay.paid", { day: day(row.payment.at) }) : row.payment ? t(row.payment.confirmed ? "state.inBank" : "state.notInBank", { day: day(row.payment.at) }) : "" }),
    no: () => ({ tone: "off", title: t("state.refused"), sub: [row.consent.by, row.consent.reason].filter(Boolean).join(": ") }),
    new: () => ({ tone: "off", title: t(row.kind === "eqaime" ? "state.unseen" : "state.draft"), sub: `${t(`source.${row.source}`)}, ${day(row.day)}` }),
    off: () => ({ tone: "off", title: t("state.off"), sub: "" }),
  }
  return states[row.group]()
}

export async function copyText(text: string, words: PayWords): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast.success(words.t("copied")) } catch { window.prompt(words.t("copy"), text) }
}

/** What the bank's own form asks for, a line each with «Kopyala»: the person sends the money there. */
export function Requisites({ card, row, missing }: { card: PayRequisites | null; row: Pick<PayRow, "number" | "title" | "party">; missing?: React.ReactNode }) {
  const words = usePayWords()
  const { t } = words
  const lines: [string, string | null][] = [
    [t("requisites.payee"), row.party.name], ["VÖEN", card?.voen ?? null], ["IBAN", card?.account ?? null], [t("requisites.bank"), card?.bank ?? null], [t("requisites.code"), card?.bankCode ?? null], ["SWIFT", card?.swift ?? null],
    [t("requisites.note"), card?.note ?? null], [t("requisites.purpose"), t("requisites.purposeText", { number: row.number, title: row.title })],
  ]
  return (
    <div data-testid="requisites">
      <ul className="grid divide-y">
        {lines.filter((line): line is [string, string] => !!line[1]).map(([label, value]) => (
          <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-1.5">
            <span className="text-[13px] leading-snug text-muted-foreground">{label}</span>
            <button type="button" onClick={() => void copyText(value, words)} aria-label={`${t("copy")}: ${label}`} className="row-span-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-[14px] font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300"><Copy className="h-4 w-4" aria-hidden />{t("copy")}</button>
            <b className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{value}</b>
          </li>
        ))}
      </ul>
      {!card?.account && !card?.note && missing}
    </div>
  )
}

export const LINK = "font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded dark:text-orange-300"
export const darkLink = cn("rounded font-semibold text-[#ffcfae] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]")
