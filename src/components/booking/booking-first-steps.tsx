"use client"

/**
 * «İlk addımlar» — the card a new organisation finds on «Görüşlər» instead of
 * an empty day: its own services, its hours, the link, and the WhatsApp bot.
 *
 * Which steps are done is the server's answer (src/lib/booking/first-steps.ts):
 * a service saved anywhere counts, so the card never asks for something that
 * already exists. When it has nothing to say — every step done, or a client
 * has already booked — the screen shows what it always showed (`fallback`).
 *
 * Mockup approved by the owner on 2026-12-02 («Давай»), with his two rules:
 * the services are typed in, never picked from somebody else's list, and the
 * price is optional.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { formatWeekday } from "@/lib/format-date"
import { Check, Copy, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CrmSection } from "@/components/ui/crm-section"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Weekday, WeeklyHours } from "@/lib/booking/availability"
import { FIRST_STEPS_WEEK as WEEK, hoursFormOf, hoursSummary, weeklyFromHoursForm, type HoursForm, type WhatsAppStep } from "@/lib/booking/first-steps"
import { servicePriceLabel } from "@/lib/booking/service"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { BookingChip } from "./booking-chip"
import { BookingHostChoice } from "./booking-host-choice"
import { useBookingWords } from "./booking-words"

export interface FirstStepsData {
  steps: { services: boolean; hours: boolean; shared: boolean; whatsapp: WhatsAppStep }
  done: number
  total: number
  show: boolean
  services: { id: string; title: string; durationMinutes: number; price: string | null; priceCurrency: string | null }[]
  servicesCount: number
  weekly: WeeklyHours
  link: { title: string; url: string } | null
  hosts: { id: string; name: string }[]
  currency: string
}

type StepId = "services" | "hours" | "shared" | "whatsapp"
const STEPS: StepId[] = ["services", "hours", "shared", "whatsapp"]
const DURATIONS = [15, 30, 45, 60, 90, 120]
/** Sunday, 7 January 2024: day `n` of WEEKDAYS is this plus n days. */
const WEEKDAY_ANCHOR = Date.UTC(2024, 0, 7)
const DAY_MS = 86_400_000

