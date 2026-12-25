"use client"

/** Why the score is what it is, line by line: points that add up to it, or what Da Vinci gave each part out of twenty. */
import { useTranslations } from "next-intl"
import { BriefcaseBusiness, Building2, Contact, Flag, Gauge, Globe, Mail, MessageCircle, Phone, Route, Sparkles, StickyNote, Timer, Wallet, type LucideIcon } from "lucide-react"
import { getLeadScoreFactorLabel } from "@/lib/leads/score-factor-labels"
import { scoreReasons, type LeadScoreLine } from "@/lib/person-card/lead-model"
import { cn } from "@/lib/utils"

const SIGN: Record<string, LucideIcon> = { start: Sparkles, person: BriefcaseBusiness, recency: Timer, dealPotential: Wallet, sourceQuality: Globe, engagementLevel: MessageCircle, contactCompleteness: Contact, email: Mail, phone: Phone, company: Building2, source: Globe, priority: Flag, value: Wallet, status: Route, notes: StickyNote }
/** The parts every scorer counts, said as questions a seller asks; the rest keep their names. */
const PLAIN = new Set(["start", "person", "recency", "dealPotential", "sourceQuality", "engagementLevel", "contactCompleteness"])

const tone = ({ key, kind, value, bar }: LeadScoreLine) => {
  if (kind === "points") return value < 0 ? "bg-red-500" : key === "start" ? "bg-slate-400 dark:bg-slate-500" : "bg-emerald-600 dark:bg-emerald-400"
  return bar >= 60 ? "bg-emerald-600 dark:bg-emerald-400" : bar >= 40 ? "bg-amber-500" : "bg-red-500"
}
const figure = ({ kind, value }: LeadScoreLine) => (kind === "of20" ? `${value}/20` : kind === "share" ? `${value}%` : value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0")

export function ScoreReasons({ details, className }: { details: unknown; className?: string }) {
  const t = useTranslations("personCard")
  const tl = useTranslations("leads")
  const { lines, beyond } = scoreReasons(details)
  if (lines.length === 0) return null
  return (
    <>
      <ul className={cn("flex flex-col gap-2.5", className)} aria-label={tl("modalFactors")} data-testid="score-reasons">
        {lines.map((line) => {
          const Sign = SIGN[line.key] ?? Gauge
          return (
            <li key={line.key} data-reason={line.key} className="grid grid-cols-[20px_minmax(0,1.3fr)_minmax(0,1fr)_44px] items-center gap-2.5 text-[15px] font-medium leading-tight">
              <Sign aria-hidden className="h-[18px] w-[18px] text-muted-foreground" />
              <span>{PLAIN.has(line.key) ? t(`lead.factor.${line.key}` as "lead.factor.recency") : getLeadScoreFactorLabel(line.key, tl)}</span>
              {line.word ? <span className="col-span-2 text-right text-sm text-muted-foreground">{t(`lead.reason.${line.word}`)}</span> : (
                <>
                  <span aria-hidden className="h-2.5 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none", tone(line))} style={{ width: `${line.bar}%` }} /></span>
                  <b className={cn("whitespace-nowrap text-right font-bold tabular-nums", line.kind === "points" && line.value < 0 && "text-red-700 dark:text-red-300")}>{figure(line)}</b>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {beyond && <p className="text-sm leading-relaxed text-muted-foreground">{t(`lead.reason.${beyond}`)}</p>}
    </>
  )
}
