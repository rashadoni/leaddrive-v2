"use client"

/** The white blocks under the band: what is sent, to whom, what came of it, the A/B test and the money. */
import { useEffect, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Trophy } from "lucide-react"
import { InfoHint } from "@/components/info-hint"
import { Block } from "@/components/tasks/card/kit"
import { LETTER_BAND } from "@/lib/campaigns/wizard-letter"
import { cn } from "@/lib/utils"
import { numText, type CampaignMessage } from "./model"

const share = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 100) : 0)

function Bar({ percent, tone = "bg-orange-600 dark:bg-orange-400" }: { percent: number | null; tone?: string }) {
  return <div className="h-2.5 overflow-hidden rounded-full bg-muted">{percent !== null && percent > 0 && <div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.min(Math.max(percent, 2), 100)}%` }} />}</div>
}

export function Row({ label, children, testId, hint }: { label: ReactNode; children: ReactNode; testId?: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5" data-testid={testId}>
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground">{label}{hint && <InfoHint text={hint} size={13} />}</span>
      <span className="max-w-[70%] shrink-0 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{children}</span>
    </div>
  )
}

export interface CampaignFigures {
  sent: number
  opened: number | null
  clicked: number | null
  bounced: number | null
  unsubscribed: number | null
  spam: number | null
  openRate: number | null
  clickRate: number | null
  bounceRate: number | null
  /** Something went out on a channel that records neither opens nor clicks. */
  notRecorded: boolean
}

/** Sent → opened → clicked as one falling row; what the channel does not record is «—», never 0. */
export function ResultsBlock({ figures }: { figures: CampaignFigures }) {
  const t = useTranslations("campaigns")
  const locale = useLocale()
  const count = (value: number | null) => (value === null ? "—" : numText(value, locale))
  const percent = (value: number | null) => (value === null ? "—" : `${value}%`)
  const steps = [
    { key: "open", kpi: "opens", label: t("opens"), hint: t("hintOpens"), value: figures.opened, rate: figures.openRate, tone: undefined },
    { key: "click", kpi: "clicks", label: t("clicks"), hint: t("hintClicks"), value: figures.clicked, rate: figures.clickRate, tone: "bg-emerald-600 dark:bg-emerald-400" },
    { key: "bounce", kpi: "bounces", label: t("detailBounces"), hint: t("hintBounces"), value: figures.bounced, rate: figures.bounceRate, tone: "bg-red-500" },
  ]
  return (
    <Block title={<span data-testid="campaign-delivery-rates">{t("card.results")}</span>} testId="campaign-results">
      <div className="grid gap-4">
        <div>
          <div className="flex items-baseline justify-between gap-3"><span>{t("sent")}</span><strong className="text-xl tabular-nums" data-testid="campaign-kpi-sent">{count(figures.sent)}</strong></div>
          <Bar percent={figures.sent > 0 ? 100 : null} tone="bg-foreground/60" />
        </div>
        {steps.map((step) => (
          <div key={step.key}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex items-center gap-1">{step.label} <InfoHint text={step.hint} size={13} /></span>
              <span className="flex items-baseline gap-2.5 tabular-nums">
                <strong className="text-xl" data-testid={`campaign-kpi-${step.kpi}`}>{count(step.value)}</strong>
                <span className="w-11 text-right text-muted-foreground" data-testid={`campaign-rate-${step.key}`}>{percent(step.rate)}</span>
              </span>
            </div>
            <Bar percent={step.rate} tone={step.tone} />
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3 border-t pt-3">
          {[{ key: "unsubscribes", label: t("detailUnsubscribes"), hint: t("hintUnsubscribes"), value: figures.unsubscribed }, { key: "spam", label: t("detailSpam"), hint: t("hintSpam"), value: figures.spam }].map((item) => (
            <div key={item.key}>
              <span className="flex items-center gap-1 text-sm text-muted-foreground">{item.label} <InfoHint text={item.hint} size={13} /></span>
              <strong className="text-xl tabular-nums" data-testid={`campaign-kpi-${item.key}`}>{count(item.value)}</strong>
            </div>
          ))}
        </div>
        {figures.notRecorded && <p className="text-sm text-muted-foreground">{t("detailEngagementEmailOnly")}</p>}
      </div>
    </Block>
  )
}

interface TemplateView { name: string; subject: string | null; htmlBody: string | null }

/** What people get — read from where the send reads it, not from a field of its own. */
export function MessageBlock({ message, campaign, went, orgId }: { message: CampaignMessage; campaign: { name?: string | null; subject?: string | null; type: string }; went: boolean; orgId?: string }) {
  const t = useTranslations("campaigns.card")
  const tc = useTranslations("common")
  const templateId = message.kind === "template" ? message.templateId : null
  const [read, setRead] = useState<{ id: string; view: TemplateView | "gone" | "failed" } | null>(null)
  const template = read?.id === templateId ? read.view : null
  useEffect(() => {
    if (!templateId) return
    let active = true
    fetch(`/api/v1/email-templates/${templateId}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      .then(async (response) => { if (response.status === 404) return "gone" as const; const json = await response.json(); return response.ok && json.data ? (json.data as TemplateView) : ("failed" as const) })
      .catch(() => "failed" as const)
      .then((view) => { if (active) setRead({ id: templateId, view }) })
    return () => { active = false }
  }, [templateId, orgId])

  const email = campaign.type === "email"
  const box = "whitespace-pre-line rounded-2xl border bg-muted/40 p-4 [overflow-wrap:anywhere]"
  const note = "text-sm text-amber-800 dark:text-amber-300"
  return (
    <Block title={t(went ? "messageSent" : "message")} testId="campaign-message">
      <div className="grid gap-3" data-kind={message.kind}>
        {email && <p data-testid="campaign-subject"><span className="text-muted-foreground">{t("subject")}: </span><strong className="[overflow-wrap:anywhere]">{campaign.subject || campaign.name}</strong></p>}
        {message.kind === "letter" && (
          <div className="overflow-hidden rounded-2xl border bg-white text-[#1c1917]">
            <div aria-hidden className="h-2" style={{ backgroundColor: LETTER_BAND[message.letter.kind] }} />
            <div className="grid gap-3 p-4">
              {message.letter.heading && <p className="text-lg font-bold leading-snug [overflow-wrap:anywhere]">{message.letter.heading}</p>}
              {message.letter.body && <p className="whitespace-pre-line [overflow-wrap:anywhere]">{message.letter.body}</p>}
              {message.letter.buttonText && <span className="justify-self-start rounded-lg px-4 py-2 font-semibold text-white" style={{ backgroundColor: LETTER_BAND[message.letter.kind] }}>{message.letter.buttonText}</span>}
            </div>
          </div>
        )}
        {message.kind === "template" && (
          template === null ? <p className="text-sm text-muted-foreground">{tc("loading")}</p>
          : template === "gone" ? <p className={note} role="status">{t("templateGone")}</p>
          : template === "failed" ? <p className={note} role="status">{t("templateFailed")}</p>
          : <>
            <p><span className="text-muted-foreground">{t("template")}: </span><strong>{template.name}</strong></p>
            {/* A letter is somebody's HTML: shown in a frame that runs no script and reaches nothing of the CRM. */}
            {template.htmlBody && <iframe sandbox="" srcDoc={template.htmlBody} title={template.name} className="h-[320px] w-full rounded-2xl border bg-white" />}
          </>
        )}
        {message.kind === "whatsapp" && <>
          <p><span className="text-muted-foreground">{t("waTemplate")}: </span><strong className="[overflow-wrap:anywhere]">{message.name}</strong>{message.language && <span className="text-muted-foreground"> · {message.language}</span>}</p>
          {message.variables.length > 0 && <div className="divide-y rounded-2xl border px-4 py-1">{message.variables.map(([key, value]) => <Row key={key} label={key}>{value}</Row>)}</div>}
        </>}
        {message.kind === "text" && <p className={box}>{message.text}</p>}
        {message.kind === "subject" && <p className={note} role="status">{t("onlySubject")}</p>}
        {message.kind === "name" && <p className={note} role="status">{t("onlyName", { name: campaign.name ?? "" })}</p>}
      </div>
    </Block>
  )
}

