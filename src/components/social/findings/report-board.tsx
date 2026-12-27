"use client"

/**
 * «Hesabat» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): choose the brand and the period on the
 * left, see the sheet on the right, take it as a PDF or an Excel file, or have it mailed every Monday.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Download, FileSpreadsheet, Loader2, Send } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { Chip } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { RAW_LOCATION_CHANGE_EVENT } from "@/lib/nav-items"
import { dayOf, FINDING_TONES, firstDay, type FindingTone } from "@/lib/social/findings/model"
import type { FindingBrand } from "@/lib/social/findings/store"
import type { ReportMail } from "@/lib/social/report/mail"
import { REPORT_DAYS, REPORT_DAYS_AT_MOST, clockText, periodText, shortText, type SocialReport } from "@/lib/social/report/model"
import { reportLead, reportTitle } from "@/lib/social/report/sentences"
import { cn } from "@/lib/utils"
import { BrandChips } from "./brand-chips"
import { usePlaceName } from "./place"

type Page = { report: SocialReport; brands: FindingBrand[]; mail: ReportMail | null }

const CARD = "flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 sm:p-5"
// The sheet is paper in both themes: it looks as the PDF does.
const TONE: Record<FindingTone, { text: string; fill: string }> = { bad: { text: "text-[#b3261e]", fill: "bg-[#b3261e]" }, neu: { text: "text-[#645d56]", fill: "bg-[#b9b0a6]" }, good: { text: "text-[#0f6b41]", fill: "bg-[#0f6b41]" } }

/** `search` — the address of the page after «?», as it stands now. */
export function ReportBoard({ search }: { search: string }) {
  const t = useTranslations("socialReport")
  const words = useTranslations("socialFindings")
  const locale = useLocale()
  const placeName = usePlaceName()
  const params = new URLSearchParams(search)
  const brand = params.get("subjectId")
  const days = REPORT_DAYS.find((n) => String(n) === params.get("days")) ?? 7
  const from = params.get("from"), to = params.get("to")
  const query = new URLSearchParams({ days: String(days), ...(brand ? { brand } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()
  const [data, setData] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState<"pdf" | "xlsx" | "mail" | "me" | null>(null)
  const [said, setSaid] = useState<{ at: "file" | "mail"; ok: boolean; text: string } | null>(null)
  /** The dates as they stand in the fields, until they make a period. */
  const [dates, setDates] = useState<{ from: string; to: string } | null>(null)
  const reads = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++reads.current
    setReading(true)
    try {
      const response = await fetch(`/api/v1/social/report?${query}`)
      const body = await response.json()
      if (mine !== reads.current) return
      if (!response.ok || !body.data) throw new Error(String(response.status))
      setData(body.data); setFailed(false); setDates(null)
    } catch { if (mine === reads.current) { setFailed(true); setData(null) } } finally { if (mine === reads.current) setReading(false) }
  }, [query])
  useEffect(() => { void reload() }, [reload])

  /** Another brand keeps the period; «son 7 gün» forgets the dates. */
  const choose = (next: { brand?: string | null; days?: number; from?: string; to?: string }) => {
    const chosen = { brand, days, ...("days" in next ? {} : { from, to }), ...next }
    window.history.replaceState(null, "", `${window.location.pathname}?${new URLSearchParams({ scope: "all", view: "reports", days: String(chosen.days), ...(chosen.from ? { from: chosen.from } : {}), ...(chosen.to ? { to: chosen.to } : {}), ...(chosen.brand ? { subjectId: chosen.brand } : {}) })}`)
    window.dispatchEvent(new Event(RAW_LOCATION_CHANGE_EVENT))
    setSaid(null)
  }

  const take = async (format: "pdf" | "xlsx") => {
    if (busy) return
    setBusy(format); setSaid(null)
    try {
      const response = await fetch(`/api/v1/social/report/export?${query}&format=${format}&locale=${locale}`)
      if (!response.ok) throw new Error(String(response.status))
      const encoded = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1]
      const address = URL.createObjectURL(await response.blob())
      const anchor = document.createElement("a")
      anchor.href = address; anchor.download = encoded ? decodeURIComponent(encoded) : `report.${format}`
      document.body.append(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(address), 10_000)
    } catch { setSaid({ at: "file", ok: false, text: t("notMade") }) } finally { setBusy(null) }
  }
  const saveMail = async (change: { enabled?: boolean; people?: string[] }) => {
    if (busy) return
    setBusy("mail"); setSaid(null)
    try {
      const response = await fetch("/api/v1/social/report/mail", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(change) })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.data) throw new Error(String(response.status))
      setData((now) => (now ? { ...now, mail: body.data } : now)); setSaid({ at: "mail", ok: true, text: t("mail.saved") })
    } catch { setSaid({ at: "mail", ok: false, text: t("mail.notSaved") }) } finally { setBusy(null) }
  }
  const sendMe = async () => {
    if (busy) return
    setBusy("me"); setSaid(null)
    try {
      const response = await fetch(`/api/v1/social/report/mail?locale=${locale}`, { method: "POST" })
      const body = await response.json().catch(() => null)
      setSaid(response.ok ? { at: "mail", ok: true, text: t("mail.sent", { email: body?.data?.sentTo ?? "" }) } : { at: "mail", ok: false, text: t(body?.code === "NOTHING" ? "mail.nothing" : response.status === 429 ? "mail.often" : "mail.failed") })
    } catch { setSaid({ at: "mail", ok: false, text: t("mail.failed") }) } finally { setBusy(null) }
  }

  if (!data) {
    return failed
      ? <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={() => void reload()}>{words("again")}</Button></section>
      : <div role="status" aria-label={words("reading")} className="grid gap-4"><span className="h-16 animate-pulse rounded-2xl bg-muted" /><span className="h-96 animate-pulse rounded-2xl bg-muted" /></div>
  }
  if (!data.brands.length) return <section data-testid="report-empty" className="flex flex-col items-center gap-4 rounded-2xl border bg-card px-5 py-14 text-center"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("empty")}</h1><p className="max-w-[60ch] text-base leading-relaxed text-muted-foreground">{t("emptyAbout")}</p><Button asChild className="h-11 text-[15px]"><Link href="/social-monitoring?view=monitors">{t("toBrands")}</Link></Button></section>

  const { report, mail } = data
  const paper = { t: t as unknown as (key: string, values?: Record<string, string | number>) => string }
  const written = report.places.filter((place) => place.total > 0).sort((a, b) => b.total - a.total)
  const findings = (choice: Record<string, string>) => `/social-monitoring?${new URLSearchParams({ scope: "all", view: "mentions", shelf: "any", days: String(days), ...(brand ? { subjectId: brand } : {}), ...choice })}`
  const today = dayOf(new Date(), report.zone), oldest = firstDay(REPORT_DAYS_AT_MOST, new Date(), report.zone)
  const period = dates ?? { from: report.first, to: report.last }
  const inside = (day: string) => day >= oldest && day <= today
  /** One date past the other takes it along: a period never stands back to front. */
  const date = (change: { from?: string; to?: string }) => {
    const next = { ...period, ...change }
    if (change.from && inside(change.from) && next.from > next.to) next.to = next.from
    if (change.to && inside(change.to) && next.to < next.from) next.from = next.to
    setDates(next)
    if (inside(next.from) && inside(next.to)) choose({ from: next.from, to: next.to })
  }
  const message = (at: "file" | "mail") => said?.at === at && <p role={said.ok ? "status" : "alert"} data-testid={`said-${at}`} className={cn("text-[15px] font-semibold", said.ok ? "text-emerald-800 dark:text-emerald-300" : "text-red-800 dark:text-red-300")}>{said.text}</p>
  const most = Math.max(...report.byDay.map((day) => day.total), 1)
  const more = report.tones.bad - report.posts.reduce((sum, post) => sum + 1 + post.alike, 0)
  const only = mail && mail.gets.length === 1

  return (
    <div data-testid="social-report" aria-busy={reading} className="@container flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-4"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("title")}</h1><HelpButton slug="social-monitoring" variant="label" />{reading && <Loader2 aria-label={words("reading")} className="h-5 w-5 animate-spin text-muted-foreground" />}</header>
      <div className="grid items-start gap-5 @[900px]:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className={CARD}>
            {data.brands.length > 1 && <><h2 className="text-base font-bold">{t("whichBrand")}</h2><BrandChips brands={data.brands} chosen={brand} onChoose={(id) => choose({ brand: id })} /></>}
            <h2 className="text-base font-bold">{t("whichDays")}</h2>
            <div role="group" aria-label={t("whichDays")} className="flex flex-wrap gap-2">{REPORT_DAYS.map((n) => <Chip key={n} testId={`days-${n}`} pressed={!to && days === n} onClick={() => choose({ days: n })}>{words("lastDays", { n })}</Chip>)}</div>
            <div className="grid grid-cols-2 gap-2">{(["from", "to"] as const).map((end) => (
              <label key={end} className="flex min-w-0 flex-col gap-1 text-sm font-medium">{t(end)}<Input type="date" data-testid={`report-${end}`} min={oldest} max={today} value={period[end]} onChange={(event) => date({ [end]: event.target.value })} className="h-11 min-w-0 text-[15px]" /></label>
            ))}</div>
            {dates && !(inside(dates.from) && inside(dates.to)) ? <p role="alert" data-testid="dates-wrong" className="text-sm font-semibold text-red-800 dark:text-red-300">{t("datesWrong")}</p> : <p className="text-sm text-muted-foreground">{t("datesAbout")}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button data-testid="take-pdf" disabled={busy !== null} onClick={() => void take("pdf")} className="h-11 text-[15px]">{busy === "pdf" ? <Loader2 aria-hidden className="animate-spin" /> : <Download aria-hidden />}{t("pdf")}</Button>
              <Button data-testid="take-xlsx" variant="outline" disabled={busy !== null} onClick={() => void take("xlsx")} className="h-11 text-[15px]">{busy === "xlsx" ? <Loader2 aria-hidden className="animate-spin" /> : <FileSpreadsheet aria-hidden />}{t("xlsx")}</Button>
            </div>
            {message("file")}
          </section>
          {mail && (
            <section data-testid="report-mail" className={CARD}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3"><span className="min-w-0 flex-1"><b className="block text-base font-bold leading-snug">{t("mail.title")}</b><span data-testid="mail-state" className="block text-sm text-muted-foreground">{mail.enabled ? t("mail.next", { day: mail.nextDay.split("-").reverse().join(".") }) : t("mail.off")}</span></span><Switch data-testid="mail-switch" aria-label={t("mail.title")} disabled={busy !== null} checked={mail.enabled} onCheckedChange={(enabled) => void saveMail({ enabled })} className="h-6 w-11 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" /></label>
              <h3 className="text-[15px] font-semibold">{t("mail.who")}</h3>
              <div role="group" aria-label={t("mail.who")} className="flex flex-wrap gap-2">{mail.people.map((person) => { const gets = mail.gets.includes(person.id); return <Chip key={person.id} testId={`gets-${person.id}`} pressed={gets} disabled={busy !== null || (gets && Boolean(only))} onClick={() => void saveMail({ people: gets ? mail.gets.filter((id) => id !== person.id) : [...mail.gets, person.id] })}>{person.name}</Chip> })}</div>
              <p className="text-sm leading-relaxed text-muted-foreground">{t("mail.about")}</p>
              <Button data-testid="mail-me" variant="outline" disabled={busy !== null} onClick={() => void sendMe()} className="h-11 w-fit text-[15px]">{busy === "me" ? <Loader2 aria-hidden className="animate-spin" /> : <Send aria-hidden />}{t("mail.me")}</Button>
              {message("mail")}
            </section>
          )}
        </div>

        <article data-testid="report-sheet" className="flex min-w-0 flex-col gap-5 rounded-2xl border bg-[#fffdfa] p-5 text-[#26211d] shadow-sm sm:p-8">
          <div><h2 className="text-2xl font-bold leading-tight [overflow-wrap:anywhere]">{reportTitle(report, paper)}</h2><p className="text-[15px] text-[#645d56]">{t("sheet")}: {periodText(report)}</p></div>
          <p data-testid="report-lead" className="max-w-[64ch] text-lg leading-relaxed">{reportLead(report, paper)}</p>
          <div className="grid grid-cols-3 gap-3">{FINDING_TONES.map((tone) => { const inside = <><b className={cn("block text-3xl font-bold leading-tight sm:text-4xl", TONE[tone].text)}>{report.tones[tone]}</b><span className="text-sm leading-snug">{t(`tone.${tone}`)}</span></>; return !to && report.tones[tone] ? <Link key={tone} data-testid={`report-${tone}`} href={findings({ tone })} className="rounded-lg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600">{inside}</Link> : <div key={tone} data-testid={`report-${tone}`}>{inside}</div> })}</div>
          {report.total > 0 && <span aria-hidden className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full">{FINDING_TONES.map((tone) => report.tones[tone] > 0 && <span key={tone} className={TONE[tone].fill} style={{ flex: report.tones[tone] }} />)}</span>}
          {(report.reactions > 0 || report.views > 0) && <p data-testid="report-seen" className="text-[15px]">{[report.views > 0 && `${t("views")}: ${report.views.toLocaleString("ru-RU")}`, report.reactions > 0 && `${t("reactions")}: ${report.reactions.toLocaleString("ru-RU")}`].filter(Boolean).join(" · ")}</p>}
          {report.total > 0 && <section><h3 className="text-base font-bold">{t("days")}</h3><p className="text-sm text-[#645d56]">{t("daysAbout")}</p><ol data-testid="report-days" className="mt-2 flex h-36 items-end gap-1 border-b border-[#e2dcd5]">{report.byDay.map((day) => { const date = day.day.slice(5).split("-").reverse().join("."); return <li key={day.day} title={`${date}: ${day.total}`} aria-label={`${date}: ${day.total}, ${t("badOf", { bad: day.bad })}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end text-xs"><b>{day.total || ""}</b><span aria-hidden className="flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t bg-[#b9b0a6]" style={{ height: `${80 * day.total / most}%` }}><span className="bg-[#b3261e]" style={{ height: `${day.total ? 100 * day.bad / day.total : 0}%` }} /></span></li> })}</ol><p aria-hidden className="flex justify-between text-xs text-[#645d56]"><span>{report.first.slice(5).split("-").reverse().join(".")}</span><span>{report.last.slice(5).split("-").reverse().join(".")}</span></p></section>}
          <section><h3 className="text-base font-bold">{t("where")}</h3>{written.length ? <ul className="mt-2 flex flex-col gap-2 text-[15px]">{written.map((place) => <li key={place.place} data-testid={`where-${place.place}`} className="grid grid-cols-[7.5rem_minmax(0,1fr)_auto] items-center gap-3"><span>{placeName(place.place)}</span><span aria-hidden className="h-3 overflow-hidden rounded-full bg-[#ece7e1]"><span className="flex h-full overflow-hidden rounded-full bg-[#b9b0a6]" style={{ width: `${100 * place.total / written[0].total}%` }}><span className="bg-[#b3261e]" style={{ width: `${100 * place.bad / place.total}%` }} /></span></span><span className="text-right"><b>{place.total}</b>{place.bad > 0 && <span className="ml-2 text-sm text-[#b3261e]">{t("badOf", { bad: place.bad })}</span>}</span></li>)}</ul> : <p className="text-[15px]">{t("nowhere")}</p>}{report.silent.length > 0 && <p data-testid="report-silent" className="text-[15px] leading-relaxed text-[#6b5120]">{t("silent", { places: report.silent.map(placeName).join(", ") })}</p>}</section>
          <section><h3 className="text-base font-bold">{t("did")}</h3><p data-testid="report-did" className="text-[15px] leading-relaxed">{report.tones.bad ? t("didAbout", { done: report.decided, waiting: report.waiting }) : t("didNone")}</p></section>
          {report.posts.length > 0 && (
            <section className="flex flex-col gap-1"><h3 className="text-base font-bold">{t("attention")}</h3>
              <ul className="flex flex-col divide-y divide-[#e2dcd5]">{report.posts.map((post) => (
                <li key={post.id} data-testid="report-post" className="flex flex-col gap-1 py-3 text-[15px] leading-relaxed"><b className="font-semibold [overflow-wrap:anywhere]">{[post.author, placeName(post.place), post.found ? t("found", { when: clockText(post.at, report.zone) }) : clockText(post.at, report.zone)].filter(Boolean).join(", ")}</b><span className="[overflow-wrap:anywhere]">{shortText(post.text, 240)}</span>{post.alike + post.reprints > 0 && <span className="text-sm text-[#645d56]">{t("alike", { n: post.alike + post.reprints })}</span>}<span className="flex flex-wrap items-center gap-x-4"><b className={cn("font-semibold", post.decision ? TONE.good.text : TONE.bad.text)}>{t(`decision.${post.decision ?? "none"}`)}</b>{post.url && <a href={post.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center font-semibold text-[#a83e06] underline underline-offset-4">{t("link")}</a>}</span></li>
              ))}</ul>
              {more > 0 && <p className="text-sm text-[#645d56]">{t("moreInFiles", { n: more })}</p>}
            </section>
          )}
          {report.capped && <p className="text-sm text-[#645d56]">{t("capped")}</p>}
        </article>
      </div>
    </div>
  )
}
