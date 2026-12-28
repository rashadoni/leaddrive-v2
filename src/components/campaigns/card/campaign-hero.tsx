"use client"

/** The dark band of a campaign: how it stands, the one thing to do now, how many people, and its way to the end. */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, CalendarX2, Check, CopyPlus, Loader2, Mail, MessageCircle, MessageSquareText, Pencil, Play, Send, Square } from "lucide-react"
import { HERO, LIGHT, QUIET, fieldClass } from "@/components/invoices/board/kit"
import { useCardDays } from "@/components/tasks/card/kit"
import { scheduledAtInputValue } from "@/lib/campaigns/schedule-input"
import type { PauseReason } from "@/lib/campaigns/whatsapp-pace"
import { cn } from "@/lib/utils"
import { bandActs, isPast, isPlanning, isWizard, numText, type CampaignAct, type CampaignGroup, type StandingCampaign } from "./model"

export interface HeroCampaign extends StandingCampaign {
  id: string
  name?: string | null
  createdAt: string
  sentAt?: string | null
  totalRecipients?: number | null
  totalSent?: number | null
  testDurationHours?: number | null
}

/** What is asked about in the band before it happens. */
export type CampaignAsk = "send" | "plan" | "stop" | "resume"

/** Tomorrow at ten by the reader's clock — what the wizard offers too. */
function tomorrowAtTen() { const date = new Date(); date.setDate(date.getDate() + 1); date.setHours(10, 0, 0, 0); return date.toISOString() }

