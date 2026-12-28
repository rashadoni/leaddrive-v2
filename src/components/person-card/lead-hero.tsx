"use client"

/**
 * The dark band at the top of a lead (owner 2026-12-25, docs/mockups/lead-card-2 — «Давай, строй»): who this is, how long
 * he waits and in which words, one filled button, the score as a dial and the four stages under it. What stood in three
 * boxes, with «Zəng et» twice and «Tapşırıq» three times, is said here once.
 */
import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Building2, Check, Clock, Copy, Globe, Handshake, Mail, PhoneCall, UserRound } from "lucide-react"
import { toast } from "sonner"
import { Hint } from "@/components/hint"
import { LIGHT } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { StepView } from "./main-step"
import type { HeadPoint } from "./person-head"
import { showBlock } from "./kit"

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"
/** The quiet buttons of the band: words on glass, never filled. */
export const QUIET = cn("inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-white/25 bg-white/[0.08] px-4 text-[15px] font-semibold text-[#fff8f2] transition-colors hover:border-white/50 hover:bg-white/15 max-sm:flex-[1_1_40%] [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0", FOCUS)

/** The band of a person, a lead or a contact: who this is, what to do now, how things stand, and the way under it. */
export function PersonBand({ tour, name, position, company, source, phone, email, tag, lastTouch, dial, foot, children }: {
  /** Whose tour walks over the band. */
  tour: "lead" | "contact"
  name: string
  position?: string | null
  company?: { id?: string | null; name: string } | null
  source?: string | null
  phone?: string | null
  email?: string | null
  /** «İtirilib», «Aktiv deyil», where it is so. */
  tag?: string
  /** `undefined` — not read yet. */
  lastTouch: string | null | undefined
  dial: ReactNode
  foot?: ReactNode
  children: ReactNode
}) {
  const t = useTranslations("personCard")
  const initials = name.trim().split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase()
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); toast.success(t("head.copied")) } catch { /* the number stays on the screen to be selected */ }
  }
  return (
    <section id="card-now" data-testid="card-head" className="scroll-mt-24 overflow-hidden rounded-[24px] bg-[linear-gradient(115deg,#241811_30%,#3b2719)] text-[#fff8f2] shadow-[0_24px_44px_-30px_rgb(40_22_8/0.8)]">
      <div className={cn("grid gap-5 p-4 sm:p-6 @[760px]:gap-7", Boolean(dial) && (tour === "lead" ? "@[760px]:grid-cols-[minmax(0,1fr)_250px]" : "@[760px]:grid-cols-[minmax(0,1fr)_290px]"))}>
        <div className="flex min-w-0 flex-col gap-5">
          <div className={cn("flex gap-3.5", tour === "contact" ? "items-start @[760px]:items-center" : "items-center")}>
            <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-xl font-bold text-[#7a2c03]">{initials}</span>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{name}{tag && <span className="rounded-full bg-[#ffd9d5] px-2.5 py-1 text-[13px] font-semibold leading-none text-[#8c1d16]">{tag}</span>}</h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-[#dcc9ba] [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0">
                {position && <span>{position}</span>}
                {company && <span className="inline-flex min-w-0 items-center gap-1.5"><Building2 aria-hidden />{company.id ? <Link href={`/companies/${company.id}`} className={cn("rounded font-medium text-[#ffc7a3] underline-offset-4 hover:underline", FOCUS)}>{company.name}</Link> : company.name}</span>}
                {source && <span className="inline-flex items-center gap-1.5"><Globe aria-hidden />{source}</span>}
                {phone && <Hint text={t("head.copy")}><button type="button" onClick={() => void copy(phone)} className={cn("inline-flex items-center gap-1.5 rounded tabular-nums hover:text-white", FOCUS)}><PhoneCall aria-hidden />{phone}<Copy aria-hidden className="!h-3.5 !w-3.5 opacity-70" /></button></Hint>}
                {email && <Hint text={t("head.copyEmail")}><button type="button" onClick={() => void copy(email)} className={cn("inline-flex min-w-0 items-center gap-1.5 rounded text-left hover:text-white", FOCUS)}><Mail aria-hidden /><span className="[overflow-wrap:anywhere]">{email}</span><Copy aria-hidden className="!h-3.5 !w-3.5 opacity-70" /></button></Hint>}
                {(lastTouch || (tour === "contact" && lastTouch === null)) && <Hint text={t("head.atHint")}><span tabIndex={0} data-testid="card-last-touch" className="inline-flex items-center gap-1.5"><Clock aria-hidden />{lastTouch ? t("head.at", { what: lastTouch }) : t("head.never")}</span></Hint>}
              </p>
            </div>
          </div>
          <div data-tour-id={`${tour}-step`} className="min-w-0">{children}</div>
        </div>
        {dial}
      </div>
      {foot}
    </section>
  )
}

