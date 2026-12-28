"use client"

/**
 * The small parts «Счета» is made of (owner 2026-12-27, docs/mockups/invoices): one way to ask the server and to say its
 * refusal, one way to write a sum and a day, a group of answers one presses, and the letters of a customer.
 */
import type { ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { getCurrencySymbol } from "@/lib/currency"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

/** A refusal of the server with its code: the screen says it in its own words, never the server's English. */
export class InvoiceRefused extends Error {
  constructor(readonly status: number, readonly code: string | null, readonly contractNumber: string | null) { super(code ?? String(status)) }
}

export async function askInvoices<T = unknown>(url: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const answer = await response.json().catch(() => ({})) as { success?: boolean; data?: T; code?: string; contractNumber?: string }
  if (!response.ok || answer.success === false) throw new InvoiceRefused(response.status, answer.code ?? null, answer.contractNumber ?? null)
  return answer.data as T
}

const REFUSALS = new Set(["ANSWER_TAKEN", "ANSWER_TEXT", "NOT_OPEN", "NO_EMAIL", "NO_PHONE", "MAIL_NOT_CONNECTED", "MAIL_FAILED", "CONTRACT_NOT_SIGNED", "INVOICE_IN_BOOKS", "PAYMENT_IN_BOOKS", "INVOICE_IN_POSTED_SALE", "OVER_BALANCE", "WHATSAPP_FAILED"])

export function useInvoiceWords() {
  const t = useTranslations("invoiceBoard")
  const locale = useLocale()
  return {
    t, locale,
    money: (amount: number, currency: string) => sumText(amount, currency, locale),
    /** «16 dekabr»; another year is named. */
    day: (value: string | null | undefined) => dayText(value, locale),
    refusal: (error: unknown) => {
      if (!(error instanceof InvoiceRefused)) return t("refused.other")
      if (error.code && REFUSALS.has(error.code)) return t(`refused.${error.code}`, { number: error.contractNumber ?? "" })
      return t(error.status === 403 ? "refused.right" : "refused.other")
    },
  }
}
export type InvoiceWords = ReturnType<typeof useInvoiceWords>

/** «2 360,00 ₼»: always both digits, the parts kept on one line. */
export function sumText(amount: number, currency: string, locale: string): string {
  const [whole, part] = Math.abs(amount).toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  return `${amount < 0 ? "−" : ""}${grouped}${locale === "en" ? "." : ","}${part}\u00a0${getCurrencySymbol(currency)}`
}

export function dayText(value: string | null | undefined, locale: string): string {
  if (!value) return ""
  // A due or a payment day is a calendar day kept at midnight UTC; a moment is read by the reader's own clock.
  const calendar = value.length === 10
  const date = new Date(calendar ? `${value}T00:00:00.000Z` : value)
  const year = calendar ? date.getUTCFullYear() : date.getFullYear()
  return formatDate(date, locale, { day: "numeric", month: "long", ...(year === new Date().getFullYear() ? {} : { year: "numeric" }), ...(calendar ? { timeZone: "UTC" } : {}) })
}

/** `+994505550147` reads as `+994 50 555 01 47`; a masked or a foreign number stays as it is. */
export const phoneText = (phone: string | null | undefined) => formatSignerPhone(phone)

/** The person's own day as a form keeps it. */
export const localDay = (shift = 0): string => { const date = new Date(); date.setDate(date.getDate() + shift); return date.toLocaleDateString("en-CA") }

export const FIELD = "min-h-11 w-full rounded-xl border bg-card px-3.5 py-2 text-base text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-ring"
const DARK_FIELD = "border-white/30 bg-black/20 text-[#fff8f2] placeholder:text-[#dcc9ba] focus-visible:ring-[#ffb98f]"
export const fieldClass = (dark?: boolean, wrong?: boolean) => cn(FIELD, dark && DARK_FIELD, wrong && "border-red-500 ring-1 ring-red-500")

export function Labelled({ label, dark, children, problem, htmlFor }: { label: ReactNode; dark?: boolean; children: ReactNode; problem?: string | null; htmlFor?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-1.5">
      <label htmlFor={htmlFor} className={cn("text-sm font-medium", dark ? "text-[#dcc9ba]" : "text-muted-foreground")}>{label}</label>
      {children}
      {problem && <p role="alert" data-testid="field-problem" className={cn("text-sm font-medium", dark ? "text-[#ffb3a8]" : "text-red-700 dark:text-red-400")}>{problem}</p>}
    </div>
  )
}

/** Answers one presses instead of a list one opens. */
export function Choice<T extends string>({ options, value, onChange, dark, label }: { options: readonly { id: T; label: string; icon?: ReactNode }[]; value: T | null; onChange: (id: T) => void; dark?: boolean; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => {
        const pressed = option.id === value
        return (
          <button
            key={option.id} type="button" data-crm-color-role="toggle" data-choice={option.id} aria-pressed={pressed} onClick={() => onChange(option.id)}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 py-1.5 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0",
              dark
                ? pressed ? "border-[#ffe3cf] bg-[#ffe3cf] text-[#5a2003]" : "border-white/30 text-[#fff8f2] hover:border-white/70"
                : pressed ? "border-orange-700 bg-orange-50 text-orange-800 dark:border-orange-400 dark:bg-orange-500/15 dark:text-orange-300" : "bg-card hover:border-foreground/40",
            )}
          >
            {option.icon}{option.label}
          </button>
        )
      })}
    </div>
  )
}

/** The buttons of the dark band: the light one is what to do now, the quiet ones stand beside it. */
const BAND = "inline-flex min-h-[50px] items-center justify-center gap-2.5 rounded-2xl px-5 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] disabled:opacity-50 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0"
export const LIGHT = cn(BAND, "bg-[#fff8f1] text-[#2a1c12] hover:bg-[#ffe3cf]")
export const QUIET = cn(BAND, "border border-white/25 bg-white/[0.08] px-4 text-[15px] text-[#fff8f2] hover:border-white/50 hover:bg-white/15 aria-pressed:border-[#fff8f1] aria-pressed:bg-[#fff8f1] aria-pressed:text-[#2a1c12]")
export const HERO = "overflow-hidden rounded-3xl bg-[linear-gradient(115deg,#241811_30%,#3b2719)] text-[#fff8f2] shadow-[0_24px_44px_-30px_rgb(40_22_8/0.8)]"
export const PANEL = "rounded-[22px] bg-card shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] dark:border dark:shadow-none"

const FACES = ["bg-[#ffe3cf] text-[#8a3503]", "bg-[#fdeae8] text-[#9a201a]", "bg-[#dff4e8] text-[#0e6a40]", "bg-[#e0f6f1] text-[#075a50]", "bg-[#fff1d6] text-[#7a4a00]", "bg-[#ebe7e3] text-[#4d443d]", "bg-[#e9efe0] text-[#48601c]"]
/** Two letters of the name on the customer's own tint: the same customer looks the same in every row. */
export function Face({ name, size = "h-11 w-11 text-[15px]" }: { name: string | null; size?: string }) {
  const words = (name ?? "").replace(/[«»"“”„]/g, "").trim().split(/\s+/).filter(Boolean)
  const letters = words.map((word) => [...word][0]).join("").slice(0, 2).toLocaleUpperCase("az") || "?"
  const tint = [...(name ?? "")].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % FACES.length
  return <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-[14px] font-bold", FACES[tint], size)}>{letters}</span>
}
