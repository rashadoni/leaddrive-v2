"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { ChevronDown, Copy, GraduationCap, Loader2, Pencil, Smartphone, Sparkles, Undo2, User } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Hint } from "@/components/hint"
import { InboxAgentEditor } from "@/components/settings/inbox-agent-editor"
import { InboxFollowupSettings } from "@/components/settings/inbox-followup-settings"
import { InboxEscalationKeywords } from "@/components/settings/inbox-escalation-keywords"
import { AiAgentKnowledgeSources } from "@/components/settings/ai-agent-knowledge-sources"
import { cn } from "@/lib/utils"
import { PERSON_ON_PHONE_HOURS } from "@/lib/inbox/person-on-phone-hours"
import type { ChannelSummary } from "@/lib/inbox/learning/service"

/**
 * The parts of the one «AI agent» page that are not training (owner 2026-12-07, by the approved
 * mock-up: «Давай»). Who answers a channel is one choice (`ModeChooser`); the agent's own words — its
 * rules and its knowledge text — stand in the channel's «Xarakter» and «Biliklər» lists
 * (`AgentWordsCard`); what else a channel has is folded under «Bu kanalın əlavə ayarları»
 * (`ChannelExtras`); what holds for every channel under «Bütün kanallar üçün qaydalar» (`CommonRules`).
 *
 * Nothing new is stored here. The words are the page's own agent when it has one, else the
 * organisation's common agent (lib/inbox/page-agent `resolveInboxAgent`): the card says which, and a
 * common text is marked «bütün kanallar», because changing it changes every channel without its own.
 */

export type ChooserMode = "agent" | "learning" | "ai"
type Language = "az" | "ru" | "en"
export type AgentWords = { systemPrompt: string; knowledgeBase: string; greeting: string; replyLanguage: Language | null }
type Interval = { start: string; end: string }
type Day = { enabled: boolean; intervals: Interval[] }
type Hours = { timezone: string; schedule: Partial<Record<string, Day>> }
type AiSchedule = "always" | "inside_hours" | "outside_hours"
type PageRow = {
  channelConfigId: string
  aiSchedule: AiSchedule
  replyHeld?: boolean
  /** Null or absent: the number is not in the WhatsApp Business app, and there is nothing to switch. */
  besideApp?: boolean | null
  agent: AgentWords | null
  hours: Hours | null
}

const EMPTY_WORDS: AgentWords = { systemPrompt: "", knowledgeBase: "", greeting: "", replyLanguage: null }
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const

async function send(url: string, method: string, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    return res.ok
  } catch {
    return false
  }
}

/* ─────────────── who answers ─────────────── */

export function ModeChooser({ channel, busy, onPick, children }: {
  channel: ChannelSummary
  busy: boolean
  onPick: (mode: ChooserMode) => void
  /** What else decides who answers here — the switch of a number that is also in the phone's app. */
  children?: ReactNode
}) {
  const t = useTranslations("aiTraining")
  const current: ChooserMode = channel.mode === "human" ? "agent" : channel.mode === "learning" ? "learning" : "ai"
  const options: { mode: ChooserMode; icon: ReactNode }[] = [
    { mode: "agent", icon: <User className="h-4 w-4" /> },
    { mode: "learning", icon: <GraduationCap className="h-4 w-4" /> },
    { mode: "ai", icon: <Sparkles className="h-4 w-4" /> },
  ]
  // A number whose automatic replies wait for the people on the phone: «AI answers» is what was chosen, not what happens.
  const now = channel.replyHeld && (channel.mode === "ai" || channel.mode === "draft") ? "held" : channel.mode
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-sm" data-testid="mode-chooser">
      <div>
        <h2 className="text-base font-semibold">{t("modeTitle", { name: channel.name })}</h2>
        <p className="text-sm text-muted-foreground">{t("modeSub")}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("modeTitle", { name: channel.name })}>
        {options.map(({ mode, icon }) => {
          const on = current === mode
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy}
              data-crm-color-role="toggle"
              data-mode={mode}
              // «AI cavab verir» always asks first (draft or straight to customers); the other two change at once.
              onClick={() => { if (!on || mode === "ai") onPick(mode) }}
              className={cn(
                "flex min-w-0 flex-col gap-1 rounded-xl border-2 p-3 text-left transition disabled:opacity-60",
                on ? "border-violet-500 bg-violet-50 dark:bg-violet-950/30" : "border-border hover:border-violet-300",
              )}
            >
              <span className="flex items-center gap-1.5 font-semibold">{icon}{t(`modeCard_${mode}`)}</span>
              <span className="text-xs text-muted-foreground">{t(`modeCardText_${mode}`)}</span>
            </button>
          )
        })}
      </div>
      <p
        data-testid="mode-now"
        className={cn(
          "rounded-lg px-3 py-2 text-sm font-medium",
          now === "ai" && "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300",
          (now === "draft" || now === "held") && "bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300",
          now === "learning" && "bg-violet-50 text-violet-800 dark:bg-violet-950/30 dark:text-violet-300",
          now === "human" && "bg-muted text-muted-foreground",
        )}
      >
        {t(`modeNow_${now}`)}
      </p>
      {children}
    </section>
  )
}

