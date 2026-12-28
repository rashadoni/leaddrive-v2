"use client"

/**
 * The words and the small parts of «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй»). The band, the
 * fields and the letters are those of the other screens of «Finance»; every figure comes from the functions the server
 * counts with (lib/finance/envelopes/plan.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { dayText, sumText } from "@/components/invoices/board/kit"
import { stateOf, type EnvelopeAim, type EnvelopeKind, type EnvelopeRule, type EnvelopeState } from "@/lib/finance/envelopes/plan"
import type { MoveHow } from "@/lib/finance/envelopes/types"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { monthName } from "../bank/money-feed"

export const FUNDS_PATH = "/finance/funds"
export const FUNDS_API = "/api/finance/envelopes"

export const KIND_ICON: Record<EnvelopeKind, string> = {
  tax: "/icons/accounting/tax.svg", salary: "/icons/documents/salary.svg", reserve: "/icons/modules/insurance.svg", bonus: "/icons/documents/bonus.svg",
  leave: "/icons/documents/leave.svg", purchase: "/icons/modules/procurement.svg", loan: "/icons/accounting/term.svg", other: "/icons/accounting/other.svg",
}
export function KindIcon({ kind, className }: { kind: EnvelopeKind; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={KIND_ICON[kind]} alt="" className={cn("h-9 w-9 shrink-0", className)} />
}

/** A refusal of the server with its code: the screen says it in its own words. */
export class EnvelopeRefused extends Error {
  constructor(readonly status: number, readonly code: string | null, readonly details: { left?: number; currency?: string }) { super(code ?? String(status)) }
}
export async function askFunds<T = unknown>(path: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${FUNDS_API}${path}`, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const answer = await response.json().catch(() => ({})) as { data?: T; code?: string; details?: { left?: number; currency?: string } }
  if (!response.ok) throw new EnvelopeRefused(response.status, answer.code ?? null, answer.details ?? {})
  return answer.data as T
}

/** Only the latest question is answered on the screen: a slow answer to the previous one is not laid over it. */
export function useFunds<T>(path: string) {
  // With its address: what was read of one envelope is never shown as another.
  const [held, setHeld] = useState<{ path: string; data: T } | null>(null)
  const [failed, setFailed] = useState<false | "missing" | "failed">(false)
  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const answer = await askFunds<T>(path)
      if (mine === latest.current) { setHeld({ path, data: answer }); setFailed(false) }
    } catch (error) { if (mine === latest.current) setFailed(error instanceof EnvelopeRefused && error.status === 404 ? "missing" : "failed") }
  }, [path])
  useEffect(() => { void read() }, [read])
  return { data: held?.path === path ? held.data : null, failed, read }
}

/** «20 yanvara»: by which day — Azerbaijani says it with an ending of its own. */
const AZ_BY = ["yanvara", "fevrala", "marta", "aprelə", "maya", "iyuna", "iyula", "avqusta", "sentyabra", "oktyabra", "noyabra", "dekabra"]

/** «2028-ci il», «2030-cu il»: the ending follows how the last digit is said. */
const inYear = (value: string) => `${value.slice(0, 4)}-${({ "0": "cu", "3": "cü", "4": "cü", "6": "cı", "9": "cu" } as Record<string, string>)[value[3]] ?? "ci"} il`

export function useEnvelopeWords() {
  const t = useTranslations("setAside")
  const locale = useLocale()
  const money = (amount: number, currency: string) => sumText(amount, currency, locale)
  /** Whole sums lose their zeros: an envelope is measured in hundreds. */
  const round = (amount: number, currency: string) => money(amount, currency).replace(/[.,]00(?=\u00a0)/, "")
  /** A day of these months needs no year: in December «20 yanvar» is the one that comes. */
  const near = (value: string) => Math.abs(new Date(value).getTime() - Date.now()) < 300 * 86_400_000
  const day = (value: string | null | undefined) => (value ? dayText(value, locale).replace(near(value) ? /,? \d{4}.*$/ : /\s*г\.$/, "") : "")
  const by = (value: string) => (locale === "az" ? `${near(value) ? "" : `${inYear(value)} `}${Number(value.slice(8, 10))} ${AZ_BY[Number(value.slice(5, 7)) - 1]}` : day(value))
  const month = (id: string, withYear = false) => monthName(id, locale, withYear)
  /** Under a narrow column: «iyl», «янв». */
  const monthShort = (id: string) => formatDate(`${id.slice(0, 7)}-01T00:00:00.000Z`, locale, { month: "short", timeZone: "UTC" }).replace(".", "").slice(0, 3)
  /** Inside a sentence: with a small letter, but not in English. */
  const monthIn = (id: string, withYear = false) => (locale === "en" ? month(id, withYear) : month(id, withYear).toLocaleLowerCase(locale))
  const percent = (share: number) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { maximumFractionDigits: 1 }).format(share * 100)
  return {
    t, locale, money, round, day, by, month, monthIn, monthShort, percent,
    /** How it stands, and the one thing worth adding to it. */
    state: (aim: EnvelopeAim & { currency: string }, state: EnvelopeState): { title: string; sub: string } => {
      const sum = (amount: number) => round(amount, aim.currency)
      const rest = (aim.goal ?? 0) - (aim.paid ?? 0)
      const until = aim.due ? t("state.until", { day: by(aim.due), sum: sum(state.missing) }) : t("state.noDay", { sum: sum(state.missing) })
      switch (state.id) {
        case "paid": return { title: t("state.paid"), sub: t("state.paidText") }
        case "full": return { title: t("state.full"), sub: aim.paid ? t("state.fullPaid", { paid: sum(aim.paid), left: sum(aim.sum) }) : aim.due ? t("state.ready", { day: by(aim.due) }) : "" }
        case "intime": return { title: t("state.intime", { day: day(state.on) }), sub: until }
        case "short": return { title: t("state.short", { day: by(aim.due!), sum: sum(state.lack) }), sub: state.lack < state.missing ? t("state.byItself", { sum: sum(rest - state.lack), goal: sum(rest) }) : until }
        case "someday": return { title: t("state.someday", { month: monthIn(state.on!, true) }), sub: until }
        case "never": return { title: t("state.never", { sum: sum(state.missing) }), sub: t("state.neverText") }
        case "past": return { title: t("state.past", { sum: sum(state.missing) }), sub: t("state.pastText", { day: day(aim.due) }) }
        case "aimless": return { title: t("state.aimless"), sub: t("state.aimlessText") }
      }
    },
    rule: (rule: Pick<EnvelopeRule, "share" | "monthly">, currency: string) => (rule.share ? t("rule.share", { percent: percent(rule.share) }) : t("rule.monthly", { sum: round(rule.monthly ?? 0, currency) })),
    /** What moved it, in a line. */
    how: (how: MoveHow, currency: string): string => {
      switch (how.kind) {
        case "share": return t("how.share", { who: how.who ?? how.number, sum: round(how.sum, currency), percent: percent(how.percent / 100) })
        case "month": return t("how.month", { month: how.month ? monthIn(how.month, true) : "" })
        case "hand": return how.mine ? t("how.you") : how.by ? t("how.person", { name: how.by }) : t("how.hand")
        case "bank": return [t("how.bank", { day: day(how.on) }), how.who ?? (how.category && t.has(`bankWord.${how.category}`) ? t(`bankWord.${how.category}`) : null)].filter(Boolean).join(": ")
        case "paid": return `${how.what}, ${how.who}`
        case "lost": return t("how.lost")
        case "note": return how.text ?? t("how.hand")
      }
    },
    refusal: (error: unknown): string => {
      if (!(error instanceof EnvelopeRefused)) return t("refused.other")
      const { left, currency } = error.details
      if (error.code && t.has(`refused.${error.code}`)) return t(`refused.${error.code}`, { left: typeof left === "number" ? money(left, currency ?? "") : "" })
      return t(error.status === 403 ? "refused.right" : "refused.other")
    },
  }
}
export type EnvelopeWords = ReturnType<typeof useEnvelopeWords>

export const STATE_TONE = { good: "text-emerald-700 dark:text-emerald-400", wait: "text-amber-800 dark:text-amber-300", off: "text-muted-foreground" } as const

export function StateLine({ aim, perDay, today }: { aim: EnvelopeAim & { currency: string }; perDay: number; today: string }) {
  const words = useEnvelopeWords()
  const state = stateOf(aim, perDay, today)
  const said = words.state(aim, state)
  return (
    <p className="grid gap-0.5" data-testid="envelope-state" data-state={state.id}>
      <b className={cn("flex items-baseline gap-2 text-[15px] font-semibold leading-snug", STATE_TONE[state.tone])}><i aria-hidden className="h-2 w-2 shrink-0 -translate-y-px rounded-full bg-current" />{said.title}</b>
      {said.sub && <span className="text-[14px] leading-snug text-muted-foreground">{said.sub}</span>}
    </p>
  )
}

export interface Bar { key: string; label: string; /** Where the columns are narrow. */ short?: string; sum: number; colour: string; pale?: boolean }
/** Columns against the sum that is needed: what was in the envelope, or what a new one will hold. */
export function Bars({ bars, goal, goalText, dark, text }: { bars: readonly Bar[]; goal: number; goalText: string; dark?: boolean; text: (sum: number) => string }) {
  const top = Math.max(goal, ...bars.map((bar) => bar.sum), 0.01)
  const height = (sum: number) => `${(Math.max(0, sum) / top) * 100}%`
  return (
    <div className="relative" data-testid="envelope-bars">
      <div className="grid items-start gap-1.5 pt-6 @[420px]:gap-2.5" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>
        {bars.map((bar) => (
          <div key={bar.key} className="grid justify-items-center gap-1.5 text-center">
            <span className="relative block h-[150px] w-full">
              <span className="absolute inset-x-0 bottom-0 mx-auto block max-w-[70px] rounded-b-[4px] rounded-t-[9px] transition-[height] duration-500 motion-reduce:transition-none" style={{ height: height(bar.sum), minHeight: 5, background: bar.colour, opacity: bar.pale ? 0.5 : 1 }} />
              <b className={cn("absolute inset-x-0 z-[1] mx-auto w-fit whitespace-nowrap rounded-[5px] px-1 text-[12px] font-semibold leading-[18px] tabular-nums @[420px]:text-[13.5px]", dark ? "bg-[#2f2018] text-[#fff8f2]" : "bg-card")} style={{ bottom: `calc(${height(bar.sum)} + 5px)` }}>{text(bar.sum)}</b>
            </span>
            <small className={cn("min-h-[2.5em] text-[11.5px] leading-tight @[420px]:text-[12.5px]", dark ? "text-[#dcc9ba]" : "text-muted-foreground")}>{bar.short ? <><span className="@[620px]:hidden">{bar.short}</span><span className="hidden @[620px]:inline">{bar.label}</span></> : bar.label}</small>
          </div>
        ))}
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-6 h-[150px]">
        <i className={cn("absolute inset-x-0 border-t-2 border-dashed", dark ? "border-white/45" : "border-foreground/25")} style={{ bottom: height(goal) }} />
        <span className={cn("absolute left-0 rounded-[5px] pr-1.5 text-[12.5px] font-semibold", dark ? "text-[#fff8f2]" : "text-muted-foreground")} style={{ bottom: `calc(${height(goal)} + 4px)` }}>{goalText}</span>
      </div>
    </div>
  )
}
