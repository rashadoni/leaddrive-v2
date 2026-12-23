"use client"

/**
 * The settings screen of «Клиент без ответа N минут» (owner 2026-12-22, mock-up
 * docs/mockups/ai-agent-sales-gaps — «Давай»): one switch, how many minutes, who is told, the second
 * person, business hours, what counts as an answer — and beside them a live example that moves with
 * the form. Opened from «Gələnlər analitikası»; there is no menu item of its own.
 *
 * It reads and writes one thing: GET/PUT /api/v1/settings/inbox-unanswered-alert. Nothing is saved
 * until «Yadda saxla»; a refusal is said at the field it is about. The figure under the minutes is
 * real — the organization's own first replies of the last seven days.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, BarChart3, Bell, Check, Loader2, Lock, Minus, Plus, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import {
  MINUTES_MAX,
  MINUTES_MIN,
  SECOND_AFTER_DEFAULT,
  SECOND_AFTER_MAX,
  SECOND_AFTER_MIN,
  type UnansweredAlertSettings,
} from "@/lib/inbox/unanswered-alert"
import { UnansweredAlertExample } from "./alert-example"

const ENDPOINT = "/api/v1/settings/inbox-unanswered-alert"
const QUICK_MINUTES = [5, 10, 15, 30]
/** Roles told when nobody is chosen — the server's own default (unanswered-alert-run). */
const DEFAULT_ROLES = new Set(["admin", "manager", "superadmin"])

type Person = { id: string; name: string; role: string; telegram: boolean }
type Loaded = { settings: UnansweredAlertSettings; people: Person[]; hours: { configured: boolean } }
type Draft = {
  enabled: boolean
  minutes: number
  people: string[]
  push: boolean
  onlyBusinessHours: boolean
  secondOn: boolean
  secondAfter: number
  secondUser: string
  aiCounts: boolean
}
type Problem = { field: "minutes" | "people" | "second" | "form"; text: string }

const draftOf = (settings: UnansweredAlertSettings): Draft => ({
  enabled: settings.enabled,
  minutes: settings.minutes,
  people: [...settings.people],
  push: settings.push,
  onlyBusinessHours: settings.onlyBusinessHours,
  secondOn: !!settings.second,
  secondAfter: settings.second?.afterMinutes ?? SECOND_AFTER_DEFAULT,
  secondUser: settings.second?.userId ?? "",
  aiCounts: settings.aiCounts,
})

const bodyOf = (draft: Draft) => ({
  enabled: draft.enabled,
  minutes: draft.minutes,
  people: draft.people,
  push: draft.push,
  onlyBusinessHours: draft.onlyBusinessHours,
  second: draft.secondOn ? { afterMinutes: draft.secondAfter, userId: draft.secondUser } : null,
  aiCounts: draft.aiCounts,
})

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase() ?? "").join("") || "?"

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)))

