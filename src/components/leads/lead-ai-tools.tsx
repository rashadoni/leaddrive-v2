"use client"

/**
 * What Da Vinci does for one lead, each on a press: the customer's mood, tasks to give, a text to send, and what the score
 * is made of. They were four tabs of the lead's page; now they are parts of «Əlavə», looked at when they are needed.
 */
import { useEffect, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Copy, Loader2, RefreshCw, Send, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { modelConversionProbability } from "@/lib/leads/conversion-probability"
import { getLeadScoreFactorLabel } from "@/lib/leads/score-factor-labels"
import { scoreParts } from "@/lib/person-card/lead-model"
import { cn } from "@/lib/utils"

export interface LeadForTools {
  id: string
  email: string | null
  phone: string | null
  phoneWhatsApp: string | null
  telegramHandle: string | null
  score: number
  scoreDetails: { factors?: Record<string, number>; reasoning?: string; aiPowered?: boolean } | null
  lastScoredAt: string | null
}

const post = async <T,>(url: string, body: unknown): Promise<{ ok: boolean; data: T | null; error: string | null }> => {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const answer = (await response.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: string }
    return { ok: response.ok && answer.success === true, data: answer.data ?? null, error: answer.error ?? null }
  } catch { return { ok: false, data: null, error: null } }
}

/** One request to Da Vinci about this lead; a refusal is said, not left as a button that did nothing. */
function useDaVinci<T>(leadId: string, action: string) {
  const t = useTranslations("personCard")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<T | null>(null)
  const ask = async (options?: Record<string, unknown>) => {
    setBusy(true)
    const answer = await post<T>("/api/v1/ai", { action, leadId, options, locale })
    if (answer.ok && answer.data) setData(answer.data); else toast.error(t("w.failed"))
    setBusy(false)
    return answer.ok
  }
  return { ask, busy, data, setData }
}

function Ask({ busy, onClick, label, working, why }: { busy: boolean; onClick: () => void; label: string; working: string; why: string }) {
  return (
    <div className="flex flex-col items-start gap-2.5">
      <p className="max-w-[60ch] text-[15px] leading-relaxed text-muted-foreground">{why}</p>
      <Button variant="outline" disabled={busy} onClick={onClick} className="h-10 gap-2">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Sparkles aria-hidden className="h-4 w-4" />}{busy ? working : label}</Button>
    </div>
  )
}

function Again({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const t = useTranslations("leads")
  return <Button variant="outline" size="sm" disabled={busy} onClick={onClick} className="h-9 gap-1.5 px-3.5 text-sm">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden className="h-4 w-4" />}{t("modalRegenerate")}</Button>
}

const Figure = ({ label, value, className }: { label: string; value: ReactNode; className?: string }) => <div><dd className={cn("text-xl font-bold", className)}>{value}</dd><dt className="text-sm text-muted-foreground">{label}</dt></div>

/* ── Mood ── */

interface Sentiment { score: number; sentiment: string; trend: string; risk: string; confidence: number; summary: string }

export function LeadMoodTool({ leadId }: { leadId: string }) {
  const t = useTranslations("leads")
  const { ask, busy, data } = useDaVinci<Sentiment>(leadId, "sentiment")
  if (!data) return <Ask busy={busy} onClick={() => void ask()} label={t("modalAnalyzeSentiment")} working={t("modalAnalyzing")} why={t("modalSentimentDesc")} />
  const trend = data.trend === "improving" ? t("modalTrendImproving") : data.trend === "stable" ? t("modalTrendStable") : t("modalTrendUnknown")
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-10 gap-y-4">
        <Figure label={t("modalSentimentLabel")} value={`${data.sentiment}, ${data.score}%`} />
        <Figure label={t("modalTrend")} value={trend} />
        <Figure label={t("modalRisk")} value={data.risk} className={data.risk === "HIGH" ? "text-red-700 dark:text-red-300" : undefined} />
        <Figure label={t("modalConfidence")} value={`${data.confidence}%`} />
      </dl>
      <p className="max-w-[70ch] text-[15px] leading-relaxed">{data.summary}</p>
      <div><Again busy={busy} onClick={() => void ask()} /></div>
    </div>
  )
}

/* ── Tasks ── */

interface SuggestedTask { title: string; description?: string; priority?: string; type?: string; dueDate?: string }