/**
 * A WhatsApp number that is also open in the WhatsApp Business app on somebody's phone. There the CRM
 * lets the people answer first and the AI stays silent whatever is chosen above
 * (lib/inbox/whatsapp-reply-hold) — until the company says otherwise with this switch (owner
 * 2026-12-23: «Да, сделай»). Drawn under the choice it qualifies, not folded among the extras: the
 * page used to say «AI answers» on a number where it never wrote a word.
 *
 * With the AI not chosen the switch has nothing to add and is not drawn — unless it is on: then the
 * automatic replies and the booking still go out at once, and it must stay possible to stop them.
 */
export function AppNumberSwitch({ channel, agent, onChanged }: {
  channel: ChannelSummary
  agent: ChannelAgent
  onChanged: () => Promise<void>
}) {
  const t = useTranslations("aiTraining")
  const [saving, setSaving] = useState(false)
  const on = agent.page?.besideApp
  const aiChosen = channel.mode === "ai" || channel.mode === "draft"
  if (on === null || on === undefined || (!aiChosen && !on)) return null

  const change = async (next: boolean) => {
    if (saving) return
    setSaving(true)
    const ok = await agent.savePage({ besideApp: next })
    if (ok) await onChanged()
    setSaving(false)
    if (!ok) { toast.error(t("saveFailed")); return }
    toast.success(!next ? t("toastAppOff", { name: channel.name })
      : channel.mode === "draft" ? t("toastDraftOn", { name: channel.name })
        : channel.mode === "ai" ? t("toastAiOn", { name: channel.name }) : t("wordsSaved"))
  }

  const now = !on ? "appNowOff" : channel.mode === "draft" ? "appNowDraft" : channel.mode === "ai" ? "appNowOn" : "appNowNoAi"
  return (
    <div className="space-y-2 rounded-xl border p-3" data-testid="app-number-switch">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{t("appTitle")}</h3>
            <p className="text-sm text-muted-foreground">{t("appWhy")}</p>
          </div>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold">
          <Switch id="app-number-switch" checked={on} disabled={saving} onCheckedChange={(next) => void change(next)} aria-label={t("appTitle")} />
          <span data-testid="app-number-state">{on ? t("appOn") : t("appOff")}</span>
        </label>
      </div>
      <p className="text-sm" data-testid="app-number-now">{t(now)}</p>
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>{t("appRulePerson", { hours: PERSON_ON_PHONE_HOURS })}</li>
        <li>{t("appRuleRace")}</li>
        <li>{t("appRuleOther")}</li>
      </ul>
    </div>
  )
}

/* ─────────────── the agent's words for one channel ─────────────── */