export function UnansweredAlertSettingsScreen() {
  const t = useTranslations("inboxUnansweredAlert")
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState<"forbidden" | "failed" | null>(null)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [stat, setStat] = useState<{ minutes: number; late: number; median: number | null } | null>(null)
  const requests = useRef(0)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(ENDPOINT, { cache: "no-store" })
      if (res.status === 403 || res.status === 401) return setLoadError("forbidden")
      if (!res.ok) return setLoadError("failed")
      const data = (await res.json()).data as Loaded
      setLoaded(data)
      setDraft(draftOf(data.settings))
    } catch {
      setLoadError("failed")
    }
  }, [])
  useEffect(() => { void load() }, [load])

  // The organization's own first replies: how often a customer waited longer than the minutes chosen.
  const minutes = draft?.minutes
  useEffect(() => {
    if (minutes === undefined) return
    const mine = ++requests.current
    const timer = window.setTimeout(async () => {
      try {
        const from = new Date(Date.now() - 7 * 86_400_000).toISOString()
        const res = await fetch(`/api/v1/inbox/analytics/frt?from=${encodeURIComponent(from)}&sla=${minutes}`, { cache: "no-store" })
        if (!res.ok || mine !== requests.current) return
        const frt = (await res.json()).data as { medianMinutes?: number | null; sla?: { slaMetPct?: number; answered?: number } } | undefined
        if (mine !== requests.current) return
        const answered = frt?.sla?.answered ?? 0
        setStat(answered > 0 && typeof frt?.sla?.slaMetPct === "number"
          ? { minutes, late: Math.max(0, Math.round(100 - frt.sla.slaMetPct)), median: frt.medianMinutes ?? null }
          : null)
      } catch {
        // The figure is a help, not a condition: without it the screen works as it does.
      }
    }, 350)
    return () => window.clearTimeout(timer)
  }, [minutes])

  const dirty = useMemo(
    () => !!draft && !!loaded && JSON.stringify(bodyOf(draft)) !== JSON.stringify(bodyOf(draftOf(loaded.settings))),
    [draft, loaded],
  )
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const change = (patch: Partial<Draft>) => {
    setDraft((now) => (now ? { ...now, ...patch } : now))
    setProblem(null)
    setJustSaved(false)
  }

  const save = async () => {
    if (!draft || saving) return
    if (draft.secondOn && !draft.secondUser) return setProblem({ field: "second", text: t("errorSecond") })
    setSaving(true)
    setProblem(null)
    try {
      const res = await fetch(ENDPOINT, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bodyOf(draft)) })
      const json = await res.json().catch(() => null) as { data?: Loaded; field?: string; code?: string; problem?: string } | null
      if (res.ok && json?.data) {
        setLoaded(json.data)
        setDraft(draftOf(json.data.settings))
        setJustSaved(true)
        return
      }
      if (res.status === 403) return setProblem({ field: "form", text: t("errorForbidden") })
      if (json?.field === "minutes") return setProblem({ field: "minutes", text: t("errorMinutes", { min: MINUTES_MIN, max: MINUTES_MAX }) })
      if (json?.field === "people") return setProblem({ field: "people", text: t("errorPerson") })
      if (json?.field === "second") {
        return setProblem({
          field: "second",
          text: json.code === "PERSON_UNKNOWN" ? t("errorPerson") : json.problem === "range" ? t("errorSecondRange", { min: SECOND_AFTER_MIN, max: SECOND_AFTER_MAX }) : t("errorSecond"),
        })
      }
      setProblem({ field: "form", text: t("errorSave") })
    } catch {
      setProblem({ field: "form", text: t("errorSave") })
    } finally {
      setSaving(false)
    }
  }

  const back = (
    <Link href="/inbox/analytics" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("back")}
    </Link>
  )

  if (loadError || !loaded || !draft) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-6">
        {back}
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        {loadError ? (
          <div className="rounded-xl border bg-card p-5" role="alert">
            <p className="text-sm">{loadError === "forbidden" ? t("errorLoadForbidden") : t("errorLoad")}</p>
            {loadError === "failed" && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void load()}>{t("retry")}</Button>}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("loading")}</p>
        )}
      </div>
    )
  }

  const people = loaded.people
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name || "—"
  const defaultCount = people.filter((person) => DEFAULT_ROLES.has(person.role)).length
  const chosenNames = draft.people.map(nameOf)
  const who = draft.people.length === 0
    ? t("whoDefault")
    : chosenNames.length <= 2 ? chosenNames.join(", ") : t("whoMore", { names: chosenNames.slice(0, 2).join(", "), n: chosenNames.length - 2 })
  const roleLabel = (role: string) => t(role === "admin" || role === "superadmin" ? "role_admin" : role === "manager" ? "role_manager" : role === "sales" ? "role_sales" : role === "support" ? "role_support" : "role_other")
  const duration = (value: number) => (value >= 90 ? t("statHours", { n: Math.round(value / 6) / 10 }) : t("statMinutes", { n: Math.round(value) }))
  const toggle = (id: string) => change({ people: draft.people.includes(id) ? draft.people.filter((other) => other !== id) : [...draft.people, id] })

  const exampleSettings: UnansweredAlertSettings = {
    enabled: draft.enabled, enabledAt: null, minutes: draft.minutes, people: draft.people, push: draft.push,
    onlyBusinessHours: draft.onlyBusinessHours, aiCounts: draft.aiCounts,
    second: draft.secondOn && draft.secondUser ? { afterMinutes: draft.secondAfter, userId: draft.secondUser } : null,
  }

  return (
    <div className="@container mx-auto w-full max-w-6xl space-y-5 p-4 pb-0 sm:p-6 sm:pb-0">
      <div className="space-y-2">
        {back}
        <h1 className="text-xl font-semibold">{t("title")}</h1>
      </div>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 sm:p-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-sm font-semibold">{t("masterTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="alert-summary">
            {draft.enabled ? (
              <>
                {t("summaryLead", { n: draft.minutes })} <b className="font-semibold text-foreground">{who}</b> · {draft.onlyBusinessHours ? t("whenWork") : t("whenAlways")}
              </>
            ) : t("summaryOff")}
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-2.5 text-sm font-medium">
          <Switch checked={draft.enabled} onCheckedChange={(enabled) => change({ enabled })} aria-label={t("masterTitle")} data-testid="alert-enabled" />
          <span>{draft.enabled ? t("on") : t("off")}</span>
        </label>
      </section>

      {/* Two columns only where the page itself is wide enough — the menu beside it may be open or folded. */}
      <div className="grid grid-cols-1 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <div className="@container min-w-0 space-y-5">
          {/* How many minutes */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("minutesTitle")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("minutesHint")}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="icon" aria-label={t("minutesLess")} disabled={draft.minutes <= MINUTES_MIN} onClick={() => change({ minutes: clamp(draft.minutes - 1, MINUTES_MIN, MINUTES_MAX) })}>
                  <Minus className="h-4 w-4" aria-hidden />
                </Button>
                <input
                  type="number" inputMode="numeric" min={MINUTES_MIN} max={MINUTES_MAX} value={draft.minutes}
                  onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0) change({ minutes: clamp(value, 1, MINUTES_MAX) }) }}
                  onBlur={() => change({ minutes: clamp(draft.minutes, MINUTES_MIN, MINUTES_MAX) })}
                  aria-label={t("minutesTitle")} data-testid="alert-minutes"
                  className={cn("h-9 w-16 rounded-md border bg-background px-2 text-center text-base font-semibold tabular-nums", problem?.field === "minutes" && "border-red-500")}
                />
                <Button type="button" variant="outline" size="icon" aria-label={t("minutesMore")} disabled={draft.minutes >= MINUTES_MAX} onClick={() => change({ minutes: clamp(draft.minutes + 1, MINUTES_MIN, MINUTES_MAX) })}>
                  <Plus className="h-4 w-4" aria-hidden />
                </Button>
                <span className="text-sm text-muted-foreground">{t("minutesUnit")}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_MINUTES.map((value) => (
                  <Button key={value} type="button" size="sm" variant={draft.minutes === value ? "selected" : "outline"} aria-pressed={draft.minutes === value} onClick={() => change({ minutes: value })}>
                    {t("minutesQuick", { n: value })}
                  </Button>
                ))}
              </div>
            </div>
            {problem?.field === "minutes" && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}
            {stat && stat.minutes === draft.minutes && (
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground" data-testid="alert-stat">
                <BarChart3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>{t("stat", { n: stat.minutes, p: stat.late, m: stat.median != null ? duration(stat.median) : "—" })}</span>
              </p>
            )}
          </section>

          {/* Who and how */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("whoTitle")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("whoHint")}</p>
            <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-2" role="group" aria-label={t("whoTitle")}>
              {people.map((person) => {
                const chosen = draft.people.includes(person.id)
                return (
                  <Button
                    key={person.id} type="button" variant={chosen ? "selected" : "outline"} aria-pressed={chosen}
                    className="h-auto min-w-0 justify-start gap-3 whitespace-normal rounded-xl px-3 py-2.5 text-left"
                    onClick={() => toggle(person.id)} data-testid="alert-person"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground" aria-hidden>{initials(person.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{person.name || "—"}</span>
                      <span className="block truncate text-[11px] font-normal text-muted-foreground">
                        {roleLabel(person.role)}{person.telegram ? ` · ${t("telegramLinked")}` : ""}
                      </span>
                    </span>
                    {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                  </Button>
                )
              })}
            </div>
            {draft.people.length === 0 && <p className="mt-2 text-xs text-muted-foreground" data-testid="alert-nobody">{t("nobodyChosen", { n: defaultCount })}</p>}
            {problem?.field === "people" && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}

            <h3 className="mt-5 text-sm font-semibold">{t("howTitle")}</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-muted/60 px-3 text-xs">
                <Bell className="h-3.5 w-3.5" aria-hidden /> {t("wayBell")} <Lock className="h-3 w-3 text-muted-foreground" aria-hidden />
                <span className="text-muted-foreground">{t("wayAlways")}</span>
              </span>
              <Button type="button" size="sm" variant={draft.push ? "selected" : "outline"} aria-pressed={draft.push} onClick={() => change({ push: !draft.push })} data-testid="alert-push">
                <Send className="h-3.5 w-3.5" aria-hidden /> {t("wayPush")}
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t("howHint")}</p>
          </section>

          {/* The second person */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-56">
                <h2 className="text-sm font-semibold">{t("secondTitle")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{t("secondHint")}</p>
              </div>
              <label className="flex shrink-0 items-center gap-2.5 text-sm">
                <Switch checked={draft.secondOn} onCheckedChange={(secondOn) => change({ secondOn })} aria-label={t("secondSwitch")} data-testid="alert-second" />
                <span>{t("secondSwitch")}</span>
              </label>
            </div>
            {draft.secondOn && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">{t("secondAfter")}</span>
                <input
                  type="number" inputMode="numeric" min={SECOND_AFTER_MIN} max={SECOND_AFTER_MAX} value={draft.secondAfter}
                  onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0) change({ secondAfter: clamp(value, 1, SECOND_AFTER_MAX) }) }}
                  onBlur={() => change({ secondAfter: clamp(draft.secondAfter, SECOND_AFTER_MIN, SECOND_AFTER_MAX) })}
                  aria-label={t("secondMinutes")} data-testid="alert-second-after"
                  className="h-9 w-16 rounded-md border bg-background px-2 text-center font-semibold tabular-nums"
                />
                <span className="text-muted-foreground">{t("secondMinutes")}</span>
                <select
                  value={draft.secondUser} onChange={(event) => change({ secondUser: event.target.value })}
                  aria-label={t("secondPerson")} data-testid="alert-second-person"
                  className={cn("h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm", problem?.field === "second" && "border-red-500")}
                >
                  <option value="">{t("secondChoose")}</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{person.name || "—"}</option>)}
                </select>
              </div>
            )}
            {problem?.field === "second" && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}
          </section>

          {/* When */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("whenTitle")}</h2>
            <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-2" role="radiogroup" aria-label={t("whenTitle")}>
              <Choice checked={draft.onlyBusinessHours} title={t("hoursWork")} hint={t("hoursWorkHint")} onPick={() => change({ onlyBusinessHours: true })} testId="alert-hours-work" />
              <Choice checked={!draft.onlyBusinessHours} title={t("hoursAlways")} hint={t("hoursAlwaysHint")} onPick={() => change({ onlyBusinessHours: false })} testId="alert-hours-always" />
            </div>
            {draft.onlyBusinessHours && (
              <p className="mt-2 text-xs text-muted-foreground">
                {!loaded.hours.configured && <span data-testid="alert-hours-unset">{t("hoursNotSet")} </span>}
                <Link href="/inbox/business-hours" className="font-medium text-foreground underline underline-offset-2">
                  {loaded.hours.configured ? t("hoursOpen") : t("hoursSet")}
                </Link>
              </p>
            )}
          </section>

          {/* What counts as an answer */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("aiTitle")}</h2>
            <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-2" role="radiogroup" aria-label={t("aiTitle")}>
              <Choice checked={draft.aiCounts} title={t("aiYes")} hint={t("aiYesHint")} onPick={() => change({ aiCounts: true })} testId="alert-ai-yes" />
              <Choice checked={!draft.aiCounts} title={t("aiNo")} hint={t("aiNoHint")} onPick={() => change({ aiCounts: false })} testId="alert-ai-no" />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t("alwaysNote")}</p>
          </section>
        </div>

        <div className="min-w-0 @4xl:sticky @4xl:top-4">
          <UnansweredAlertExample settings={exampleSettings} />
        </div>
      </div>

      {/* Stays at the bottom of the working area while the form scrolls; never over the menu. The negative offsets are
          the layout's own padding: without them the form shows through in the strip under the bar. */}
      <div className="sticky -bottom-3 z-10 -mx-4 border-t bg-background/95 backdrop-blur sm:-bottom-4 sm:-mx-6 lg:-bottom-8">
        <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3 sm:px-6">
          <p className={cn("min-w-0 flex-1 text-xs", problem?.field === "form" ? "text-red-600" : "text-muted-foreground")} role="status" data-testid="alert-state">
            {problem?.field === "form" ? problem.text : saving ? t("saving") : dirty ? t("unsaved") : justSaved ? t("saved") : t("noChanges")}
          </p>
          <Button type="button" onClick={() => void save()} disabled={saving || !dirty} data-testid="alert-save">
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} {t("save")}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** One of two: a radio that is read as a card. */
function Choice({ checked, title, hint, onPick, testId }: { checked: boolean; title: string; hint: string; onPick: () => void; testId: string }) {
  return (
    <Button
      type="button" role="radio" aria-checked={checked} variant={checked ? "selected" : "outline"}
      className="h-auto min-w-0 flex-col items-stretch gap-1 whitespace-normal rounded-xl px-3 py-2.5 text-left [overflow-wrap:anywhere]"
      onClick={onPick} data-testid={testId}
    >
      <span className="text-sm font-medium">{title}</span>
      <span className="text-xs font-normal text-muted-foreground">{hint}</span>
    </Button>
  )
}