export function CampaignHero({ campaign, group, channel, about, reach, waiting, reason, opened, budget, canWrite, busy, asking, onAsk, onYes, onAct }: {
  campaign: HeroCampaign
  group: CampaignGroup
  channel: string
  /** Under the name: the channel and to whom. */
  about: ReactNode
  /** How many would get it now; null — not counted. */
  reach: number | null
  /** Of a WhatsApp campaign: how many still wait in the queue. */
  waiting: number
  reason: PauseReason | null
  /** The share that opened, only where the channel records it. */
  opened: string | null
  budget: string
  canWrite: boolean
  busy: boolean
  asking: CampaignAsk | null
  onAsk: (ask: CampaignAsk | null) => void
  onYes: (ask: CampaignAsk, at?: string) => void
  onAct: (act: "edit" | "unplan" | "copy") => void
}) {
  const t = useTranslations("campaigns.card")
  const w = useTranslations("campaigns.whatsappCheck")
  const tc = useTranslations("common")
  const locale = useLocale()
  const { day, moment } = useCardDays()
  const [at, setAt] = useState("")
  const way = useRef<HTMLOListElement>(null)
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [campaign.status])
  const askAbout = (act: CampaignAsk) => {
    // The day already written is offered again; one that has passed is not.
    if (act === "plan") setAt(scheduledAtInputValue(campaign.scheduledAt && !isPast(campaign.scheduledAt) ? campaign.scheduledAt : tomorrowAtTen()))
    onAsk(act)
  }

  const planning = isPlanning(campaign.status)
  const planned = campaign.scheduledAt ? moment(campaign.scheduledAt) : ""
  const sent = campaign.totalSent ?? 0
  const total = campaign.totalRecipients ?? 0
  const sub = group === "planned" ? t("plannedText", { when: planned })
    : group === "late" ? t("lateText", { when: planned })
    : group === "ready" && campaign.scheduledAt ? t("notPlannedText", { when: planned })
    : group === "sending" ? (campaign.type === "whatsapp" ? t("queueText", { count: waiting }) : t("sendingText"))
    : group === "paused" ? [reason && w(`reason_${reason}`), w("pausedWaiting", { count: waiting })].filter(Boolean).join(" ")
    : group === "testing" ? t("testingText", { hours: campaign.testDurationHours || 4 })
    : group === "sent" ? (campaign.sentAt ? t("sentText", { when: moment(campaign.sentAt) }) : t("sentPlain"))
    : t(`${group}Text`)

  const quiet = cn(QUIET, "max-[480px]:flex-1 max-[480px]:gap-1.5 max-[480px]:px-1.5 max-[480px]:text-[14.5px]")
  const LOOK: Record<CampaignAct, { icon: ReactNode; label: string }> = {
    wizard: { icon: <Pencil aria-hidden />, label: t("openWizard") },
    edit: { icon: <Pencil aria-hidden />, label: group === "empty" ? t("addMessage") : group === "people" ? t("pickPeople") : t("edit") },
    send: { icon: <Send aria-hidden />, label: t("send") },
    plan: { icon: <CalendarClock aria-hidden />, label: campaign.status === "scheduled" ? t("replan") : t("plan") },
    unplan: { icon: <CalendarX2 aria-hidden />, label: t("unplan") },
    resume: { icon: <Play aria-hidden />, label: w("resume") },
    stop: { icon: <Square aria-hidden />, label: t(group === "paused" ? "end" : "stop") },
    copy: { icon: <CopyPlus aria-hidden />, label: t("copy") },
  }
  const buttons = bandActs(group, { write: canWrite, wizard: isWizard(campaign), whatsapp: campaign.type === "whatsapp" }).map((act, index) => {
    const look = LOOK[act], className = index === 0 ? cn(LIGHT, "max-[480px]:w-full") : quiet
    if (act === "wizard") return <Link key={act} href={`/campaigns/new?id=${campaign.id}`} data-testid="campaign-act-wizard" className={className}>{look.icon}{look.label}</Link>
    return (
      <button
        key={act} type="button" data-testid={`campaign-act-${act}`} disabled={busy} className={className}
        onClick={() => (act === "edit" || act === "unplan" || act === "copy" ? onAct(act) : askAbout(act))}
      >{look.icon}{look.label}</button>
    )
  })

  const ask = asking === "send" ? { title: t("sendAsk"), text: [reach === null ? t("sendChannel", { channel }) : t("sendPeople", { count: reach, channel }), t("sendForever")].join(" "), yes: t("sendYes") }
    : asking === "plan" ? { title: t("planAsk"), text: t("planText"), yes: t("plan") }
    : asking === "stop" ? { title: t(group === "paused" ? "endAsk" : "stopAsk"), text: t("stopText", { count: waiting }), yes: t(group === "paused" ? "endYes" : "stopYes") }
    : { title: w("resumeConfirm"), text: w("pausedWaiting", { count: waiting }), yes: w("resume") }
  // What cannot be taken back starts on «Cancel»: a held Enter must not send it.
  const final = asking === "send" || asking === "stop"
  const past = asking === "plan" && isPast(at)

  const end = group === "failed" || group === "cancelled" ? group : "sent"
  const stages = [
    { key: "draft", label: t("stage.draft"), at: campaign.createdAt },
    { key: "scheduled", label: t("stage.scheduled"), at: campaign.status === "draft" ? null : campaign.scheduledAt },
    { key: "sending", label: t(group === "paused" ? "stage.paused" : campaign.isAbTest ? "stage.testing" : "stage.sending"), at: null },
    { key: "end", label: t(`stage.${end}`), at: end === "sent" && group === "sent" ? campaign.sentAt : null },
  ]
  const current = campaign.status === "draft" ? 0 : campaign.status === "scheduled" ? 1 : group === "sending" || group === "paused" || group === "testing" ? 2 : 3
  const bad = group === "late" || group === "paused" || group === "failed"
  const Icon = campaign.type === "email" ? Mail : campaign.type === "sms" ? MessageSquareText : campaign.type === "telegram" ? Send : MessageCircle

  return (
    <section className={HERO} data-testid="campaign-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><Icon className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" data-testid="campaign-name">{campaign.name}</h1>
              <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]">{about}</p>
            </div>
          </div>
          {asking ? (
            <div className="mt-2 grid gap-3" data-testid="campaign-ask" data-ask={asking} onKeyDown={(event) => { if (event.key === "Escape") onAsk(null) }}>
              <p className="text-[22px] font-bold leading-tight">{ask.title}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]">{ask.text}</p>
              {asking === "plan" && (
                <div className="grid max-w-[320px] gap-1.5">
                  <input type="datetime-local" autoFocus value={at} onChange={(event) => setAt(event.target.value)} aria-label={t("planAsk")} data-testid="campaign-plan-at" className={cn(fieldClass(true), "[color-scheme:dark]")} />
                  {past && <p role="alert" className="text-sm font-medium text-[#ffb3a8]">{t("planPast")}</p>}
                </div>
              )}
              <div className="flex flex-wrap gap-2.5">
                <button type="button" autoFocus={asking === "resume"} data-testid="campaign-ask-yes" disabled={busy || past} onClick={() => onYes(asking, asking === "plan" ? new Date(at).toISOString() : undefined)} className={LIGHT}>
                  {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{ask.yes}
                </button>
                <button type="button" autoFocus={final} disabled={busy} onClick={() => onAsk(null)} className={QUIET}>{tc("cancel")}</button>
              </div>
            </div>
          ) : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", bad && "text-[#ffb3a8]")} data-testid="campaign-state">{t(`state.${group}`)}</p>
            <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="campaign-sub">{sub}</p>
            {buttons.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>}
          </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{planning ? t("willGet") : t("gone")}</span>
          <strong className="text-[34px] font-bold leading-none tracking-[-0.03em] tabular-nums @[1010px]:text-[40px]" data-testid="campaign-people">{planning ? (reach === null ? "—" : numText(reach, locale)) : numText(sent, locale)}</strong>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            <div className="min-w-0">
              <dt className="text-[#dcc9ba]">{planning ? t("when") : t("ofAll")}</dt>
              <dd className="font-semibold" data-testid="campaign-when">{planning ? (campaign.status === "scheduled" && planned ? planned : t("noDay")) : numText(total, locale)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[#dcc9ba]">{opened ? t("opened") : t("budget")}</dt>
              <dd className="font-semibold" data-testid="campaign-second">{opened ?? budget}</dd>
            </div>
          </dl>
        </div>
      </div>
      <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={t("way")}>
        {stages.map((stage, index) => {
          const here = index === current
          return (
            <li
              key={stage.key} aria-current={here ? "step" : undefined} data-stage={stage.key}
              className={cn(
                "-mr-[11px] flex min-h-[56px] min-w-[6.6rem] flex-1 flex-col items-center justify-center bg-white/[0.07] px-3 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:text-sm",
                index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
                here && "bg-[#ffdcc4] text-[#6b2703]",
              )}
            >
              <span className="flex items-center gap-1.5">{index < current && stage.at && <Check className="h-4 w-4 shrink-0" aria-hidden />}{stage.label}</span>
              {stage.at && <span className="text-[11px] font-medium opacity-85 @[760px]:text-xs">{day(stage.at)}</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