export type ChannelAgent = {
  loading: boolean
  /** The page's own agent, or null: then the common agent's words answer here. */
  own: AgentWords | null
  common: AgentWords | null
  page: PageRow | null
  defaultTimezone: string
  telegramDrafts: boolean
  /**
   * Older per-channel limits the page no longer offers (owner 2026-12-07, mock-up): a share of
   * conversations and a confidence threshold. A channel that still has one is told so, with a way
   * to clear it — a limit nobody can see would make the AI look silent for no reason.
   */
  limits: { rolloutPercent: number | null; threshold: number | null }
  clearLimits: () => Promise<boolean>
  /** What the AI on this channel answers with now. */
  words: AgentWords
  shared: boolean
  saveWords: (patch: Partial<AgentWords>) => Promise<boolean>
  makeOwn: () => Promise<boolean>
  backToCommon: () => Promise<boolean>
  savePage: (patch: { aiSchedule?: AiSchedule; hours?: Hours | null; besideApp?: boolean }) => Promise<boolean>
  setTelegramDrafts: (on: boolean) => Promise<boolean>
}

export function useChannelAgent(channelId: string): ChannelAgent {
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState<PageRow | null>(null)
  const [common, setCommon] = useState<AgentWords | null>(null)
  const [defaultTimezone, setDefaultTimezone] = useState("Asia/Baku")
  const [telegramDrafts, setTelegram] = useState(false)
  const [limits, setLimits] = useState<{ rolloutPercent: number | null; threshold: number | null }>({ rolloutPercent: null, threshold: null })

  const load = useCallback(async () => {
    if (!channelId) { setLoading(false); return }
    try {
      const [pagesRes, replyRes] = await Promise.all([
        fetch("/api/v1/settings/inbox-page-agents"),
        fetch("/api/v1/settings/channel-reply"),
      ])
      const pages = pagesRes.ok ? await pagesRes.json() : null
      const reply = replyRes.ok ? await replyRes.json() : null
      const rows: PageRow[] = pages?.data?.pages ?? []
      setPage(rows.find((row) => row.channelConfigId === channelId) ?? null)
      setCommon(pages?.data?.commonAgent ?? null)
      setDefaultTimezone(pages?.data?.defaultTimezone ?? "Asia/Baku")
      const channels: Array<{ id: string; reply?: { telegramDrafts?: boolean; aiRolloutPercent?: number | null; aiThreshold?: number | null } }> = reply?.data?.channels ?? []
      const row = channels.find((c) => c.id === channelId)?.reply
      setTelegram(row?.telegramDrafts === true)
      setLimits({ rolloutPercent: row?.aiRolloutPercent ?? null, threshold: row?.aiThreshold ?? null })
    } finally {
      setLoading(false)
    }
  }, [channelId])

  useEffect(() => { setLoading(true); void load() }, [load])

  const own = page?.agent ?? null
  const words = own ?? common ?? EMPTY_WORDS
  const pageUrl = `/api/v1/settings/inbox-page-agents/${encodeURIComponent(channelId)}`

  const saveWords = async (patch: Partial<AgentWords>) => {
    const ok = own
      ? await send(pageUrl, "PUT", { agent: { ...own, ...patch } })
      // The common agent is one per organisation; POST updates it in place, or creates it, and
      // touches only the fields sent — never its rules for every channel.
      : await send("/api/v1/ai-configs", "POST", { configName: "Inbox AI Agent", agentType: "inbox", isActive: true, ...patch })
    if (ok) await load()
    return ok
  }
  const makeOwn = async () => {
    const ok = await send(pageUrl, "PUT", { agent: { ...(common ?? EMPTY_WORDS) } })
    if (ok) await load()
    return ok
  }
  const backToCommon = async () => {
    const ok = await send(pageUrl, "PUT", { agent: null })
    if (ok) await load()
    return ok
  }
  const savePage = async (patch: { aiSchedule?: AiSchedule; hours?: Hours | null; besideApp?: boolean }) => {
    const ok = await send(pageUrl, "PUT", patch)
    if (ok) await load()
    return ok
  }
  const setTelegramDrafts = async (on: boolean) => {
    setTelegram(on)
    const ok = await send("/api/v1/settings/channel-reply", "PATCH", { configId: channelId, telegramDrafts: on })
    if (!ok) setTelegram(!on)
    return ok
  }

  const clearLimits = async () => {
    const ok = await send("/api/v1/settings/channel-reply", "PATCH", { configId: channelId, aiRolloutPercent: null, aiThreshold: null })
    if (ok) await load()
    return ok
  }

  return {
    loading, own, common, page, defaultTimezone, telegramDrafts, limits, words, shared: !own,
    saveWords, makeOwn, backToCommon, savePage, setTelegramDrafts, clearLimits,
  }
}

