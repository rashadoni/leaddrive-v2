"use client"

/** The lead's own widgets: what he asked for, why his score is what it is, the first message to him, Da Vinci's help. */
import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Building2, ChevronRight, Contact, Flag, Gauge, Globe, Loader2, Mail, MessageCircle, PenLine, Phone, RefreshCw, Route, StickyNote, Tag, Timer, Wallet, X, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { typedNumber } from "@/lib/clm/contract-documents"
import { getCurrencySymbol } from "@/lib/currency"
import { interestParts, joinRequestNotes, readRequestNotes } from "@/lib/leads/request-notes"
import { getLeadScoreFactorLabel } from "@/lib/leads/score-factor-labels"
import { scoreParts } from "@/lib/person-card/lead-model"
import { cn } from "@/lib/utils"
import { FOOT_BUTTON, sendJson, showBlock, useMoments, WALL_PANEL, Widget } from "./kit"
import { READY_ROW } from "./widgets-talk"

/* ── What he asked for ── */

export interface LeadWant {
  id: string
  interest: string | null
  notes: string | null
  estimatedValue: number | null
  product: string | null
  priority: string | null
}
/** A name and its value side by side; where the panel is too narrow for both, the value goes under the name. */
const ROW = "flex flex-wrap items-center gap-x-3 gap-y-1"
const ROW_NAME = "min-w-[76px] text-sm text-muted-foreground"
const ROW_VALUE = "min-w-0 flex-[1_1_215px]"
const PRIORITIES = ["low", "medium", "high"] as const