async function send(body: Record<string, unknown>): Promise<{ data: FirstStepsData | null; code: string | null }> {
  const response = await fetch("/api/v1/booking-pages/first-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null)
  const json = await response?.json().catch(() => null)
  if (!response?.ok || !json?.success) return { data: null, code: typeof json?.code === "string" ? json.code : "ERROR" }
  return { data: json.data as FirstStepsData, code: null }
}

function isDone(data: FirstStepsData, step: StepId): boolean {
  return step === "whatsapp" ? data.steps.whatsapp !== null : data.steps[step]
}

export function BookingFirstSteps({ identity, fallback, onChanged }: {
  /** Organisation and user, so «Sonra» is remembered per person, per company. */
  identity: string
  /** What the screen shows when the card has nothing to say. */
  fallback: ReactNode
  /** A service was added or the hours changed: the day behind the card is out of date. */
  onChanged: () => void
}) {
  const t = useTranslations("booking")
  const [data, setData] = useState<FirstStepsData | null>(null)
  const [opened, setOpened] = useState<StepId | null>(null)
  const storageKey = `booking-first-steps-later:${identity}`
  const [later, setLater] = useState(false)

  useEffect(() => {
    try { setLater(window.localStorage.getItem(storageKey) === "1") } catch { setLater(false) }
  }, [storageKey])

  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    void fetch("/api/v1/booking-pages/first-steps", { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => { if (body?.success && !controller.signal.aborted) setData(body.data as FirstStepsData) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [identity])

  const remember = useCallback((value: boolean) => {
    setLater(value)
    try {
      if (value) window.localStorage.setItem(storageKey, "1")
      else window.localStorage.removeItem(storageKey)
    } catch { /* a private window keeps it for this visit only */ }
  }, [storageKey])

  const update = useCallback((next: FirstStepsData, changed: boolean) => {
    setData(next)
    setOpened(null)
    if (changed) onChanged()
  }, [onChanged])

  if (!data || !data.show) return <>{fallback}</>
  const current = STEPS.find((step) => !isDone(data, step)) ?? null
  const open = opened ?? current

  // «Sonra» folds the card to one line and gives the screen back what it
  // always showed; the steps are one click away, never gone.
  if (later) {
    return <>
      <CrmSection className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" aria-label={t("fsEyebrow")}>
        <p className="min-w-0 text-sm"><span className="font-semibold">{t("fsEyebrow")}</span> · <span className="text-muted-foreground">{t("fsProgress", { done: data.done, total: data.total })}</span></p>
        <Button className="ml-auto" size="sm" variant="outline" onClick={() => remember(false)}>{t("fsContinue")}</Button>
      </CrmSection>
      {fallback}
    </>
  }

  return <CrmSection aria-labelledby="first-steps-title" className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-xl space-y-1">
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-primary">{t("fsEyebrow")}</p>
        <h2 id="first-steps-title" className="text-xl font-bold">{t("fsTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("fsHint")}</p>
      </div>
      <div className="flex items-center gap-3">
        <div className="w-40 space-y-1.5">
          <p className="text-sm font-semibold">{t("fsProgress", { done: data.done, total: data.total })}</p>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round((data.done / data.total) * 100)}%` }} />
          </div>
        </div>
        <Button variant="ghost" onClick={() => remember(true)}>{t("fsLater")}</Button>
      </div>
    </div>

    <ol className="space-y-3">
      {STEPS.map((step, index) => <StepRow
        key={step}
        step={step}
        number={index + 1}
        done={isDone(data, step)}
        open={open === step}
        summary={<StepSummary step={step} data={data} />}
        onOpen={() => setOpened(step)}
      >
        {step === "services" ? <ServicesStep data={data} onSaved={(next) => update(next, true)} />
          : step === "hours" ? <HoursStep data={data} onSaved={(next) => update(next, true)} />
            : step === "shared" ? <ShareStep data={data} onSaved={(next) => update(next, false)} />
              : <WhatsAppStepBody onSaved={(next) => update(next, false)} />}
      </StepRow>)}
    </ol>
  </CrmSection>
}

function StepRow({ step, number, done, open, summary, onOpen, children }: {
  step: StepId
  number: number
  done: boolean
  open: boolean
  summary: ReactNode
  onOpen: () => void
  children: ReactNode
}) {
  const t = useTranslations("booking")
  const title = t(`fsStep_${step}`)
  return <li className={cn("flex gap-4 rounded-xl border p-4", open ? "border-primary/30 bg-primary/5" : "border-border")} data-step={step} data-state={open ? "open" : done ? "done" : "waiting"}>
    <span
      aria-hidden="true"
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
        open ? "bg-primary text-primary-foreground" : done ? "bg-emerald-600 text-white dark:bg-emerald-500" : "border-2 border-border text-muted-foreground",
      )}
    >{done && !open ? <Check className="h-4 w-4" /> : number}</span>
    <div className="min-w-0 flex-1 space-y-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-x-2 text-base font-semibold">
            {title}
            {done ? <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">· {t("fsReady")}</span> : null}
            {step === "whatsapp" && !done ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t("fsOptional")}</span> : null}
          </h3>
          {done && !open ? <p className="mt-0.5 text-sm text-muted-foreground">{summary}</p> : null}
        </div>
        {done && !open ? <Button variant="link" size="sm" className="h-auto px-0" onClick={onOpen}>{t("fsChange")}</Button> : null}
      </div>
      {open ? children : null}
    </div>
  </li>
}

function StepSummary({ step, data }: { step: StepId; data: FirstStepsData }) {
  const t = useTranslations("booking")
  const shortDay = useShortDay()
  if (step === "services") {
    const names = data.services.slice(0, 3).map((service) => service.title).join(", ")
    return <>{t("fsServicesDone", { count: data.servicesCount, names: data.servicesCount > 3 ? `${names}…` : names })}</>
  }
  if (step === "hours") {
    const form = hoursFormOf(data.weekly)
    const hours = hoursSummary(form, shortDay)
    return <>{form.breakStart && form.breakEnd ? t("fsHoursWithBreak", { hours, from: form.breakStart, to: form.breakEnd }) : hours}</>
  }
  if (step === "shared") return <>{t("fsSharedDone")}</>
  return <>{data.steps.whatsapp === "on" ? t("fsWhatsAppOn") : t("fsWhatsAppSkip")}</>
}

function useShortDay() {
  const locale = useLocale()
  return useMemo(() => {
    // Through format-date, not Intl: Chrome ships no Azerbaijani day names and
    // printed «Mon», «Tue» on an Azerbaijani screen.
    return (day: Weekday) => formatWeekday(WEEKDAY_ANCHOR + Number(day) * DAY_MS, locale, "short", "UTC").replace(/\.$/, "")
  }, [locale])
}

function ServicesStep({ data, onSaved }: { data: FirstStepsData; onSaved: (next: FirstStepsData) => void }) {
  const t = useTranslations("booking")
  const locale = useLocale()
  const words = useBookingWords()
  const [title, setTitle] = useState("")
  const [duration, setDuration] = useState(45)
  const [price, setPrice] = useState("")
  const [hostIds, setHostIds] = useState<string[]>(() => data.hosts.map((host) => host.id))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [choiceSaving, setChoiceSaving] = useState(false)
  const [choiceStatus, setChoiceStatus] = useState<"saved" | "failed" | null>(null)
  const several = data.hosts.length > 1

  async function add() {
    if (!title.trim()) { setError(t("fsServiceErrName")); return }
    if (!hostIds.length) { setError(t("fsServiceErrWho")); return }
    const amount = price.trim() ? Number(price.trim().replace(",", ".")) : null
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) { setError(t("fsServiceErrPrice")); return }
    setSaving(true); setError("")
    const result = await send({ step: "service", title: title.trim(), durationMinutes: duration, price: amount, hostIds })
    setSaving(false)
    if (!result.data) { setError(t("errSave")); return }
    setTitle(""); setPrice("")
    onSaved(result.data)
  }

  async function chooseHost(clientPicksHost: boolean) {
    const previous = words.vocabulary
    words.setVocabulary({ ...previous, clientPicksHost })
    setChoiceSaving(true); setChoiceStatus(null)
    const response = await fetch("/api/v1/booking-pages/vocabulary", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...previous, clientPicksHost }),
    }).catch(() => null)
    const body = await response?.json().catch(() => null)
    setChoiceSaving(false)
    if (!response?.ok || !body?.success) { words.setVocabulary(previous); setChoiceStatus("failed"); return }
    words.setVocabulary(body.data.vocabulary)
    setChoiceStatus("saved")
  }

  const shownWords = [words.vocabulary.item ?? t("stepService"), ...(words.vocabulary.host && !words.vocabulary.noHost ? [words.vocabulary.host] : [])].map((word) => `«${word}»`)
  let wordList = shownWords.join(", ")
  try { wordList = new Intl.ListFormat(locale, { type: "conjunction" }).format(shownWords) } catch { /* older engines join with commas */ }

  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{t("fsServicesHint")}</p>
    {data.services.length ? <ul className="flex flex-wrap gap-2" aria-label={t("fsServicesAdded")}>
      {data.services.map((service) => {
        const money = servicePriceLabel(service, locale)
        return <li key={service.id} className="rounded-full border border-border bg-card px-3 py-1 text-sm">
          {service.title} · {t("minutes", { count: service.durationMinutes })}{money ? ` · ${money}` : ""}
        </li>
      })}
    </ul> : null}

    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-1">
        <Label htmlFor="fs-service-title">{t("fsServiceName")}</Label>
        <Input id="fs-service-title" value={title} maxLength={120} placeholder={t("fsServiceNamePlaceholder")} disabled={saving} onChange={(event) => setTitle(event.target.value)} className="min-h-11" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="fs-service-duration">{t("fsServiceDuration")}</Label>
        <select id="fs-service-duration" value={duration} disabled={saving} onChange={(event) => setDuration(Number(event.target.value))} className="block min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {DURATIONS.map((minutes) => <option key={minutes} value={minutes}>{t("minutes", { count: minutes })}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="fs-service-price">{t("fsServicePrice")} <span className="font-normal text-muted-foreground">· {t("fsOptional")}</span></Label>
        <div className="relative">
          <Input id="fs-service-price" value={price} inputMode="decimal" disabled={saving} onChange={(event) => setPrice(event.target.value)} className="min-h-11 pr-10" aria-describedby="fs-service-price-hint" />
          <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{getCurrencySymbol(data.currency)}</span>
        </div>
      </div>
    </div>
    <p id="fs-service-price-hint" className="-mt-2 text-xs text-muted-foreground">{t("fsServicePriceHint")}</p>

    {several ? <div className="space-y-2">
      <p className="text-sm font-semibold">{t("colHosts")}</p>
      <div className="flex flex-wrap gap-2">
        {data.hosts.map((host) => {
          const on = hostIds.includes(host.id)
          return <BookingChip key={host.id} active={on} disabled={saving} onClick={() => setHostIds(on ? hostIds.filter((id) => id !== host.id) : [...hostIds, host.id])}>
            {on ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}{host.name}
          </BookingChip>
        })}
      </div>
    </div> : null}

    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={() => void add()} disabled={saving}>{t("fsServiceAdd")}</Button>
      {data.servicesCount ? <Button variant="ghost" asChild><Link href="/meetings/services">{t("fsServicesAll")}</Link></Button> : null}
    </div>

    {several && !words.vocabulary.noHost ? <div className="space-y-2 border-t border-primary/20 pt-4">
      <BookingHostChoice value={words.vocabulary.clientPicksHost} disabled={choiceSaving} onChange={(next) => void chooseHost(next)} />
      {choiceStatus === "saved" ? <p role="status" className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" aria-hidden="true" />{t("vocabSaved")}</p> : null}
      {choiceStatus === "failed" ? <p role="alert" className="text-sm text-destructive">{t("errSave")}</p> : null}
    </div> : null}

    <p className="flex flex-wrap items-center gap-x-2 border-t border-primary/20 pt-3 text-sm text-muted-foreground">
      {t("fsWords", { words: wordList })}
      <Link href="/meetings/services" className="font-semibold text-primary underline-offset-4 hover:underline">{t("fsWordsChange")}</Link>
    </p>
  </div>
}

function HoursStep({ data, onSaved }: { data: FirstStepsData; onSaved: (next: FirstStepsData) => void }) {
  const t = useTranslations("booking")
  const shortDay = useShortDay()
  const [form, setForm] = useState<HoursForm>(() => hoursFormOf(data.weekly))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const withBreak = form.breakStart !== null

  async function save() {
    if (!form.days.length) { setError(t("fsHoursErrDays")); return }
    const weekly = weeklyFromHoursForm(form)
    if (!weekly) { setError(t("fsHoursErr")); return }
    setSaving(true); setError("")
    const result = await send({ step: "hours", weekly })
    setSaving(false)
    if (!result.data) { setError(t("errSave")); return }
    onSaved(result.data)
  }

  const time = (id: string, label: string, value: string, onChange: (next: string) => void) => <div className="space-y-1">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} type="time" value={value} disabled={saving} onChange={(event) => onChange(event.target.value)} className="min-h-11 w-32" />
  </div>

  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{t("fsHoursHint")}</p>
    <div className="space-y-2">
      <p className="text-sm font-semibold" id="fs-hours-days">{t("fsHoursDays")}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="fs-hours-days">
        {WEEK.map((day) => {
          const on = form.days.includes(day)
          return <Button key={day} size="sm" variant={on ? "selected" : "outline"} aria-pressed={on} disabled={saving} className="min-w-14"
            onClick={() => setForm({ ...form, days: on ? form.days.filter((other) => other !== day) : [...form.days, day] })}
          >{shortDay(day)}</Button>
        })}
      </div>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      {time("fs-hours-from", t("fsHoursFrom"), form.start, (start) => setForm({ ...form, start }))}
      {time("fs-hours-to", t("fsHoursTo"), form.end, (end) => setForm({ ...form, end }))}
      {withBreak ? <>
        {time("fs-break-from", t("fsHoursBreakFrom"), form.breakStart ?? "", (breakStart) => setForm({ ...form, breakStart }))}
        {time("fs-break-to", t("fsHoursBreakTo"), form.breakEnd ?? "", (breakEnd) => setForm({ ...form, breakEnd }))}
        <Button variant="ghost" disabled={saving} onClick={() => setForm({ ...form, breakStart: null, breakEnd: null })}>{t("fsHoursBreakRemove")}</Button>
      </> : <Button variant="outline" disabled={saving} onClick={() => setForm({ ...form, breakStart: "13:00", breakEnd: "14:00" })}>{t("fsHoursBreakAdd")}</Button>}
    </div>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <Button onClick={() => void save()} disabled={saving}>{t("fsHoursSave")}</Button>
  </div>
}

function ShareStep({ data, onSaved }: { data: FirstStepsData; onSaved: (next: FirstStepsData) => void }) {
  const t = useTranslations("booking")
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  if (!data.link) return <p className="text-sm text-muted-foreground">{t("fsShareNoService")}</p>
  const url = data.link.url

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt(t("copyLink"), url)
    }
  }
  async function shared() {
    setSaving(true); setError("")
    const result = await send({ step: "shared" })
    setSaving(false)
    if (!result.data) { setError(t("errSave")); return }
    onSaved(result.data)
  }

  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{t("fsShareHint")}</p>
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
      <span className="min-w-0 flex-1 basis-60 break-all text-sm font-medium">{url.replace(/^https?:\/\//, "")}</span>
      <Button onClick={() => void copy()}>{copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? t("linkCopied") : t("copyLink")}</Button>
      <Button variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" />{t("openPage")}</a></Button>
    </div>
    <ul className="list-disc space-y-1 pl-5 text-sm">
      <li>{t("fsShareTip1")}</li>
      <li>{t("fsShareTip2")}</li>
      {data.servicesCount > 1 ? <li>{t("fsShareMany", { title: data.link.title })}</li> : null}
    </ul>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" disabled={saving} onClick={() => void shared()}>{t("fsShareDone")}</Button>
      <p className="text-sm text-muted-foreground">{t("fsShareAfter")}</p>
    </div>
  </div>
}

function WhatsAppStepBody({ onSaved }: { onSaved: (next: FirstStepsData) => void }) {
  const t = useTranslations("booking")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  async function skip() {
    setSaving(true); setError("")
    const result = await send({ step: "whatsapp_skip" })
    setSaving(false)
    if (!result.data) { setError(t("errSave")); return }
    onSaved(result.data)
  }
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{t("fsWhatsAppHint")}</p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" asChild><Link href="/meetings/whatsapp">{t("fsWhatsAppConnect")}</Link></Button>
      <Button variant="ghost" disabled={saving} onClick={() => void skip()}>{t("fsWhatsAppSkip")}</Button>
    </div>
    <p className="text-xs text-muted-foreground">{t("fsWhatsAppNote")}</p>
  </div>
}
