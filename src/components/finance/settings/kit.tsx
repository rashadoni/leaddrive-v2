"use client"

/** The words and the small parts of «Maliyyə parametrləri» (docs/mockups/finance-settings). */
import type { ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { PANEL } from "@/components/invoices/board/kit"
import { SHEET_LANGUAGES, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"

export const SETTINGS_PATH = "/finance/settings"
export const SETTINGS_API = "/api/finance/settings"
export const INVOICE_API = "/api/v1/settings/invoice"
export const NOTICES_API = "/api/finance/payment-orders/notification-settings"

/** A refusal of the server with its code: the screen says it in its own words. */
export class SettingsRefused extends Error {
  constructor(readonly status: number, readonly code: string | null) { super(code ?? String(status)) }
}

export async function askSettings<T = unknown>(url: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const answer = (await response.json().catch(() => ({}))) as { data?: T; code?: string }
  if (!response.ok) throw new SettingsRefused(response.status, answer.code ?? null)
  return answer.data as T
}

export function useSettingsWords() {
  const t = useTranslations("financeSettings")
  const locale = useLocale()
  return {
    t, locale,
    refusal: (error: unknown): string => {
      if (!(error instanceof SettingsRefused)) return t("refused.other")
      if (error.code && t.has(`refused.${error.code}`)) return t(`refused.${error.code}`)
      return t(error.status === 403 ? "refused.right" : "refused.other")
    },
  }
}
export type SettingsWords = ReturnType<typeof useSettingsWords>

/** AZ / RU / EN on the dark band: in which language the customer's paper is looked at. */
export function LanguageSwitch({ value, onChange, label }: { value: SheetLanguage; onChange: (language: SheetLanguage) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl bg-white/[0.09] p-1">
      {SHEET_LANGUAGES.map((one) => (
        <button key={one} type="button" data-crm-color-role="toggle" aria-pressed={one === value} data-testid={`language-${one}`} onClick={() => onChange(one)}
          className={cn("min-h-10 rounded-[9px] px-3.5 text-[14.5px] font-semibold text-[#fff8f2] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]", one === value ? "bg-[#fff8f1] !text-[#2a1c12]" : "hover:bg-white/10")}>
          {one.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

/** The light panel beside the sheet on the dark band. */
export const ASK = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 rounded-[20px] bg-card p-4 text-foreground shadow-[0_20px_40px_-26px_#000] @[480px]:p-5"
export const NOTE = "rounded-[13px] bg-muted/70 px-3.5 py-2.5 text-[14.5px] leading-snug"
export const TEXT_LINK = "inline-flex min-h-10 items-center gap-2 rounded-lg text-[15px] font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:text-orange-300 [&_svg]:h-[18px] [&_svg]:w-[18px]"

export function Widget({ icon, title, children, testId }: { icon: string; title: string; children: ReactNode; testId: string }) {
  return (
    <section className={cn(PANEL, "grid grid-cols-[minmax(0,1fr)] content-start gap-3 p-4 @[760px]:p-5")} data-testid={testId}>
      <header className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={icon} alt="" className="h-10 w-10 shrink-0" />
        <h2 className="min-w-0 flex-1 text-[17.5px] font-bold leading-snug tracking-tight">{title}</h2>
      </header>
      {children}
    </section>
  )
}

export const Go = () => <ChevronRight aria-hidden className="h-[18px] w-[18px] shrink-0 text-muted-foreground" />