export interface CampaignVariantResult { id: string; name: string; subject?: string | null; totalSent: number; totalOpened: number; totalClicked: number; isWinner?: boolean }

export function VariantsBlock({ variants, subject, started, children }: { variants: readonly CampaignVariantResult[]; subject: string; started: boolean; children?: ReactNode }) {
  const t = useTranslations("campaigns")
  const tab = useTranslations("abTest")
  const locale = useLocale()
  return (
    <Block title={t("card.abTest")} testId="campaign-variants">
      {variants.length === 0 ? <p className="text-muted-foreground">{tab("noVariants")}</p> : (
        <div className="grid gap-3 @[640px]:grid-cols-2">
          {variants.map((variant) => (
            <div key={variant.id} className={cn("grid content-start gap-2.5 rounded-2xl border p-4", variant.isWinner && "border-emerald-600 bg-emerald-50 dark:bg-emerald-500/10")}>
              <div className="flex items-center justify-between gap-2">
                <strong>{variant.name}</strong>
                {variant.isWinner && <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300"><Trophy className="h-4 w-4" aria-hidden />{tab("winner")}</span>}
              </div>
              <p className="[overflow-wrap:anywhere]">{variant.subject || subject}</p>
              {started && <>
                <p className="text-sm text-muted-foreground">{t("sent")}: <span className="tabular-nums">{numText(variant.totalSent, locale)}</span></p>
                {[{ label: t("openRate"), value: share(variant.totalOpened, variant.totalSent), tone: undefined }, { label: t("clickRate"), value: share(variant.totalClicked, variant.totalSent), tone: "bg-emerald-600 dark:bg-emerald-400" }].map((rate) => (
                  <div key={rate.label}>
                    <div className="flex justify-between text-sm"><span>{rate.label}</span><strong className="tabular-nums">{variant.totalSent > 0 ? `${rate.value}%` : "—"}</strong></div>
                    <Bar percent={variant.totalSent > 0 ? rate.value : null} tone={rate.tone} />
                  </div>
                ))}
              </>}
            </div>
          ))}
        </div>
      )}
      {children}
    </Block>
  )
}