export function WantWidget({ lead, currency, mayEdit, saidAbove, onSaved }: { lead: LeadWant; currency: string; /** His message already stands in the band above. */ saidAbove: boolean; /** Field by field: a hidden field is not offered to be overwritten. */ mayEdit: { value: boolean; priority: boolean; notes: boolean }; onSaved: () => void }) {
  const t = useTranslations("personCard")
  const tl = useTranslations("leads")
  const { amount, locale } = useMoments()
  const request = readRequestNotes(lead.notes)
  const [note, setNote] = useState(request.note)
  const [value, setValue] = useState(() => shown(lead.estimatedValue, locale))
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState<"note" | "value" | "priority" | null>(null)
  // They may be changed elsewhere (the edit window, by voice); what is being typed here is not thrown away.
  const [seen, setSeen] = useState({ notes: lead.notes, value: lead.estimatedValue })
  if (seen.notes !== lead.notes || seen.value !== lead.estimatedValue) {
    if (note === readRequestNotes(seen.notes).note) setNote(request.note)
    if (value === shown(seen.value, locale)) setValue(shown(lead.estimatedValue, locale))
    setSeen({ notes: lead.notes, value: lead.estimatedValue })
  }
  const save = async (what: "note" | "value" | "priority", body: object, said: string) => {
    setBusy(what)
    try { await sendJson(`/api/v1/leads/${lead.id}`, "PATCH", body); toast.success(said); onSaved() } catch { toast.error(t("w.failed")) } finally { setBusy(null) }
  }
  const saveValue = () => {
    if (value === shown(lead.estimatedValue, locale)) { setWrong(false); return }
    const typed = typedAmount(value)
    setWrong(Number.isNaN(typed))
    if (!Number.isNaN(typed) && typed !== (lead.estimatedValue || null) && busy !== "value") void save("value", { estimatedValue: typed }, t("lead.valueSaved"))
  }
  const dirty = note.trim() !== request.note.trim()
  const parts = interestParts(lead.interest)
  const priority = PRIORITIES.find((one) => one === lead.priority)
  const priorityName = (one: (typeof PRIORITIES)[number]) => tl(`priority${one[0].toUpperCase()}${one.slice(1)}` as "priorityLow")
  const empty = !lead.interest && !request.message && request.rows.length === 0
  return (
    <Widget
      id="want" icon="cards/want" title={t("lead.want")} hint={t("lead.wantHint")}
    >
      {parts.length > 0
        ? <ul className="flex flex-wrap gap-2">{parts.map((part) => <li key={part} className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-orange-50 px-3 py-1.5 text-[15px] font-semibold leading-snug text-orange-800 dark:bg-orange-500/15 dark:text-orange-200"><Tag aria-hidden className="h-4 w-4 shrink-0 opacity-70" />{part}</li>)}</ul>
        : lead.interest && <p className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{lead.interest}</p>}
      {empty && <p className="text-[15px] leading-relaxed text-muted-foreground">{t("lead.wantEmpty")}</p>}
      <dl className="flex flex-col gap-2.5 text-[15px]">
        {lead.product && <div className={ROW}><dt className={ROW_NAME}>{t("lead.product")}</dt><dd className={cn(ROW_VALUE, "font-semibold [overflow-wrap:anywhere]")}>{lead.product}</dd></div>}
        {mayEdit.value ? (
          <div className={ROW}>
            <dt className={ROW_NAME}><label htmlFor="lead-value">{t("lead.value")}</label></dt>
            <dd className={ROW_VALUE}>
              <span className="relative block">
                <Input id="lead-value" inputMode="decimal" autoComplete="off" value={value} aria-invalid={wrong} placeholder={t("lead.valueAsk")} onChange={(event) => { setValue(event.target.value); setWrong(false) }} onBlur={saveValue} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }} className={cn("h-10 pr-9 text-[15px] font-semibold tabular-nums placeholder:font-normal", wrong && "border-red-500")} />
                <span aria-hidden className="absolute inset-y-0 right-3 grid place-items-center text-muted-foreground">{busy === "value" ? <Loader2 className="h-4 w-4 animate-spin" /> : getCurrencySymbol(currency)}</span>
              </span>
              {wrong && <span role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-300">{t("lead.valueWrong")}</span>}
            </dd>
          </div>
        ) : lead.estimatedValue ? <div className={ROW}><dt className={ROW_NAME}>{t("lead.value")}</dt><dd className={cn(ROW_VALUE, "font-semibold tabular-nums")}>{amount(lead.estimatedValue, currency)}</dd></div> : null}
        {(mayEdit.priority || priority) && (
          <div className={ROW}>
            <dt className={ROW_NAME}>{t("lead.priority")}</dt>
            <dd className={ROW_VALUE}>
              {mayEdit.priority ? (
                <span role="group" aria-label={t("lead.priority")} className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
                  {PRIORITIES.map((one) => (
                    <button
                      key={one} type="button" data-crm-color-role="toggle" data-testid={`lead-priority-${one}`} aria-pressed={priority === one} disabled={busy === "priority"} onClick={() => { if (priority !== one) void save("priority", { priority: one }, t("lead.prioritySaved")) }}
                      className={cn("min-h-9 rounded-lg px-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", priority === one ? "bg-card font-semibold shadow-sm" : "font-medium text-muted-foreground hover:text-foreground")}
                    >{priorityName(one)}</button>
                  ))}
                </span>
              ) : <span className="font-semibold">{priorityName(priority!)}</span>}
            </dd>
          </div>
        )}
      </dl>
      {((request.message && !saidAbove) || request.rows.length > 0) && (
        <dl data-testid="lead-request" className="flex flex-col gap-1 rounded-2xl bg-muted/60 px-3.5 py-3 text-sm leading-snug">
          {request.message && !saidAbove && <dd className="mb-1 text-[15px] leading-relaxed [overflow-wrap:anywhere]">«{request.message}»</dd>}
          {request.rows.map((row) => <div key={row.key} className="flex flex-wrap gap-x-1.5"><dt className="text-muted-foreground">{t(`lead.request.${row.key}`)}:</dt><dd className="[overflow-wrap:anywhere]">{requestValue(row.value)}</dd></div>)}
        </dl>
      )}
      {!mayEdit.notes && request.note && <p className="whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]">{request.note}</p>}
      {mayEdit.notes && (
        // The note takes what is left of the panel: a place to write, not a hole above one line.
        <form className="flex flex-1 flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save("note", { notes: joinRequestNotes(request.sheet, note) }, t("lead.noteSaved")) }}>
          <Textarea id="lead-note" rows={2} value={note} maxLength={4000} onChange={(event) => setNote(event.target.value)} aria-label={t("lead.note")} placeholder={t("lead.note")} className="min-h-[68px] flex-1 resize-none text-[15px] leading-relaxed [field-sizing:content]" />
          {dirty && <Button type="submit" variant="outline" disabled={busy !== null} data-testid="lead-note-save" className="h-11 gap-2 text-[15px] font-semibold">{busy === "note" && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{t("lead.noteSave")}</Button>}
        </form>
      )}
    </Widget>
  )
}

/** «3,600» and «3.600» are three thousand six hundred to whoever writes a deal's amount, never three and a half. */
const typedAmount = (text: string) => { const bare = text.replace(/[\s'’]/g, ""); return /^\d{1,3}([.,]\d{3})+$/.test(bare) ? Number(bare.replace(/[.,]/g, "")) : typedNumber(text) }
const shown = (value: number | null, locale: string) => (value ? value.toLocaleString(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 2 }).replace(/\u00a0/g, " ") : "")
/** «2026-11-15 08:39 UTC» is how the sheet is stored; a person reads a day and an hour. */
const requestValue = (value: string) => {
  const at = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}) UTC$/.exec(value)
  if (!at) return value
  const date = new Date(`${at[1]}-${at[2]}-${at[3]}T${at[4]}:00Z`)
  const two = (part: number) => String(part).padStart(2, "0")
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}, ${two(date.getHours())}:${two(date.getMinutes())}`
}

/* ── Why this score ── */

const SIGN: Record<string, LucideIcon> = { recency: Timer, dealPotential: Wallet, sourceQuality: Globe, engagementLevel: MessageCircle, contactCompleteness: Contact, email: Mail, phone: Phone, company: Building2, source: Globe, priority: Flag, value: Wallet, status: Route, notes: StickyNote }
/** The parts Da Vinci and the automatic scorer both count, said as questions a seller asks; the rest keep their names. */
const PLAIN = new Set(["recency", "dealPotential", "sourceQuality", "engagementLevel", "contactCompleteness"])

export function ScoreWidget({ lead, scored, mayAsk = true, onScored }: { lead: { id: string; score: number; scoreDetails: unknown }; scored: boolean; /** Da Vinci writes the score into the lead: a reader is not offered that. */ mayAsk?: boolean; onScored: () => Promise<void> | void }) {
  const t = useTranslations("personCard")
  const tl = useTranslations("leads")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  // The rules answer when Da Vinci does not; until 2026-12-25 the button passed their score for his.
  const [silent, setSilent] = useState(false)
  const details = (lead.scoreDetails ?? {}) as { reasoning?: string; aiPowered?: boolean }
  const parts = scored ? scoreParts(lead.scoreDetails) : []
  const again = async () => {
    setBusy(true)
    setSilent(false)
    let own = false
    try { own = ((await sendJson("/api/v1/lead-scoring", "POST", { leadId: lead.id, locale })).data as { aiPowered?: boolean } | undefined)?.aiPowered === true } catch { /* said below */ }
    await onScored()
    setSilent(!own)
    setBusy(false)
  }
  return (
    <Widget
      id="score" icon="kpi" title={scored ? t("lead.why", { n: percent(lead.score) }) : t("lead.scoreTitle")} hint={t("lead.scoreHint")}
      foot={mayAsk && <Button variant="outline" disabled={busy} data-testid="card-score-again" onClick={() => void again()} className="h-11 w-full gap-2 text-[15px] font-semibold">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden className="h-4 w-4" />}{busy ? t("lead.thinking") : tl("modalRecalculate")}</Button>}
    >
      {parts.length > 0 ? (
        <ul className="flex flex-1 flex-col justify-around gap-2.5" aria-label={tl("modalFactors")}>
          {parts.map(({ key, value }) => {
            const Sign = SIGN[key] ?? Gauge
            return (
              <li key={key} className="grid grid-cols-[20px_minmax(0,1.3fr)_minmax(0,1fr)_28px] items-center gap-2.5 text-[15px] font-medium leading-tight">
                <Sign aria-hidden className="h-[18px] w-[18px] text-muted-foreground" />
                <span>{PLAIN.has(key) ? t(`lead.factor.${key}` as "lead.factor.recency") : getLeadScoreFactorLabel(key, tl)}</span>
                <span aria-hidden className="h-2.5 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none", value >= 60 ? "bg-emerald-600 dark:bg-emerald-400" : value >= 40 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${value}%` }} /></span>
                <b className="text-right font-bold tabular-nums">{value}</b>
              </li>
            )
          })}
        </ul>
      ) : <p className="flex min-h-24 flex-1 items-center justify-center gap-2.5 rounded-2xl bg-muted/60 px-4 py-3 text-[15px] font-medium leading-snug"><Timer aria-hidden className="h-5 w-5 shrink-0" />{t("lead.noScoreWhy")}</p>}
      {silent
        ? <p role="alert" className="text-sm leading-relaxed text-red-700 dark:text-red-300">{tl("modalRecalculateSilent")}</p>
        : scored && (details.aiPowered === true && details.reasoning
          // eslint-disable-next-line @next/next/no-img-element
          ? <p data-testid="card-score-said" className="flex gap-2.5 rounded-2xl rounded-tl-[5px] bg-violet-50 px-3.5 py-2.5 text-sm leading-relaxed dark:bg-violet-500/15"><img src="/icons/modules/davinci.svg" alt="" className="h-6 w-6 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{details.reasoning}</span></p>
          : <p className="text-sm leading-relaxed text-muted-foreground">{t("lead.byRules")}</p>)}
    </Widget>
  )
}
export const percent = (score: number) => Math.min(100, Math.max(0, Math.round(score || 0)))

