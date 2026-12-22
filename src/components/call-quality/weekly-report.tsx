"use client"

/**
 * «Həftəlik hesabat» (owner 2026-12-22: «автоматически делается отчёт и посылается руководящим людям»): switch the
 * Monday letter on, say who gets it, and see the letter itself — the very HTML that is mailed, over the calls of the
 * last week. Every press saves at once and says so.
 *
 * Reads and writes /api/v1/conversation-insights/report (src/lib/call-quality/weekly-report-run.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, Check, Loader2, Mail, MailCheck, PhoneCall, Send, Users } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import type { WeeklyReportPage } from "@/lib/call-quality/weekly-report-run"

const URL = "/api/v1/conversation-insights/report"
const dayText = (day: string) => day.split("-").reverse().join(".")

export function WeeklyReport() {
  const t = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [page, setPage] = useState<WeeklyReportPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<"save" | "send" | null>(null)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  // «Only the people I choose» before anybody is chosen: nothing to save yet.
  const [choosing, setChoosing] = useState(false)

  const read = useCallback(async () => {
    const res = await fetch(`${URL}?locale=${locale}`, { cache: "no-store" })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.data) throw new Error(String(res.status))
    setPage(json.data as WeeklyReportPage)
  }, [locale])
  const load = useCallback(() => {
    setFailed(false)
    read().catch(() => setFailed(true))
  }, [read])
  useEffect(() => load(), [load])

  const save = async (change: { enabled?: boolean; people?: string[] }) => {
    setBusy("save")
    setSaid(null)
    try {
      const res = await fetch(URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(change) })
      if (!res.ok) throw new Error(String(res.status))
      await read()
      if (change.people) setChoosing(false)
      setSaid({ ok: true, text: t("report.saved") })
    } catch {
      setSaid({ ok: false, text: t("report.errSave") })
    } finally {
      setBusy(null)
    }
  }
  const sendToMe = async () => {
    setBusy("send")
    setSaid(null)
    try {
      const res = await fetch(`${URL}?locale=${locale}`, { method: "POST" })
      const json = await res.json().catch(() => null)
      setSaid(res.ok ? { ok: true, text: t("report.sentTo", { email: json?.data?.sentTo ?? "" }) } : { ok: false, text: t(res.status === 429 ? "report.errOften" : "report.errMail") })
    } catch {
      setSaid({ ok: false, text: t("report.errMail") })
    } finally {
      setBusy(null)
    }
  }

  if (failed) {
    return (
      <MotionCard surface="card" className="p-8 text-center" data-testid="report-failed">
        <AlertCircle className="mx-auto h-8 w-8 text-red-500" aria-hidden="true" />
        <p className="mt-2 text-sm">{t("loadFailed")}</p>
        <Button variant="outline" className="mt-3" onClick={load}>{t("retry")}</Button>
      </MotionCard>
    )
  }
  if (!page) return <p className="flex items-center gap-2 p-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("loading")}</p>

  const { settings, people, recipients, preview } = page
  const some = choosing || settings.people.length > 0
  const toggle = (id: string) => {
    const next = settings.people.includes(id) ? settings.people.filter((other) => other !== id) : [...settings.people, id]
    void save({ people: next })
  }

  return (
    <div className="@container" data-testid="weekly-report">
      <div className="grid grid-cols-1 items-start gap-5 @[900px]:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className="space-y-5">
          <MotionCard surface="card" className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                {settings.enabled ? <MailCheck className="h-6 w-6" aria-hidden="true" /> : <Mail className="h-6 w-6" aria-hidden="true" />}
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">{t("report.cardTitle")}</h2>
                <p className={`text-sm font-medium ${settings.enabled ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`} data-testid="report-state">
                  {t(settings.enabled ? "report.stateOn" : "report.stateOff")}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{t("report.cardSub")}</p>
            {settings.enabled && <p className="mt-3 text-sm font-medium" data-testid="report-next">{t("report.next", { day: dayText(page.nextDay) })}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant={settings.enabled ? "outline" : "default"} disabled={busy !== null} onClick={() => void save({ enabled: !settings.enabled })} data-testid="report-toggle">
                {busy === "save" && <Loader2 className="animate-spin" aria-hidden="true" />} {t(settings.enabled ? "report.turnOff" : "report.turnOn")}
              </Button>
              {preview && (
                <Button variant="outline" disabled={busy !== null} onClick={() => void sendToMe()} data-testid="report-send-me">
                  {busy === "send" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />} {t(busy === "send" ? "report.sending" : "report.sendMe")}
                </Button>
              )}
            </div>
            <p role="status" className={`mt-3 min-h-5 break-words text-sm ${said?.ok === false ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"}`} data-testid="report-said">{said?.text}</p>
          </MotionCard>

          <MotionCard surface="card" className="p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Users className="h-5 w-5 text-primary/80" aria-hidden="true" /> {t("report.who")}</h2>
            <div className="mt-3 grid gap-2" role="radiogroup" aria-label={t("report.who")}>
              {([[false, "report.whoAll"], [true, "report.whoSome"]] as const).map(([value, label]) => (
                <Button
                  key={label} type="button" role="radio" aria-checked={some === value} variant={some === value ? "selected" : "outline"} disabled={busy !== null}
                  className="h-auto justify-start whitespace-normal py-2 text-left" data-testid={value ? "report-who-some" : "report-who-all"}
                  onClick={() => {
                    if (value) { setChoosing(true); return }
                    setChoosing(false)
                    if (settings.people.length > 0) void save({ people: [] })
                  }}
                >
                  {t(label)}
                </Button>
              ))}
            </div>
            {some && settings.people.length === 0 && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("report.whoPick")}</p>}
            <ul className="mt-3 space-y-1">
              {people.map((person) => {
                const gets = some ? settings.people.includes(person.id) : recipients.includes(person.id)
                const face = (
                  <>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${gets ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/60 bg-background"}`} aria-hidden="true">{gets && <Check className="h-3.5 w-3.5" />}</span>
                    <span className="min-w-0 text-left"><span className="block truncate text-sm">{person.name}</span><span className="block truncate text-xs text-muted-foreground">{person.email}</span></span>
                  </>
                )
                return (
                  <li key={person.id}>
                    {some ? (
                      <button type="button" role="checkbox" aria-checked={gets} aria-label={person.name} disabled={busy !== null} onClick={() => toggle(person.id)} data-testid={`report-person-${person.id}`} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted disabled:opacity-60">{face}</button>
                    ) : (
                      <div className="flex items-center gap-3 px-2 py-1.5">{face}</div>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">{t("report.whoHint")}</p>
          </MotionCard>
        </div>

        <MotionCard surface="card" className="p-5">
          <h2 className="text-base font-semibold">{t("report.preview")}</h2>
          {preview ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground" data-testid="report-period">{t(preview.current ? "report.previewCurrent" : "report.previewWeek", { period: preview.period })}</p>
              <Letter html={preview.html} title={t("report.preview")} />
            </>
          ) : (
            <div className="py-12 text-center" data-testid="report-empty">
              <PhoneCall className="mx-auto h-9 w-9 text-muted-foreground" aria-hidden="true" />
              <p className="mt-3 font-medium">{t("report.emptyTitle")}</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t("report.emptyDesc")}</p>
            </div>
          )}
        </MotionCard>
      </div>
    </div>
  )
}

/** The letter in a frame of its own, as tall as it is: scripts cannot run in it, links open beside the CRM. */
function Letter({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(900)
  const fit = useCallback(() => {
    const tall = frame.current?.contentDocument?.body?.scrollHeight
    // The frame's own border, a pixel above and below, is part of its height.
    if (tall) setHeight(tall + 2)
  }, [])
  useEffect(() => {
    const element = frame.current
    if (!element || typeof ResizeObserver === "undefined") return
    let width = 0
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      fit()
    })
    watch.observe(element)
    return () => watch.disconnect()
  }, [fit])
  return (
    <iframe
      ref={frame} title={title} srcDoc={html} onLoad={fit} data-testid="report-letter"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="mt-4 block w-full rounded-xl border border-border bg-white" style={{ height }}
    />
  )
}