/** The one thing to do now: how long it waits, the customer's own words, the button; other ways to reach him beside it. */
export function HeroStep({ tour, step, done, doneTitle, quiet, then = [] }: { tour: "lead" | "contact"; step: StepView | undefined; done: string; doneTitle?: string; quiet: ReactNode; /** What waits after it, each to be pressed out of turn. */ then?: readonly StepView[] }) {
  const t = useTranslations("personCard")
  return (
    <div data-testid="card-step" data-step={step?.id ?? "none"} className="flex flex-col items-start gap-3">
      <h2 className="text-balance text-[26px] font-bold leading-[1.12] tracking-tight @[760px]:text-[33px]">{step ? step.title : doneTitle ?? t("step.doneTitle")}</h2>
      {step?.quote
        && <blockquote className="line-clamp-4 max-w-[60ch] rounded-2xl rounded-tl-[5px] bg-[#fff8f1] px-4 py-2.5 text-base font-medium leading-relaxed text-[#2a1c12] [overflow-wrap:anywhere]">«{step.quote}»</blockquote>}
      {(!step?.quote || tour === "contact") && <p className="max-w-[60ch] text-[15px] leading-relaxed text-[#dcc9ba]">{step ? step.why : done}</p>}
      <div data-tour-id={`${tour}-actions`} id="card-acts" className="mt-1 flex w-full flex-wrap gap-2.5">
        {step && tour === "contact" && <button type="button" data-testid="card-step-go" onClick={step.run} className={cn(LIGHT, "max-sm:basis-full")}>{step.icon}{step.go}</button>}
        {step && tour === "lead" && <Button size="lg" data-crm-accent="" data-testid="card-step-go" onClick={step.run} className="h-[52px] gap-2.5 !rounded-xl px-6 text-[17px] font-semibold shadow-[0_10px_22px_-12px_#000] max-sm:basis-full [&_svg]:size-5">{step.icon}{step.go}</Button>}
        {quiet}
      </div>
      {then.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-sm text-[#dcc9ba]">{t("step.then")}</span>
          {then.map((next) => <Hint key={next.id} text={t("step.thenHint")}><button type="button" data-testid={`card-then-${next.id}`} onClick={next.run} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/25 px-3.5 text-sm font-medium text-[#fff8f2] transition-colors hover:border-white/50 hover:bg-white/15 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0", FOCUS)}>{next.icon}{next.short}</button></Hint>)}
        </div>
      )}
    </div>
  )
}

const ARC = Math.PI * 82

/** 0–100 as a half circle with the number in it. */
export function HalfDial({ value, color }: { value: number | null; color: string }) {
  return (
    <span className="relative block w-[124px] shrink-0 @[760px]:w-[190px]">
      <svg viewBox="0 0 196 118" aria-hidden className="block w-full">
        <path d="M16 106a82 82 0 0 1 164 0" fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth="17" strokeLinecap="round" />
        {value !== null && value > 0 && <path d="M16 106a82 82 0 0 1 164 0" fill="none" stroke={color} strokeWidth="17" strokeLinecap="round" strokeDasharray={`${(ARC * value) / 100} ${ARC * 2}`} className="transition-[stroke-dasharray] duration-1000 ease-out motion-reduce:transition-none" />}
      </svg>
      <b className="absolute inset-x-0 bottom-0 text-center text-[32px] leading-none tracking-tight tabular-nums @[760px]:text-5xl">{value ?? "–"}</b>
    </span>
  )
}

/** The score as a half dial, what it means in words, and the way to its reasons. */
export function ScoreDial({ score, chance }: { /** null — not counted yet. */ score: number | null; chance: number | null }) {
  const t = useTranslations("personCard")
  const level = score === null ? "unknown" : score >= 70 ? "strong" : score >= 40 ? "middle" : "weak"
  const color = level === "strong" ? "#5fce97" : level === "middle" ? "#ffb03a" : "#ff8a6b"
  return (
    <div data-tour-id="lead-mood" data-testid="card-mood" data-level={level} className="flex items-center gap-5 border-t border-white/15 pt-4 @[760px]:flex-col @[760px]:justify-center @[760px]:gap-2 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0 @[760px]:text-center">
      <HalfDial value={score} color={color} />
      <span className="flex min-w-0 flex-col gap-0.5 @[760px]:items-center">
        <b className="text-lg leading-snug">{score === null ? t("lead.noScore") : t(`lead.${level as "strong" | "middle" | "weak"}`)}</b>
        <span className="text-sm leading-snug text-[#dcc9ba]">{score === null ? t("lead.noScoreWhy") : chance !== null ? t("lead.chance", { n: chance }) : t("lead.outOf")}</span>
        {score !== null && <button type="button" data-testid="card-score-why" onClick={() => showBlock("score")} className={cn("min-h-9 w-fit rounded-lg text-[15px] font-semibold text-[#ffc7a3] underline decoration-[#ffc7a3]/40 underline-offset-4 hover:decoration-current @[760px]:px-2", FOCUS)}>{t("lead.whyShort", { n: score })}</button>}
      </span>
    </div>
  )
}

const SIGNS = [<UserRound key="0" aria-hidden />, <PhoneCall key="1" aria-hidden />, <Check key="2" aria-hidden />, <Handshake key="3" aria-hidden />]
const TONE: Record<HeadPoint["tone"], string> = {
  done: "bg-[#1d5a41] text-[#d9f5e6] enabled:hover:bg-[#256d50]",
  now: "bg-[#ffe3cf] text-[#5a2003]",
  bad: "bg-[#ffe3cf] text-[#5a2003]",
  todo: "bg-white/[0.07] text-[#dcc9ba] enabled:hover:bg-white/15 enabled:hover:text-white",
}
/** Each stage is an arrow into the next one; the first starts flat and the last ends flat. */
const SHAPE = ["[clip-path:polygon(0_0,calc(100%-13px)_0,100%_50%,calc(100%-13px)_100%,0_100%)]", "[clip-path:polygon(0_0,calc(100%-13px)_0,100%_50%,calc(100%-13px)_100%,0_100%,13px_50%)]", "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,13px_50%)]"]

export function LeadWay({ points, label }: { points: readonly HeadPoint[]; label: string }) {
  return (
    <ol aria-label={label} data-testid="card-path" className="grid grid-cols-4 bg-black/20">
      {points.map((point, index) => {
        const last = index === points.length - 1
        const arrow = (
          <button
            type="button" data-crm-color-role="status" data-testid={point.press?.testId} disabled={!point.press || point.press.disabled} onClick={point.press?.run}
            className={cn("flex min-h-[56px] items-center justify-center gap-1 text-[15px] font-semibold leading-tight transition-colors max-sm:flex-col max-sm:text-[12px] max-sm:tracking-[-0.03em] sm:gap-2.5 [&_svg]:h-[18px] [&_svg]:w-[18px] [&_svg]:shrink-0 sm:[&_svg]:h-5 sm:[&_svg]:w-5", index === 0 ? "pl-1" : last ? "pl-2 sm:pl-5" : "pl-3 sm:pl-5", last ? "w-full" : "w-[calc(100%+9px)]", SHAPE[index === 0 ? 0 : last ? 2 : 1], TONE[point.tone], "focus-visible:underline focus-visible:outline-none")}
          >
            {SIGNS[index]}
            <span className="text-left max-sm:text-center">{point.title}{point.sub && <span className="block text-[13px] font-medium max-sm:hidden">{point.sub}</span>}</span>
          </button>
        )
        return <li key={point.title} aria-current={point.tone === "now" ? "step" : undefined} className="min-w-0">{point.press ? <Hint text={point.press.hint}>{arrow}</Hint> : arrow}</li>
      })}
    </ol>
  )
}