export function LeadTasksTool({ leadId, onCreated }: { leadId: string; onCreated: () => void }) {
  const t = useTranslations("leads")
  const tp = useTranslations("personCard")
  const { ask, busy, data } = useDaVinci<{ strategy: string; tasks: SuggestedTask[] }>(leadId, "tasks")
  const [created, setCreated] = useState<Record<number, boolean>>({})
  const [saving, setSaving] = useState(false)
  const tasks = data?.tasks ?? []
  const create = async (indexes: number[]) => {
    setSaving(true)
    for (const index of indexes) {
      const task = tasks[index]
      const answer = await post("/api/v1/tasks", { title: task.title.slice(0, 200), description: task.description, priority: (task.priority || "medium").toLowerCase(), dueDate: task.dueDate || undefined, relatedType: "lead", relatedId: leadId })
      if (answer.ok) setCreated((now) => ({ ...now, [index]: true })); else toast.error(answer.error ?? tp("w.failed"))
    }
    setSaving(false)
    onCreated()
  }
  if (!data) return <Ask busy={busy} onClick={() => void ask()} label={t("modalGenerateTasks")} working={t("modalGenerating")} why={t("modalTasksDesc")} />
  const left = tasks.map((_, index) => index).filter((index) => !created[index])
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[70ch] text-[15px] leading-relaxed">{data.strategy}</p>
      <ul className="flex flex-col divide-y">
        {tasks.map((task, index) => (
          <li key={index} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0">
            <span className="min-w-0 flex-[1_1_280px]"><span className="block text-[15px] font-semibold leading-snug">{task.title}</span><span className="block text-sm leading-snug text-muted-foreground">{[task.dueDate, task.description].filter(Boolean).join(". ")}</span></span>
            {created[index] ? <Badge variant="secondary" className="gap-1"><Check aria-hidden className="h-3.5 w-3.5" />{tp("lead.taskMade")}</Badge> : <Button variant="outline" size="sm" disabled={saving} onClick={() => void create([index])} className="h-9 px-3.5 text-sm">{tp("task.add")}</Button>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {left.length > 1 && <Button variant="outline" size="sm" disabled={saving} onClick={() => void create(left)} className="h-9 gap-1.5 px-3.5 text-sm">{saving && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{t("modalCreateAllTasks")}</Button>}
        <Again busy={busy || saving} onClick={() => { setCreated({}); void ask() }} />
      </div>
    </div>
  )
}

/* ── A text to send ── */

type Channel = "email" | "sms" | "whatsapp" | "telegram"
const CHANNELS: ReadonlyArray<{ id: Channel; type: string }> = [{ id: "email", type: "Email" }, { id: "sms", type: "SMS" }, { id: "whatsapp", type: "WhatsApp" }, { id: "telegram", type: "Telegram" }]
const addressOf = (channel: Channel, lead: LeadForTools): string | null => (channel === "email" ? lead.email : channel === "sms" ? lead.phone : channel === "whatsapp" ? lead.phoneWhatsApp || lead.phone : lead.telegramHandle)

export function LeadTextTool({ lead, onSent }: { lead: LeadForTools; onSent: () => void }) {
  const t = useTranslations("leads")
  const tp = useTranslations("personCard")
  const [channel, setChannel] = useState<Channel>("email")
  const [topic, setTopic] = useState("welcome")
  const [tone, setTone] = useState("professional")
  const [instructions, setInstructions] = useState("")
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle")
  const [refused, setRefused] = useState<string | null>(null)
  const { ask, busy, data, setData } = useDaVinci<{ subject?: string; body: string }>(lead.id, "text")
  const to = addressOf(channel, lead)
  const write = async () => { setState("idle"); setRefused(null); await ask({ textType: CHANNELS.find((one) => one.id === channel)!.type, topic, tone, instructions }) }
  const send = async () => {
    if (!data || !to) return
    setState("sending"); setRefused(null)
    const answer = await post("/api/v1/inbox", { channel, to, body: data.body, leadId: lead.id, ...(channel === "email" ? { subject: data.subject } : {}) })
    setState(answer.ok ? "sent" : "idle")
    if (answer.ok) onSent(); else setRefused(answer.error ?? tp("w.failed"))
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 @[640px]:grid-cols-2 @[1000px]:grid-cols-4">
        <div>
          <Label htmlFor="lead-text-channel">{t("modalTextType")}</Label>
          <Select id="lead-text-channel" value={channel} onChange={(event) => { setChannel(event.target.value as Channel); setData(null); setState("idle"); setRefused(null) }}>
            {CHANNELS.map((one) => <option key={one.id} value={one.id}>{one.type}</option>)}
          </Select>
        </div>
        {channel !== "whatsapp" && (
          <>
            <div>
              <Label htmlFor="lead-text-topic">{t("modalTopic")}</Label>
              <Select id="lead-text-topic" value={topic} onChange={(event) => setTopic(event.target.value)}>
                <option value="welcome">{t("modalWelcome")}</option><option value="follow_up">{t("modalFollowUp")}</option><option value="offer">{t("modalOffer")}</option><option value="meeting_request">{t("modalMeetingRequest")}</option>
                <option value="reminder">{t("modalReminder")}</option><option value="thank_you">{t("modalThankYou")}</option><option value="reengagement">{t("modalReengagement")}</option><option value="custom">{t("modalCustom")}</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="lead-text-tone">{t("modalTone")}</Label>
              <Select id="lead-text-tone" value={tone} onChange={(event) => setTone(event.target.value)}>
                <option value="professional">{t("modalProfessional")}</option><option value="friendly">{t("modalFriendly")}</option><option value="formal">{t("modalFormal")}</option><option value="persuasive">{t("modalPersuasive")}</option>
              </Select>
            </div>
            <div><Label htmlFor="lead-text-more">{t("modalExtraInstructions")}</Label><Input id="lead-text-more" value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder={t("modalExtraInstructionsPlaceholder")} /></div>
          </>
        )}
      </div>
      {/* A lead who has not written lately takes only an approved template: free text is not even offered. */}
      {channel === "whatsapp" ? <WhatsAppTemplate lead={lead} to={to} onSent={onSent} /> : (
        <>
          {!data && <div><Button variant="outline" disabled={busy} onClick={() => void write()} className="h-10 gap-2">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Sparkles aria-hidden className="h-4 w-4" />}{busy ? t("modalGenerating") : t("modalGenerateText")}</Button></div>}
          {data && (
            <div className="flex flex-col gap-3">
              {channel === "email" && <div><Label htmlFor="lead-text-subject">{t("modalSubject")}</Label><Input id="lead-text-subject" value={data.subject ?? ""} onChange={(event) => setData({ ...data, subject: event.target.value })} /></div>}
              <div><Label htmlFor="lead-text-body">{t("modalText")}</Label><Textarea id="lead-text-body" rows={8} value={data.body} onChange={(event) => setData({ ...data, body: event.target.value })} className="text-[15px]" /></div>
              {refused && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{refused}</p>}
              <div className="flex flex-wrap gap-2">
                {to && <Button variant="outline" size="sm" disabled={state !== "idle"} onClick={() => void send()} data-testid="lead-text-send" className="h-9 gap-1.5 px-3.5 text-sm font-semibold">{state === "sending" ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}{state === "sent" ? t("modalSent") : `${tp("chat.send")}: ${to}`}</Button>}
                <Button variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(data.body)} className="h-9 gap-1.5 px-3.5 text-sm"><Copy aria-hidden className="h-4 w-4" />{t("modalCopy")}</Button>
                <Again busy={busy} onClick={() => void write()} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

interface Template { id: string; name: string; language: string; category: string; bodyText: string | null; variables: string[] }

function WhatsAppTemplate({ lead, to, onSent }: { lead: LeadForTools; to: string | null; onSent: () => void }) {
  const t = useTranslations("leads")
  const tp = useTranslations("personCard")
  const locale = useLocale()
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [picked, setPicked] = useState("")
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<"suggest" | "send" | null>(null)
  const [sent, setSent] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  useEffect(() => {
    let stale = false
    fetch("/api/v1/whatsapp/templates?status=APPROVED").then((res) => res.json()).then((body) => { if (!stale) setTemplates(body.success ? body.data : []) }).catch(() => { if (!stale) setTemplates([]) })
    return () => { stale = true }
  }, [])
  const template = templates?.find((one) => one.id === picked) ?? null
  const pick = (id: string) => { setPicked(id); setSent(false); setRefused(null); setValues(Object.fromEntries((templates?.find((one) => one.id === id)?.variables ?? []).map((name) => [name, ""]))) }
  const suggest = async () => {
    if (!template) return
    setBusy("suggest")
    const answer = await post<{ variables: Record<string, string> }>("/api/v1/ai", { action: "whatsapp_fill_template", leadId: lead.id, locale, options: { variables: template.variables, templateName: template.name, templateBody: template.bodyText || "" } })
    if (answer.data?.variables) setValues((now) => ({ ...now, ...answer.data!.variables })); else toast.error(tp("w.failed"))
    setBusy(null)
  }
  const send = async () => {
    if (!template || !to) return
    setBusy("send"); setRefused(null)
    const answer = await post("/api/v1/whatsapp/send", { to, templateName: template.name, languageCode: template.language, variables: values, leadId: lead.id })
    if (answer.ok) { setSent(true); onSent() } else setRefused(answer.error ?? tp("w.failed"))
    setBusy(null)
  }
  if (templates === null) return <Loader2 aria-hidden className="h-5 w-5 animate-spin text-muted-foreground" />
  if (templates.length === 0) return <p className="text-[15px] leading-relaxed text-muted-foreground">{t("waNoTemplates")} {t.rich("waSyncHint", { link: (chunks) => <a href="/settings/channels/whatsapp" className="font-medium text-orange-700 underline dark:text-orange-300">{chunks}</a> })}</p>
  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{t("waApiDesc")}</p>
      <div className="max-w-xl"><Label htmlFor="lead-wa-template">{t("waTemplate")}</Label><Select id="lead-wa-template" value={picked} onChange={(event) => pick(event.target.value)}><option value="">{t("waSelectTemplate")}</option>{templates.map((one) => <option key={one.id} value={one.id}>{one.name} ({one.language})</option>)}</Select></div>
      {template && (
        <>
          {template.variables.map((name) => <div key={name} className="max-w-xl"><Label htmlFor={`lead-wa-${name}`}>{`{{${name}}}`}</Label><Input id={`lead-wa-${name}`} value={values[name] ?? ""} onChange={(event) => setValues((now) => ({ ...now, [name]: event.target.value }))} placeholder={t("waVarPlaceholder")} /></div>)}
          {template.bodyText && <p className="max-w-xl whitespace-pre-wrap rounded-2xl rounded-br-md bg-emerald-100 px-3.5 py-2.5 text-[15px] leading-snug text-emerald-950 dark:bg-emerald-500/20 dark:text-emerald-50">{template.bodyText.replace(/\{\{([^}]+)\}\}/g, (_, name: string) => values[name.trim()] || `{{${name}}}`)}</p>}
          {refused && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{refused}</p>}
          <div className="flex flex-wrap gap-2">
            {to ? <Button variant="outline" size="sm" disabled={busy !== null || sent} onClick={() => void send()} className="h-9 gap-1.5 px-3.5 text-sm font-semibold">{busy === "send" ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}{sent ? t("modalSent") : `${tp("chat.send")}: ${to}`}</Button> : <span className="text-sm text-muted-foreground">{t("waNoPhone")}</span>}
            {template.variables.length > 0 && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void suggest()} className="h-9 gap-1.5 px-3.5 text-sm">{busy === "suggest" ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Sparkles aria-hidden className="h-4 w-4" />}{tp("lead.fillIn")}</Button>}
          </div>
        </>
      )}
    </div>
  )
}

/* ── The score ── */

export function LeadScoreTool({ lead, onScored }: { lead: LeadForTools; onScored: () => Promise<void> | void }) {
  const t = useTranslations("leads")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  // Only Da Vinci's own estimate. The card used to show the score × 0.85 for every lead the model had not estimated.
  const chance = modelConversionProbability(lead.scoreDetails)
  // The rules answer when Da Vinci does not; until 2026-12-25 the button passed their score for his.
  const [silent, setSilent] = useState(false)
  const again = async () => {
    setBusy(true)
    setSilent(false)
    const answer = await post<{ aiPowered?: boolean }>("/api/v1/lead-scoring", { leadId: lead.id, locale })
    await onScored()
    setSilent(!answer.ok || answer.data?.aiPowered !== true)
    setBusy(false)
  }
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-10 gap-y-4">
        <Figure label={t("modalScore")} value={lead.lastScoredAt ? Math.min(100, Math.max(0, Math.round(lead.score || 0))) : "–"} />
        <Figure label={t("modalConversion")} value={chance === null ? "–" : `${chance}%`} />
      </dl>
      {chance === null && <p className="max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{t("convProbNone")}</p>}
      {lead.scoreDetails?.reasoning && <p className="max-w-[70ch] text-[15px] leading-relaxed">{lead.scoreDetails.reasoning}</p>}
      {lead.scoreDetails?.factors && (
        <ul className="flex max-w-xl flex-col gap-2.5" aria-label={t("modalFactors")}>
          {scoreParts(lead.scoreDetails).map(({ key, value }) => (
            <li key={key} className="grid grid-cols-[minmax(0,1fr)_120px_44px] items-center gap-3 text-[15px]">
              <span>{getLeadScoreFactorLabel(key, t)}</span>
              <span aria-hidden className="h-2.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-orange-500" style={{ width: `${value}%` }} /></span>
              <span className="text-right font-semibold tabular-nums">{value}%</span>
            </li>
          ))}
        </ul>
      )}
      {silent && <p role="alert" className="max-w-[70ch] text-sm leading-relaxed text-red-700 dark:text-red-300">{t("modalRecalculateSilent")}</p>}
      <div><Button variant="outline" size="sm" disabled={busy} onClick={() => void again()} className="h-9 gap-1.5 px-3.5 text-sm">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden className="h-4 w-4" />}{busy ? t("modalRecalculating") : t("modalRecalculate")}</Button></div>
    </div>
  )
}
