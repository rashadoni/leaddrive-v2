"use client"

/**
 * The small parts the customer's page of an invoice is made of (docs/mockups/invoice-page). It stands outside the CRM and is
 * in the company's own colour (`--sheet`), so its colours are its own, not the CRM's theme.
 */
import type { ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { sumText } from "../board/kit"

export const PAGE = "[--pg:#f5f2ee] [--cd:#ffffff] [--rw:#f3efea] [--ln:#ebe5de] [--ed:#d9d1c8] [--ik:#1f1a16] [--mt:#6b625b] [--tx:var(--sheet)] dark:[--pg:#161311] dark:[--cd:#221d19] dark:[--rw:#2b2520] dark:[--ln:#372f29] dark:[--ed:#4a4038] dark:[--ik:#f6efe8] dark:[--mt:#bcb0a5] dark:[--tx:color-mix(in_srgb,var(--sheet)_40%,white)]"
export const SOFT = "bg-[color-mix(in_srgb,var(--sheet)_9%,var(--cd))]"
export const MUTED = "text-[var(--mt)]"
export const RING = "outline-none focus-visible:ring-2 focus-visible:ring-[var(--tx)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--cd)]"
export const MAIN = cn("flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[var(--sheet)] px-5 py-2 text-center text-[16.5px] font-bold text-white transition hover:brightness-110 disabled:opacity-60 [&>svg]:h-[22px] [&>svg]:w-[22px] [&>svg]:shrink-0", RING)
export const PLAIN = cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--ed)] bg-[var(--cd)] px-4 py-2 text-center text-[14.5px] font-bold transition-colors hover:border-[var(--ik)] disabled:opacity-60 [&>svg]:h-[18px] [&>svg]:w-[18px] [&>svg]:shrink-0", RING)
export const LINK = cn("inline-flex min-h-11 items-center gap-2 rounded-md text-[14.5px] font-bold text-[var(--tx)] underline decoration-transparent underline-offset-4 hover:decoration-current", RING)
const CHOICE = cn("inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--ed)] bg-[var(--cd)] px-4 py-1.5 text-[14.5px] font-semibold transition-colors hover:border-[var(--tx)] aria-pressed:border-[var(--tx)] aria-pressed:bg-[color-mix(in_srgb,var(--sheet)_9%,var(--cd))] aria-pressed:shadow-[inset_0_0_0_1px_var(--tx)]", RING)
export const INPUT = cn("min-h-12 w-full rounded-xl border border-[var(--ed)] bg-[var(--cd)] px-3.5 py-2.5 text-base text-[var(--ik)] placeholder:text-[var(--mt)] dark:[color-scheme:dark]", RING)

const HALF_YEAR = 182 * 86_400_000

export function usePageWords() {
  const t = useTranslations("invoicePage")
  const locale = useLocale()
  return {
    t, locale,
    money: (amount: number, currency: string) => sumText(amount, currency, locale),
    /** «12 yanvar», in English «12 January» as the sheet beside writes it; the year is named only of a day far from the company's today. */
    day: (value: string, today: string) => formatDate(`${value.slice(0, 10)}T00:00:00.000Z`, locale === "en" ? "en-GB" : locale, { day: "numeric", month: "long", timeZone: "UTC", ...(Math.abs(Date.parse(value.slice(0, 10)) - Date.parse(today)) < HALF_YEAR ? {} : { year: "numeric" }) }),
  }
}
export type PageWords = ReturnType<typeof usePageWords>

export function Card({ title, children, className, testId }: { title?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section data-testid={testId} className={cn("grid gap-3 rounded-[22px] bg-[var(--cd)] px-4 py-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-30px_rgb(40_25_10/0.55)] @[840px]:px-5 @[840px]:py-[18px]", className)}>
      {title && <h2 className="text-lg font-extrabold leading-snug tracking-tight">{title}</h2>}
      {children}
    </section>
  )
}

export function Choice({ on, onPress, children }: { on: boolean; onPress: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onPress} className={CHOICE}>{children}</button>
}

// eslint-disable-next-line @next/next/no-img-element
export const Picture = ({ src, className }: { src: string; className?: string }) => <img src={src} alt="" aria-hidden className={cn("h-9 w-9 shrink-0", className)} />
