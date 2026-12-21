"use client"

/**
 * «Запись через WhatsApp» on the services screen: one switch — off, book right
 * away, or book only after a person confirms — and, when the organization has
 * more than one WhatsApp number, the number that answers. What the agent does
 * is src/lib/booking/whatsapp-agent.ts; this only turns it on.
 *
 * «После подтверждения» is the third answer of the same switch, not a setting
 * of its own (owner 2026-12-13): stored as the agent being on with
 * `rules.confirmEvery`, so every reader of «is the agent on» stays as it was.
 */
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Hourglass, MessageCircle } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { DEFAULT_REMINDERS, OFFER_HOLD_MINUTES, REMINDER_MAX_HOURS, REMINDER_MIN_HOURS, REPLY_LIMIT_DAYS, REPLY_LIMIT_MAX, REPLY_LIMIT_MIN, type WhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import { BookingWhatsAppRules, type RuleService } from "./booking-whatsapp-rules"

interface Channel {
  id: string
  name: string
}

/** The switch's three answers; «confirm» is the agent on with every booking brought to a person. */
type SwitchChoice = "off" | "book" | "confirm"

function choiceOf(setting: WhatsAppBookingSetting): SwitchChoice {
  if (setting.mode !== "book") return "off"
  return setting.rules.confirmEvery ? "confirm" : "book"
}

/** What a press of one answer stores. Turning the agent off keeps the rest as it was. */
function withChoice(setting: WhatsAppBookingSetting, choice: SwitchChoice): WhatsAppBookingSetting {
  if (choice === "off") return { ...setting, mode: "off" }
  return { ...setting, mode: "book", rules: { ...setting.rules, confirmEvery: choice === "confirm" } }
}

export function BookingWhatsAppCard({ services, hosts }: { services: RuleService[]; hosts: { id: string; name: string }[] }) {
  const t = useTranslations("booking")
  const [setting, setSetting] = useState<WhatsAppBookingSetting | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // Whether this number can show a FORM inside WhatsApp. Asked on demand and
  // only by an administrator: it is a question to Meta about the account, not
  // a setting of ours, and the answer is not in anybody's documentation
  // (coexistence numbers — src/lib/booking/whatsapp-flow.ts).
  const [flows, setFlows] = useState<{ checking: boolean; answer: string | null }>({ checking: false, answer: null })

  useEffect(() => {
    let alive = true
    void fetch("/api/v1/booking-pages/whatsapp", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => {
        if (!alive || !body?.success) return
        setSetting(body.data.setting)
        setChannels(body.data.channels)
      })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])

  /** Resolves to whether the setting was stored: the box that asked says so beside itself. */
  async function save(next: WhatsAppBookingSetting): Promise<boolean> {
    setSaving(true)
    setError("")
    try {
      const response = await fetch("/api/v1/booking-pages/whatsapp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.success) throw new Error(body?.code ?? "SAVE_FAILED")
      setSetting(body.data.setting)
      return true
    } catch {
      setError(t("waBookingSaveError"))
      return false
    } finally {
      setSaving(false)
    }
  }

  // Nothing to switch for someone the route refused, and no flicker while it loads.
  if (!setting) return null
  const noNumber = channels.length === 0
  const current = choiceOf(setting)
  const choices: { choice: SwitchChoice; label: string }[] = [
    { choice: "off", label: t("waBookingOff") },
    { choice: "book", label: t("waBookingOn") },
    { choice: "confirm", label: t("waBookingConfirm") },
  ]

  return (
    <Card data-testid="booking-whatsapp-card">
      <CardContent className="p-5">
        {/* Name and switch on one line: the card sits at the top of the
            screen now, and a switch a row below its own title was the half of
            it people stopped reading. */}
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <MessageCircle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold">{t("waBookingTitle")}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{t("waBookingDesc")}</p>
            </div>
          </div>

          {/* Three answers in a row from a tablet up; stacked on a phone, where
              «После подтверждения» would not fit a third of the width. */}
          <div role="radiogroup" aria-label={t("waBookingTitle")} className="grid w-full shrink-0 grid-cols-1 gap-1 rounded-lg bg-muted/60 p-1 text-sm font-semibold sm:w-[32rem] sm:grid-cols-3">
          {choices.map(({ choice, label }) => {
            const active = current === choice
            const blocked = choice !== "off" && noNumber
            return (
              <Hint key={choice} text={blocked ? t("waBookingNoNumber") : null} wrap>
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={saving || blocked || active}
                  onClick={() => void save(withChoice(setting, choice))}
                  className={cn(
                    "min-h-10 w-full rounded-md px-3 py-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
                    active ? "bg-card text-primary shadow-sm ring-1 ring-primary/30" : "text-muted-foreground hover:text-foreground",
                    blocked ? "opacity-50" : "",
                  )}
                >
                  {label}
                </button>
              </Hint>
            )
          })}
          </div>
        </div>

        {/* Number and the hold, one line: both answer «which phone and for how
            long», and neither earns a block of its own. */}
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          {channels.length > 1 ? (
            <label className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t("waBookingChannel")}</span>
              <select
                className="h-9 min-w-0 rounded-md border border-input bg-background px-3 text-sm"
                value={setting.channelConfigId ?? ""}
                disabled={saving}
                onChange={(event) => void save({ ...setting, channelConfigId: event.target.value || null })}
              >
                <option value="">{t("waBookingAllNumbers")}</option>
                {channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
              </select>
            </label>
          ) : channels.length === 1 ? (
            <span>{t("waBookingNumber", { name: channels[0].name })}</span>
          ) : (
            <span className="text-muted-foreground">{t("waBookingNoNumber")}</span>
          )}
          <span className="text-xs text-muted-foreground">{t("waBookingHint", { minutes: OFFER_HOLD_MINUTES })}</span>
        </div>

        {/* Every booking to a person: there is nothing for the rules to decide,
            so the card says what happens instead. */}
        {current === "confirm" ? <div data-testid="booking-confirm-every" className="mt-4 flex gap-3 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-3.5 dark:border-amber-900 dark:bg-amber-950/30">
          <Hourglass aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t("waConfirmEveryTitle")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t("waConfirmEveryText")}</p>
          </div>
        </div> : null}
        {/* The rules only matter once the agent books by itself. */}
        {current === "book" ? <BookingWhatsAppRules
          rules={setting.rules}
          services={services}
          hosts={hosts}
          disabled={saving}
          defaultOpen={setting.rules.serviceIds !== null || setting.rules.hostIds !== null || setting.rules.hours !== null || setting.rules.maxPrice !== null}
          onChange={(rules) => void save({ ...setting, rules })}
        /> : null}
        {setting.mode === "book" ? <BookingReminderHours
          setting={setting}
          disabled={saving}
          onChange={(reminders) => void save({ ...setting, reminders })}
        /> : null}
        {setting.mode === "book" ? <BookingReplyLimit
          limit={setting.replyLimit}
          disabled={saving}
          onSave={(replyLimit) => save({ ...setting, replyLimit })}
        /> : null}
        {setting.mode === "book" ? <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
          <span className="text-muted-foreground">{t("waFlowTitle")}</span>
          {/* What a client actually sees today, in a sentence — the two
              buttons beside it talk to Meta, and «Forma var: PUBLISHED» is
              not the same statement as «this is what the agent sends». */}
          <span className={setting.flowId ? "font-medium" : "text-muted-foreground"}>
            {setting.flowId ? t("waFlowOn") : t("waFlowOff")}
          </span>
          <button
            type="button"
            className="min-h-11 rounded-lg border px-3 text-sm"
            disabled={flows.checking}
            onClick={() => {
              setFlows({ checking: true, answer: null })
              void fetch("/api/v1/booking-pages/whatsapp/flow", { cache: "no-store" })
                .then((response) => response.ok ? response.json() : null)
                .then((body) => {
                  const data = body?.data
                  setFlows({ checking: false, answer: !data ? t("waFlowFailed")
                    : data.supported ? (data.booking ? t("waFlowReady", { status: String(data.booking.status) }) : t("waFlowSupported"))
                    : t("waFlowNo", { detail: String(data.detail ?? "") }) })
                })
                .catch(() => setFlows({ checking: false, answer: t("waFlowFailed") }))
            }}
          >{flows.checking ? t("saving") : t("waFlowCheck")}</button>
          <button
            type="button"
            className="min-h-11 rounded-lg border px-3 text-sm"
            disabled={flows.checking}
            onClick={() => {
              setFlows({ checking: true, answer: null })
              void fetch("/api/v1/booking-pages/whatsapp/flow", { method: "POST", cache: "no-store" })
                .then((response) => response.ok ? response.json() : null)
                .then((body) => {
                  const data = body?.data
                  // Meta's own words, step by step: a setup that fails
                  // silently is how a form ships against an account that
                  // cannot hold one.
                  if (data?.ok && typeof data.flowId === "string") setSetting({ ...setting, flowId: data.flowId })
                  setFlows({ checking: false, answer: !data ? t("waFlowFailed")
                    : (data.steps ?? []).map((step: { step: string; ok: boolean; detail: string }) => `${step.ok ? "✓" : "✗"} ${step.step}: ${step.detail}`).join(" · ") })
                })
                .catch(() => setFlows({ checking: false, answer: t("waFlowFailed") }))
            }}
          >{t("waFlowCreate")}</button>
          {/* The way back. A published form cannot be deleted — a client may
              have it open — so this only stops it being sent, and the times
              go out as the list again. */}
          {setting.flowId ? <button
            type="button"
            className="min-h-11 rounded-lg border px-3 text-sm"
            disabled={flows.checking}
            onClick={() => {
              setFlows({ checking: true, answer: null })
              void fetch("/api/v1/booking-pages/whatsapp/flow?forget=1", { method: "DELETE", cache: "no-store" })
                .then((response) => response.ok ? response.json() : null)
                .then((body) => {
                  if (body?.success) setSetting({ ...setting, flowId: null })
                  setFlows({ checking: false, answer: body?.success ? t("waFlowOff") : t("waFlowFailed") })
                })
                .catch(() => setFlows({ checking: false, answer: t("waFlowFailed") }))
            }}
          >{t("waFlowForget")}</button> : null}
          {flows.answer ? <span role="status" className="break-all text-xs text-muted-foreground">{flows.answer}</span> : null}
        </div> : null}
        {error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  )
}

/**
 * When the client hears from the salon before the visit — two reminders, each
 * one switchable and each with its own hours.
 *
 * It lives on this card rather than in a settings page of its own because the
 * question it answers is the same one the card above answers: what the number
 * says to clients by itself. The hours are typed, not picked from a list: a
 * dentist reminds a day ahead, a barber two hours, and nobody's list of
 * presets would have fitted both.
 */
function BookingReminderHours({ setting, disabled, onChange }: {
  setting: WhatsAppBookingSetting
  disabled: boolean
  onChange: (reminders: WhatsAppBookingSetting["reminders"]) => void
}) {
  const t = useTranslations("booking")
  const { firstHours, secondHours } = setting.reminders
  // What is in the box while it is being typed. Saving on every keystroke
  // would write «2» on the way to «24», so the number is committed when the
  // field is left — and the box is re-seeded whenever the stored value
  // changes, including when the server reorders the pair.
  const [draft, setDraft] = useState({ first: text(firstHours), second: text(secondHours) })
  useEffect(() => { setDraft({ first: text(firstHours), second: text(secondHours) }) }, [firstHours, secondHours])

  const rows = [
    { key: "first" as const, field: "firstHours" as const, hours: firstHours, fallback: DEFAULT_REMINDERS.firstHours, label: t("waReminderFirst") },
    { key: "second" as const, field: "secondHours" as const, hours: secondHours, fallback: DEFAULT_REMINDERS.secondHours, label: t("waReminderSecond") },
  ]

  return (
    <div className="mt-3 border-t pt-3 text-sm" data-testid="booking-reminder-hours">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium">{t("waRemindersTitle")}</span>
        <span className="text-xs text-muted-foreground">{t("waRemindersHint")}</span>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.key} className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={row.hours !== null}
                disabled={disabled}
                aria-label={row.label}
                onChange={(event) => onChange({
                  ...setting.reminders,
                  // Switching one back on restores what it said before, or the
                  // default if it never said anything.
                  [row.field]: event.target.checked ? (Number(draft[row.key]) || row.fallback) : null,
                })}
              />
              <span>{row.label}</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={REMINDER_MIN_HOURS}
                max={REMINDER_MAX_HOURS}
                className="h-9 w-20 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
                value={draft[row.key]}
                disabled={disabled || row.hours === null}
                aria-label={`${row.label} — ${t("waReminderHoursSuffix")}`}
                onChange={(event) => setDraft((current) => ({ ...current, [row.key]: event.target.value }))}
                onBlur={() => {
                  const typed = Math.round(Number(draft[row.key]))
                  // Nonsense in the box is not a reason to change anything:
                  // the stored hours stay and the box goes back to showing them.
                  if (!Number.isFinite(typed) || typed < REMINDER_MIN_HOURS) {
                    setDraft((current) => ({ ...current, [row.key]: text(row.hours) }))
                    return
                  }
                  const hours = Math.min(typed, REMINDER_MAX_HOURS)
                  if (hours !== row.hours) onChange({ ...setting.reminders, [row.field]: hours })
                }}
              />
              <span className="text-muted-foreground">{t("waReminderHoursSuffix")}</span>
            </label>
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * How many times the agent may answer one client in a month — one number, and
 * an empty box means no limit, which is what every organization starts with.
 *
 * On this card and not in the general AI settings: the module is sold on its
 * own, and until 2026-12-01 the limit that stopped this agent sat on another
 * page under a name that never mentioned bookings (owner: «в настройках будет
 * указано, что это именно лимит раздела встреч?»). What happens at the limit
 * is said under the box, because a limit nobody is told about is the bug this
 * replaced.
 */
function BookingReplyLimit({ limit, disabled, onSave }: {
  limit: number | null
  disabled: boolean
  onSave: (limit: number | null) => Promise<boolean>
}) {
  const t = useTranslations("booking")
  // Saved by the button, by Enter, or when the box is left — never on a keystroke, which
  // would store «2» on the way to «20». The button is there because a box that saves only
  // when you click away from it, and says nothing when it has, is a guess: on 2026-12-01 the
  // owner set a limit for a trial, reported it done, and nothing had reached the server.
  const [draft, setDraft] = useState(text(limit))
  const [result, setResult] = useState<"saved" | "failed" | null>(null)
  // The click on the button arrives after the box has already been left: one decision, one request.
  const sending = useRef(false)
  useEffect(() => { setDraft(text(limit)) }, [limit])

  /** What the box says: a limit, «no limit» for an empty box, or nothing a limit can be. */
  function typed(): { limit: number | null } | null {
    if (!draft.trim()) return { limit: null }
    const number = Math.round(Number(draft))
    if (!Number.isFinite(number) || number < REPLY_LIMIT_MIN) return null
    return { limit: Math.min(number, REPLY_LIMIT_MAX) }
  }
  const answer = typed()
  const changed = answer !== null && answer.limit !== limit

  async function commit() {
    if (sending.current) return
    // Nonsense in the box, or the number already stored, changes nothing: the box shows what is stored.
    if (!answer || answer.limit === limit) {
      setDraft(text(limit))
      return
    }
    sending.current = true
    setResult(null)
    try {
      setResult(await onSave(answer.limit) ? "saved" : "failed")
    } finally {
      sending.current = false
    }
  }

  return (
    <div className="mt-3 border-t pt-3 text-sm" data-testid="booking-reply-limit">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{t("waReplyLimitTitle", { days: REPLY_LIMIT_DAYS })}</span>
          <input
            type="number"
            inputMode="numeric"
            min={REPLY_LIMIT_MIN}
            max={REPLY_LIMIT_MAX}
            placeholder={t("waReplyLimitNone")}
            className="h-9 w-32 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
            value={draft}
            disabled={disabled}
            onChange={(event) => { setResult(null); setDraft(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              void commit()
            }}
            onBlur={() => void commit()}
          />
        </label>
        <button
          type="button"
          className="min-h-9 rounded-lg border px-3 text-sm font-medium disabled:opacity-50"
          disabled={disabled || !changed}
          onClick={() => void commit()}
        >{t("waReplyLimitSave")}</button>
        {result === "saved" ? <span role="status" className="font-medium text-emerald-700 dark:text-emerald-300">{t("waReplyLimitSaved")}</span> : null}
        {result === "failed" ? <span role="alert" className="text-destructive">{t("waBookingSaveError")}</span> : null}
        <span className={limit === null ? "text-muted-foreground" : "font-medium"}>
          {limit === null ? t("waReplyLimitOff") : t("waReplyLimitOn", { limit })}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("waReplyLimitHint")}</p>
    </div>
  )
}

function text(hours: number | null): string {
  return hours === null ? "" : String(hours)
}