/* ── The first message ── */

const digits = (phone: string) => phone.replace(/\D/g, "")

// eslint-disable-next-line @next/next/no-img-element
export const WhatsAppSign = ({ className }: { className: string }) => <img src="/icons/documents/whatsapp.svg" alt="" className={className} />

/** Nobody has written yet: a ready text, changed if wanted, opened in the employee's own WhatsApp or mail. */
export function FirstMessageWidget({ phone, email, draft, onDraft }: { phone: string | null; email: string | null; draft: string | null; onDraft: (text: string | null) => void }) {
  const t = useTranslations("personCard")
  const write = (text: string) => { onDraft(text); showBlock("chat", "card-first") }
  const encoded = encodeURIComponent((draft ?? "").trim())
  return (
    <Widget
      id="chat" icon="omni" title={t("chat.title")} hint={t("chat.firstHint")}
      foot={draft === null ? <Button variant="outline" data-testid="card-first-own" onClick={() => write("")} className="h-11 w-full gap-2 text-[15px] font-semibold"><PenLine aria-hidden className="h-4 w-4" />{t("chat.ownWords")}</Button> : (
        <>
          {phone && <Button asChild variant="outline" className="h-11 flex-1 gap-2 px-3 text-[15px] font-semibold"><a href={`https://wa.me/${digits(phone)}${encoded ? `?text=${encoded}` : ""}`} target="_blank" rel="noopener noreferrer" data-testid="card-first-whatsapp"><WhatsAppSign className="h-5 w-5" />{t("write.whatsapp")}</a></Button>}
          {email && <Button asChild variant="outline" className="h-11 flex-1 gap-2 px-3 text-[15px] font-semibold"><a href={`mailto:${email}${encoded ? `?body=${encoded}` : ""}`} data-testid="card-first-email"><Mail aria-hidden className="h-4 w-4" />{t("write.email")}</a></Button>}
        </>
      )}
    >
      {draft === null ? (
        <>
          <p className="text-[15px] leading-relaxed text-muted-foreground">{t("chat.first")}</p>
          <ul className="flex flex-col gap-1.5">
            {(["meet", "need", "visit"] as const).map((code) => <li key={code}><button type="button" data-testid={`card-first-${code}`} onClick={() => write(t(`chat.ready.${code}`))} className={READY_ROW}><MessageCircle aria-hidden className="text-orange-700 dark:text-orange-300" />{t(`chat.ready.${code}Name`)}</button></li>)}
          </ul>
        </>
      ) : (
        <>
          <Textarea id="card-first" rows={4} value={draft} aria-label={t("chat.placeholder")} placeholder={t("chat.placeholder")} onChange={(event) => onDraft(event.target.value)} className="min-h-28 flex-1 resize-none text-[15px] leading-relaxed" />
          <button type="button" onClick={() => onDraft(null)} className="w-fit rounded text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("chat.otherText")}</button>
        </>
      )}
    </Widget>
  )
}