function WhoseBadge({ shared }: { shared: boolean }) {
  const t = useTranslations("aiTraining")
  return (
    <span className={cn(
      "rounded-full px-2 py-0.5 text-xs font-medium",
      shared ? "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300" : "bg-muted text-muted-foreground",
    )}>
      {shared ? t("wordsShared") : t("wordsOwn")}
    </span>
  )
}

/**
 * The agent's rules («Xarakter») or knowledge text («Biliklər») as one row of the channel's list:
 * read it, change it, or give the channel words of its own.
 */
export function AgentWordsCard({ kind, agent }: { kind: "rules" | "knowledge"; agent: ChannelAgent }) {
  const t = useTranslations("aiTraining")
  const field = kind === "rules" ? "systemPrompt" : "knowledgeBase"
  const text = agent.words[field]
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmBack, setConfirmBack] = useState(false)

  if (agent.loading) return <div className="h-24 animate-pulse rounded-xl bg-muted" />

  const save = async () => {
    if (draft === null) return
    setSaving(true)
    const ok = await agent.saveWords({ [field]: draft })
    setSaving(false)
    if (!ok) { toast.error(t("saveFailed")); return }
    toast.success(t("wordsSaved"))
    setDraft(null)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 md:col-span-2" data-testid={`agent-words-${kind}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{t(kind === "rules" ? "wordsRulesTitle" : "wordsKnowledgeTitle")}</span>
        <WhoseBadge shared={agent.shared} />
      </div>
      {draft === null ? (
        text.trim()
          ? <div className="whitespace-pre-wrap break-words text-sm">{text}</div>
          : <div className="text-sm text-muted-foreground">{t(kind === "rules" ? "wordsRulesEmpty" : "wordsKnowledgeEmpty")}</div>
      ) : (
        <Textarea
          id={`agent-words-${kind}-text`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={Math.min(16, Math.max(5, draft.split("\n").length + 1))}
          maxLength={20000}
          aria-label={t(kind === "rules" ? "wordsRulesTitle" : "wordsKnowledgeTitle")}
          placeholder={t(kind === "rules" ? "wordsRulesPlaceholder" : "wordsKnowledgePlaceholder")}
        />
      )}
      <p className="text-xs text-muted-foreground">
        {agent.shared ? t("wordsSharedNote") : t("wordsOwnNote")} {kind === "rules" ? t("wordsRulesNote") : ""}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {draft === null ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setDraft(text)}><Pencil className="mr-1 h-3.5 w-3.5" />{t("edit")}</Button>
            {agent.shared ? (
              <Hint text={t("wordsMakeOwnHint")}>
                <Button size="sm" variant="outline" onClick={async () => {
                  if (await agent.makeOwn()) toast.success(t("wordsMadeOwn"))
                  else toast.error(t("saveFailed"))
                }}><Copy className="mr-1 h-3.5 w-3.5" />{t("wordsMakeOwn")}</Button>
              </Hint>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setConfirmBack(true)}><Undo2 className="mr-1 h-3.5 w-3.5" />{t("wordsBackToCommon")}</Button>
            )}
          </>
        ) : (
          <>
            <Button size="sm" disabled={saving} onClick={() => void save()}>
              {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{t("save")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>{t("cancel")}</Button>
          </>
        )}
      </div>
      <Dialog open={confirmBack} onOpenChange={(next) => { if (!next) setConfirmBack(false) }}>
        <DialogHeader>
          <DialogTitle>{t("wordsBackTitle")}</DialogTitle>
          <DialogDescription>{t("wordsBackText")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirmBack(false)}>{t("cancel")}</Button>
          <Button onClick={async () => {
            setConfirmBack(false)
            if (await agent.backToCommon()) toast.success(t("wordsBackDone"))
            else toast.error(t("saveFailed"))
          }}>{t("wordsBackConfirm")}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  )
}

