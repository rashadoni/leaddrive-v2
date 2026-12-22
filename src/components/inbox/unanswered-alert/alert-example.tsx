"use client"

/**
 * «Canlı nümunə» beside the settings of «Клиент без ответа N минут»: invented customers on a clock
 * where a second is a minute, and the head of sales' phone next to them. It moves with the form —
 * change the minutes or «what counts as an answer» and the same customers are announced otherwise.
 *
 * Everything it shows is computed by lib/inbox/unanswered-alert-example from the server's own rules,
 * and the notices are worded by the server's own functions (unanswered-alert-words), so the example
 * says what the bell will say. Nothing is read from or written to the organization.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Bell, Moon, Pause, Play, RotateCcw, Sun, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ChannelIcon, channelLabel } from "@/lib/inbox-channels"
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import type { UnansweredAlertSettings } from "@/lib/inbox/unanswered-alert"
import {
  customerUnansweredNotice,
  customersUnansweredNotice,
  customersWroteOffHoursNotice,
} from "@/lib/inbox/unanswered-alert-words"
import {
  BURST_SIZE,
  EXAMPLE_LAST_MINUTE,
  EXAMPLE_READER,
  answerInExample,
  burstInExample,
  exampleIsOpen,
  exampleRows,
  setExampleHours,
  startExample,
  takeInExample,
  tickExample,
  type ExampleNotice,
  type ExampleState,
} from "@/lib/inbox/unanswered-alert-example"

const ROWS_SHOWN = 6
const NOTICES_SHOWN = 2

const prefersStillness = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

export function UnansweredAlertExample({ settings }: { settings: UnansweredAlertSettings }) {
  const t = useTranslations("inboxUnansweredAlert")
  const active = useLocale()
  const locale: Locale = (locales as readonly string[]).includes(active) ? (active as Locale) : defaultLocale
  const [state, setState] = useState<ExampleState>(() => startExample(true))
  const [running, setRunning] = useState(() => !prefersStillness())
  const [taken, setTaken] = useState<string[]>([])
  // The interval reads the form as it is now, not as it was when the clock started.
  const current = useRef(settings)
  useEffect(() => { current.current = settings }, [settings])

  const ended = state.minute >= EXAMPLE_LAST_MINUTE
  useEffect(() => {
    if (!running || ended) return
    const timer = window.setInterval(() => setState((now) => tickExample(now, current.current, now.minute + 1)), 1000)
    return () => window.clearInterval(timer)
  }, [running, ended])

  const open = exampleIsOpen(state)
  const rows = useMemo(() => exampleRows(state, settings), [state, settings])
  const waiting = rows.filter((row) => row.state === "waiting")
  const shown = rows.slice(0, ROWS_SHOWN)
  const hiddenWaiting = waiting.filter((row) => !shown.includes(row)).length
  const notices = [...state.notices].reverse().slice(0, NOTICES_SHOWN)
  const nameOf = (customerId: string) => state.customers.find((customer) => customer.id === customerId)
  const ownerLabel = (owner: string | null) => (owner === EXAMPLE_READER ? t("you") : owner)

  const words = (notice: ExampleNotice) => {
    if (!("customerId" in notice)) {
      return notice.type === "many"
        ? customersUnansweredNotice({ count: notice.count, minutes: settings.minutes })(locale)
        : customersWroteOffHoursNotice({ count: notice.count })(locale)
    }
    const customer = nameOf(notice.customerId)
    return customerUnansweredNotice({
      minutes: notice.minutes, customer: customer?.name ?? "", channel: customer?.channel ?? "", owner: ownerLabel(customer?.owner ?? null) ?? null, again: notice.type === "second",
    })(locale)
  }

  const restart = () => {
    setState(startExample(true))
    setTaken([])
    setRunning(true)
  }
  const take = (customerId: string, key: string) => {
    setState((now) => takeInExample(now, customerId))
    setTaken((keys) => [...keys, key])
  }

  return (
    <aside className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("exampleTitle")} data-testid="alert-example">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("exampleTitle")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("exampleNote")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" variant={open ? "selected" : "outline"} aria-pressed={open} onClick={() => setState((now) => setExampleHours(now, current.current, true))}>
            <Sun className="h-3.5 w-3.5" aria-hidden /> {t("day")}
          </Button>
          <Button type="button" size="sm" variant={open ? "outline" : "selected"} aria-pressed={!open} onClick={() => setState((now) => setExampleHours(now, current.current, false))}>
            <Moon className="h-3.5 w-3.5" aria-hidden /> {t("night")}
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs tabular-nums text-muted-foreground" data-testid="example-clock">{t("exampleClock", { n: state.minute })}</p>
        <div className="flex items-center gap-1.5">
          {!ended && (
            <Button type="button" size="sm" variant="outline" onClick={() => setRunning((on) => !on)} data-testid="example-run">
              {running ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
              {running ? t("pause") : t("play")}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={restart} data-testid="example-again">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> {t("again")}
          </Button>
        </div>
      </div>

      {/* The phone: what the bell and the push say, in the reader's language. */}
      <div className="mt-4 rounded-2xl bg-zinc-900 p-3 text-zinc-50" data-testid="example-phone">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
          <Bell className="h-3.5 w-3.5" aria-hidden /> {t("phone")}
        </p>
        <div className="mt-2 min-h-[132px] space-y-2" aria-live="polite">
          {!settings.enabled ? (
            <p className="rounded-xl bg-zinc-800 px-3 py-3 text-xs text-zinc-300">{t("exampleOff")}</p>
          ) : notices.length === 0 ? (
            <p className="rounded-xl bg-zinc-800 px-3 py-3 text-xs text-zinc-300">
              {settings.onlyBusinessHours && !open ? (state.held > 0 ? t("nightHold", { k: state.held }) : t("nightNone")) : t("empty")}
            </p>
          ) : (
            notices.map((notice) => {
              const said = words(notice)
              const single = "customerId" in notice ? notice.customerId : null
              const isTaken = taken.includes(notice.key)
              return (
                <div key={notice.key} className="rounded-xl bg-zinc-800 px-3 py-2.5" data-testid="example-notice">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="min-w-0 text-[13px] font-semibold leading-snug">{said.title}</p>
                    <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">
                      {state.minute === notice.minute ? t("now") : t("minutesAgo", { n: state.minute - notice.minute })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-snug text-zinc-300">{said.message}</p>
                  {single !== null && settings.push && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {isTaken ? (
                        <span className="text-xs font-medium text-emerald-300">{t("takenByYou")}</span>
                      ) : (
                        <>
                          <Button
                            type="button" size="sm" variant="outline"
                            className="h-7 border-zinc-600 bg-zinc-700 px-3 text-zinc-50 hover:bg-zinc-600"
                            onClick={() => take(single, notice.key)}
                          >
                            {t("take")}
                          </Button>
                          <span className="text-[11px] text-zinc-400">{t("takeHint")}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* The inbox: who has written, and where each of them stands. */}
      <div className="mt-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Users className="h-3.5 w-3.5 text-muted-foreground" aria-hidden /> {t("waitingList")}
          <span className="tabular-nums text-muted-foreground">{waiting.length}</span>
        </p>
        <ul className="mt-2 divide-y rounded-lg border">
          {shown.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2" data-testid="example-row" data-state={row.state}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <ChannelIcon channel={row.channel} />
              </span>
              {/* On a narrow phone the minutes and «Cavabla» drop under the name instead of cutting it. */}
              <div className="min-w-[9.5rem] flex-1">
                <p className="truncate text-[13px] font-medium">{row.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {channelLabel(row.channel)} · {row.owner ? t("owner", { n: ownerLabel(row.owner) ?? "" }) : t("nobody")}
                </p>
                <p className={cn("mt-0.5 text-[11px]", row.state === "waiting" ? "text-orange-700 dark:text-orange-300" : "text-muted-foreground")}>
                  {row.state === "answered" && t("answered")}
                  {row.state === "ai" && t("aiDone")}
                  {row.state === "thanks" && t("thanks")}
                  {row.state === "waiting" && (row.told === 2 ? t("told2") : row.told === 1 ? t("told") : row.handedOver ? t("handedOver") : "")}
                </p>
              </div>
              {row.state === "waiting" && (
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <span className={cn("text-sm font-semibold tabular-nums", settings.enabled && row.minutes >= settings.minutes && "text-red-600 dark:text-red-400")}>
                    {t("min", { n: row.minutes })}
                  </span>
                  <Button type="button" size="sm" variant="outline" className="h-7 px-3" onClick={() => setState((now) => answerInExample(now, current.current, row.id))}>
                    {t("answer")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {hiddenWaiting > 0 && <p className="mt-1.5 text-[11px] text-muted-foreground">{t("more", { n: hiddenWaiting })}</p>}
        {!state.burst && (
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => setState((now) => burstInExample(now, current.current))} data-testid="example-burst">
            {t("burst", { n: BURST_SIZE })}
          </Button>
        )}
      </div>
    </aside>
  )
}