/* ── Da Vinci ── */

export interface LeadTool { id: string; /** A picture under `public/icons`. */ icon: string; label: string; body: () => ReactNode }

/** What Da Vinci can do for this lead, a row each; the chosen one opens under the wall in full width, and is read only then. */
export function ToolsWidget({ tools, open, onOpen }: { tools: readonly LeadTool[]; open: string | null; onOpen: (id: string | null) => void }) {
  const t = useTranslations("personCard")
  return (
    <Widget id="davinci" icon="davinci" title={t("lead.davinci")} hint={t("lead.davinciHint")}>
      <ul className="grid flex-1 auto-rows-fr grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-2">
        {tools.map((tool) => (
          <li key={tool.id} className="flex">
            <button
              type="button" data-crm-color-role="toggle" data-testid={`card-tool-${tool.id}`} aria-expanded={open === tool.id} onClick={() => { const next = open === tool.id ? null : tool.id; onOpen(next); if (next) showBlock("tool") }}
              className={cn("flex min-h-12 w-full items-center gap-3 rounded-2xl px-3.5 py-2 text-left text-[15px] font-semibold leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", open === tool.id ? "bg-violet-200/70 dark:bg-violet-500/35" : "bg-violet-50 hover:bg-violet-100 dark:bg-violet-500/15 dark:hover:bg-violet-500/25")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/icons/${tool.icon}.svg`} alt="" className="h-8 w-8 shrink-0" />
              <span className="min-w-0 flex-1">{tool.label}</span>
              <ChevronRight aria-hidden className={cn("h-4 w-4 shrink-0 text-violet-700 transition-transform dark:text-violet-300", open === tool.id && "rotate-90")} />
            </button>
          </li>
        ))}
      </ul>
    </Widget>
  )
}

export function OpenTool({ tool, onClose }: { tool: LeadTool; onClose: () => void }) {
  const t = useTranslations("personCard")
  return (
    <section id="card-tool" data-testid="card-tool-open" className={cn("flex min-w-0 scroll-mt-24 flex-col bg-card transition-shadow data-[lit=true]:ring-2 data-[lit=true]:ring-orange-500", WALL_PANEL)}>
      <header className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/icons/${tool.icon}.svg`} alt="" className="h-9 w-9 shrink-0" />
        <h3 className="min-w-0 flex-1 text-lg font-bold leading-tight">{tool.label}</h3>
        <Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-tool-close" onClick={onClose}><X aria-hidden className="h-4 w-4" />{t("w.close")}</Button>
      </header>
      <div className="min-w-0">{tool.body()}</div>
    </section>
  )
}