/* ─────────────── folded sections ─────────────── */

function Fold({ id, title, text, children, testId }: { id: string; title: string; text: string; children: ReactNode; testId?: string }) {
  const t = useTranslations("aiTraining")
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-2xl border bg-card shadow-sm" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 p-5 text-left"
      >
        <span className="min-w-0">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{text}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-violet-700 dark:text-violet-300">
          {open ? t("foldClose") : t("foldOpen")}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && <div id={id} className="space-y-5 border-t p-5">{children}</div>}
    </section>
  )
}

function defaultHours(timezone: string): Hours {
  const schedule: Hours["schedule"] = {}
  for (const day of DAYS) schedule[day] = { enabled: day !== "sat" && day !== "sun", intervals: [{ start: "09:00", end: "18:00" }] }
  return { timezone, schedule }
}

/** «Bu kanalın əlavə ayarları»: when the AI answers, the channel's hours, language, greeting, Telegram. */
export function ChannelExtras({ agent }: { agent: ChannelAgent }) {
  const t = useTranslations("aiTraining")
  const ts = useTranslations("settings")
  const [hours, setHours] = useState<Hours | null | undefined>(undefined)
  const [greeting, setGreeting] = useState<string | null>(null)
  const page = agent.page
  const shownHours = hours === undefined ? page?.hours ?? null : hours
  const hoursChanged = hours !== undefined

  const done = (ok: boolean) => { if (ok) toast.success(t("wordsSaved")); else toast.error(t("saveFailed")) }
  const patchDay = (day: string, patch: Partial<Day>) => {
    const base = shownHours ?? defaultHours(agent.defaultTimezone)
    const current = base.schedule[day] ?? { enabled: false, intervals: [{ start: "09:00", end: "18:00" }] }
    setHours({ ...base, schedule: { ...base.schedule, [day]: { ...current, ...patch } } })
  }

  return (
    <Fold id="channel-extras" testId="channel-extras" title={t("extrasTitle")} text={t("extrasSub")}>
      {agent.loading || !page ? (
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
      ) : (
        <>
          {(agent.limits.rolloutPercent !== null || agent.limits.threshold !== null) && (
            <div data-testid="channel-limits" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              <span>
                {agent.limits.rolloutPercent !== null && t("extrasRollout", { percent: agent.limits.rolloutPercent })}{" "}
                {agent.limits.threshold !== null && t("extrasThreshold")}
              </span>
              <Button size="sm" variant="outline" onClick={async () => done(await agent.clearLimits())}>{t("extrasLimitsClear")}</Button>
            </div>
          )}
          {/* A number in the phone's app has its own switch above (AppNumberSwitch); this is any other held number. */}
          {page.replyHeld && (page.besideApp ?? null) === null && (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              {t("extrasReplyHeld")}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm font-medium">{t("extrasWhen")}</span>
              <Select id="extras-when" value={page.aiSchedule} onChange={async (e) => done(await agent.savePage({ aiSchedule: e.target.value as AiSchedule }))}>
                <option value="always">{ts("pageAgentScheduleAlways")}</option>
                <option value="inside_hours">{ts("pageAgentScheduleInside")}</option>
                <option value="outside_hours">{ts("pageAgentScheduleOutside")}</option>
              </Select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm font-medium">{t("extrasHours")}</span>
              <Select
                id="extras-hours"
                value={shownHours ? "own" : "inherit"}
                onChange={(e) => setHours(e.target.value === "own" ? (shownHours ?? defaultHours(agent.defaultTimezone)) : null)}
              >
                <option value="inherit">{ts("pageAgentHoursInherit")}</option>
                <option value="own">{ts("pageAgentHoursOwn")}</option>
              </Select>
            </label>
          </div>
          {shownHours && (
            <div className="space-y-1.5 rounded-md border p-3">
              {DAYS.map((day) => {
                const value = shownHours.schedule[day] ?? { enabled: false, intervals: [{ start: "09:00", end: "18:00" }] }
                const interval = value.intervals[0] ?? { start: "09:00", end: "18:00" }
                return (
                  <div key={day} className="flex flex-wrap items-center gap-3">
                    <label className="flex w-32 items-center gap-2 text-sm">
                      <input type="checkbox" checked={value.enabled} onChange={(e) => patchDay(day, { enabled: e.target.checked })} />
                      {ts(`pageAgentDay_${day}`)}
                    </label>
                    <Input type="time" className="w-28" disabled={!value.enabled} value={interval.start} aria-label={`${ts(`pageAgentDay_${day}`)} ${t("extrasFrom")}`}
                      onChange={(e) => patchDay(day, { intervals: [{ ...interval, start: e.target.value }] })} />
                    <span className="text-muted-foreground">—</span>
                    <Input type="time" className="w-28" disabled={!value.enabled} value={interval.end} aria-label={`${ts(`pageAgentDay_${day}`)} ${t("extrasTo")}`}
                      onChange={(e) => patchDay(day, { intervals: [{ ...interval, end: e.target.value }] })} />
                  </div>
                )
              })}
              <p className="pt-1 text-xs text-muted-foreground">{ts("pageAgentTimezone", { timezone: shownHours.timezone })}</p>
            </div>
          )}
          {hoursChanged && (
            <div className="flex gap-2">
              <Button size="sm" onClick={async () => { const ok = await agent.savePage({ hours: shownHours }); done(ok); if (ok) setHours(undefined) }}>{t("extrasHoursSave")}</Button>
              <Button size="sm" variant="outline" onClick={() => setHours(undefined)}>{t("cancel")}</Button>
            </div>
          )}

          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">{t("extrasLanguage")}<WhoseBadge shared={agent.shared} /></span>
              <Select
                id="extras-language"
                value={agent.words.replyLanguage ?? ""}
                onChange={async (e) => done(await agent.saveWords({ replyLanguage: (e.target.value || null) as Language | null }))}
              >
                <option value="">{ts("replyLanguageAuto")}</option>
                <option value="az">{ts("replyLanguageAz")}</option>
                <option value="ru">{ts("replyLanguageRu")}</option>
                <option value="en">{ts("replyLanguageEn")}</option>
              </Select>
            </label>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="extras-greeting" className="flex flex-wrap items-center gap-2 text-sm font-medium">{t("extrasGreeting")}<WhoseBadge shared={agent.shared} /></label>
              <div className="flex gap-2">
                <Input
                  id="extras-greeting"
                  value={greeting ?? agent.words.greeting}
                  maxLength={1000}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder={ts("fieldGreetingHint")}
                />
                {greeting !== null && greeting !== agent.words.greeting && (
                  <Button size="sm" className="shrink-0" onClick={async () => { const ok = await agent.saveWords({ greeting }); done(ok); if (ok) setGreeting(null) }}>{t("save")}</Button>
                )}
              </div>
            </div>
          </div>

          <label className="flex items-start gap-2 border-t pt-4 text-sm">
            <input
              id="extras-telegram"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-violet-600"
              checked={agent.telegramDrafts}
              onChange={async (e) => done(await agent.setTelegramDrafts(e.target.checked))}
            />
            <span>
              <span className="block font-medium">{t("extrasTelegram")}</span>
              <span className="block text-xs text-muted-foreground">{ts("aiTelegramDraftsHint")}</span>
            </span>
          </label>
        </>
      )}
    </Fold>
  )
}

/** «Bütün kanallar üçün qaydalar»: hand-off, leads and tasks, the backlog, follow-up, hand-off words, KB. */
export function CommonRules() {
  const t = useTranslations("aiTraining")
  return (
    <Fold id="common-rules" testId="common-rules" title={t("rulesTitle")} text={t("rulesSub")}>
      <InboxAgentEditor rulesOnly />
      <InboxFollowupSettings />
      <InboxEscalationKeywords />
      <AiAgentKnowledgeSources />
    </Fold>
  )
}
