"use client"

/** The parts the pages for a supplier are made of. They stand outside the CRM, in one warm look of their own, by day and by night. */
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export const PAGE = "min-h-dvh bg-[var(--pg)] text-[var(--ik)] [--pg:#f6f1ea] [--cd:#ffffff] [--rw:#f5efe8] [--ln:#eae2d8] [--ed:#d8cdc0] [--ik:#241811] [--mt:#6d6056] [--ac:#b8430c] [--on:#ffffff] [--ok:#1d6b45] [--no:#a32a1c] dark:[--pg:#171210] dark:[--cd:#231c18] dark:[--rw:#2d2520] dark:[--ln:#3a302a] dark:[--ed:#52453b] dark:[--ik:#f8f0e8] dark:[--mt:#c2b4a7] dark:[--ac:#ff9a62] dark:[--on:#241811] dark:[--ok:#7fd3a6] dark:[--no:#ff9d8f]"
export const HERO = "rounded-[26px] bg-[linear-gradient(115deg,#241811_30%,#3b2719)] text-[#fff8f2]"
export const RING = "outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--cd)]"
export const MAIN = cn("inline-flex min-h-[54px] items-center justify-center gap-2.5 rounded-2xl bg-[var(--ac)] px-6 text-[17px] font-bold text-[var(--on)] transition hover:brightness-110 disabled:opacity-60 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0", RING)
export const PLAIN = cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--ed)] bg-[var(--cd)] px-4 py-2 text-[15px] font-bold transition-colors hover:border-[var(--ik)] disabled:opacity-60 [&>svg]:h-[18px] [&>svg]:w-[18px] [&>svg]:shrink-0", RING)
export const LINK = cn("inline-flex min-h-11 items-center gap-2 rounded-md text-[15px] font-bold text-[var(--ac)] underline-offset-4 hover:underline disabled:opacity-60", RING)
export const INPUT = cn("min-h-12 w-full rounded-xl border-2 border-[var(--ed)] bg-[var(--cd)] px-3.5 py-2 text-[17px] text-[var(--ik)] placeholder:text-[var(--mt)] focus:border-[var(--ac)] aria-[invalid=true]:border-[var(--no)] dark:[color-scheme:dark]", "outline-none")

export function Card({ picture, title, text, children, testId, className }: { picture?: string; title?: ReactNode; text?: ReactNode; children?: ReactNode; testId?: string; className?: string }) {
  return (
    <section data-testid={testId} className={cn("grid gap-4 rounded-[22px] bg-[var(--cd)] p-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-30px_rgb(40_25_10/0.55)] sm:p-5", className)}>
      {title && (
        <header className="flex items-center gap-3.5">
          {picture && <Picture src={picture} />}
          <div className="min-w-0"><h2 className="text-[19px] font-extrabold leading-tight tracking-tight">{title}</h2>{text && <p className="mt-0.5 text-[15px] leading-snug text-[var(--mt)]">{text}</p>}</div>
        </header>
      )}
      {children}
    </section>
  )
}
/** The drawing stands on white in the dark theme too. */
export const Picture = ({ src, className }: { src: string; className?: string }) => (
  <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5", className)}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/icons/${src}.svg`} alt="" aria-hidden width={32} height={32} />
  </span>
)
export function Choice({ on, onPress, children, testId }: { on: boolean; onPress: () => void; children: ReactNode; testId?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPress} data-testid={testId} className={cn("inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-[var(--ed)] bg-[var(--cd)] px-4 py-1.5 text-[15px] font-semibold transition-colors hover:border-[var(--ac)] aria-pressed:border-[var(--ac)] aria-pressed:bg-[color-mix(in_srgb,var(--ac)_12%,var(--cd))]", RING)}>{children}</button>
  )
}
export function Problem({ children, testId }: { children: ReactNode; testId?: string }) {
  return <p role="alert" data-testid={testId ?? "offer-problem"} className="text-[15px] font-semibold text-[var(--no)]">{children}</p>
}
const MB = 1024 * 1024
export const sizeText = (bytes: number) => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
export function moneyText(value: number, currency: string, lang: string): string {
  const [whole, part] = value.toFixed(2).split(".")
  return `${whole.replace(/\B(?=(\d{3})+$)/g, lang === "en" ? "," : "\u00a0")}${lang === "en" ? "." : ","}${part}\u00a0${currency === "AZN" ? "₼" : currency}`
}
export const countText = (value: number, lang: string) => String(value).replace(".", lang === "en" ? "." : ",")
