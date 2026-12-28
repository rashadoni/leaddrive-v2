"use client"

import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, ChevronRight, Download, Users, MapPin, Clock, Stethoscope, UserX, CalendarCheck, Handshake } from "lucide-react"
import { ColorStatCard } from "@/components/color-stat-card"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { formatDate, formatTime } from "@/lib/format-date"
import {
  CLIENT_VISITS_READ_CAP, CLIENT_VISITS_SORTS, type ClientVisitsRow, type ClientVisitsSort, type ClientVisitsSummary, type ZoneState,
} from "@/lib/mtm/client-visits-report-model"

const PAGE_SIZE = 50
/** Days shown in a row before «+N»; the expanded row lists every visit. */
const DATES_SHOWN = 6

interface Answer {
  summary: ClientVisitsSummary
  options: { districts: string[]; specialties: string[]; categories: string[] }
  rows: ClientVisitsRow[]
  total: number
  capped: boolean
  normMonth: string | null
  hasNorms: boolean
  timezone: string
}

// A status is the colour of its words and a dot, never a pale pill (MTM calm colours, owner 2026-10-18).
const ZONE_CLASS: Record<ZoneState | "some", string> = {
  in: "text-emerald-700 dark:text-emerald-400",
  out: "text-red-700 dark:text-red-400",
  some: "text-amber-700 dark:text-amber-400",
  unknown: "text-muted-foreground",
}
const CATEGORY_CLASS: Record<string, string> = {
  VIP: "border-amber-500 text-amber-800 dark:text-amber-300",
  A: "border-emerald-500 text-emerald-800 dark:text-emerald-300",
}
function Status({ tone, children }: { tone: keyof typeof ZONE_CLASS; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium ${ZONE_CLASS[tone]}`}>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />{children}
    </span>
  )
}

/**
 * «Müştəri üzrə vizitlər» on /mtm/reports (mockup docs/mockups/mtm-client-visits-report,
 * approved 2026-12-25). The page owns the period and the team / region / agent
 * filters (`query`); the client's own filters, the rows and the file live here.
 */
export function ClientVisitsReport({ query, headers, waiting, onRange }: {
  query: string; headers: Record<string, string>; waiting: boolean
  /** The days the server read, for the page's date fields (audit 2026-12-28: they stayed «dd.mm.yyyy» here). */
  onRange?: (range: { from: string; to: string }) => void
}) {
  const t = useTranslations("mtmReports.clientVisits")
  const tReports = useTranslations("mtmReports")
  const locale = useLocale()
  const [categories, setCategories] = useState<string[]>([])
  const [district, setDistrict] = useState("")
  const [specialty, setSpecialty] = useState("")
  const [typed, setTyped] = useState("")
  const [q, setQ] = useState("")
  const [withoutVisits, setWithoutVisits] = useState(false)
  const [sort, setSort] = useState<ClientVisitsSort>("attention")
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [rows, setRows] = useState<ClientVisitsRow[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const reads = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300)
    return () => clearTimeout(timer)
  }, [typed])

  const own = useMemo(() => {
    const params = new URLSearchParams()
    if (categories.length) params.set("category", categories.join(","))
    if (district) params.set("district", district)
    if (specialty) params.set("specialty", specialty)
    if (q) params.set("q", q)
    if (withoutVisits) params.set("withoutVisits", "1")
    if (sort !== "attention") params.set("sort", sort)
    return params.toString()
  }, [categories, district, specialty, q, withoutVisits, sort])
  const url = useCallback((extra: string) => `/api/v1/mtm/client-visits-report?type=client_visits&${query}${own ? `&${own}` : ""}&${extra}`, [query, own])

  const load = useCallback(async (nextPage: number) => {
    const read = ++reads.current
    if (nextPage === 1) setLoading(true)
    try {
      const response = await fetch(url(`page=${nextPage}&limit=${PAGE_SIZE}`), { headers })
      const body = await response.json()
      // Only the newest read is shown: a slower, older answer does not overwrite it.
      if (read !== reads.current) return
      if (!body?.success) { setFailed(true); return }
      setFailed(false)
      setAnswer(body.data as Answer)
      if (nextPage === 1 && typeof body.data?.from === "string" && typeof body.data?.to === "string") onRange?.({ from: body.data.from, to: body.data.to })
      setPage(nextPage)
      setRows((before) => (nextPage === 1 ? body.data.rows : [...before, ...body.data.rows]))
      if (nextPage === 1) setOpen(new Set())
    } catch {
      if (read === reads.current) setFailed(true)
    } finally {
      if (read === reads.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, headers])

  useEffect(() => { if (!waiting) void load(1) }, [waiting, load])

  const exportFile = () => {
    const anchor = document.createElement("a")
    anchor.href = url(`format=xlsx&lang=${locale}`)
    anchor.download = "mtm-client-visits.xlsx"
    anchor.click()
  }
  const toggle = (key: string) => setOpen((before) => {
    const next = new Set(before)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })
  const timeZone = answer?.timezone ?? "UTC"
  const day = (iso: string) => formatDate(new Date(iso), locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone })
  const shortDay = (iso: string) => formatDate(new Date(iso), locale, { day: "2-digit", month: "2-digit", timeZone })
  const clock = (iso: string) => formatTime(new Date(iso), locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })
  const summary = answer?.summary
  const options = answer?.options
  const showNorm = Boolean(answer?.hasNorms)

  return (
    <div className="space-y-4" data-testid="mtm-client-visits">
      <div className="flex flex-wrap items-center gap-2" data-testid="mtm-client-visits-filters">
        {options && options.categories.length > 0 ? (
          <div className="inline-flex items-center gap-1.5 text-sm">
            <span className="text-muted-foreground">{t("filterCategory")}</span>
            {options.categories.map((category) => {
              const on = categories.includes(category)
              return (
                <Button key={category} size="sm" variant="outline" className={mtmChipClass(on)} data-testid={`mtm-client-visits-category-${category}`}
                  onClick={() => setCategories((before) => (on ? before.filter((item) => item !== category) : [...before, category]))}>
                  {category}
                </Button>
              )
            })}
          </div>
        ) : null}
        <TextSelect label={t("filterDistrict")} all={t("all")} value={district} onChange={setDistrict} options={options?.districts ?? []} testId="mtm-client-visits-district" />
        <TextSelect label={t("filterSpecialty")} all={t("all")} value={specialty} onChange={setSpecialty} options={options?.specialties ?? []} testId="mtm-client-visits-specialty" />
        <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={t("search")} data-testid="mtm-client-visits-search"
          className="h-9 min-w-52 rounded-md border border-border bg-background px-3 text-sm" />
        <Hint text={t("withoutVisitsHint")}>
          <label className="inline-flex h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={withoutVisits} onChange={(event) => setWithoutVisits(event.target.checked)} data-testid="mtm-client-visits-without"
              className="h-4 w-4 accent-orange-600" />
            {t("withoutVisits")}
          </label>
        </Hint>
        <label className="inline-flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("sortLabel")}</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as ClientVisitsSort)} data-testid="mtm-client-visits-sort"
            className="h-9 rounded-md border border-border bg-background px-2 text-sm">
            {CLIENT_VISITS_SORTS.map((value) => <option key={value} value={value}>{t(`sort.${value}`)}</option>)}
          </select>
        </label>
        <Button variant="outline" size="sm" onClick={exportFile} className="ml-auto gap-1.5" data-testid="mtm-client-visits-export">
          <Download className="h-4 w-4" aria-hidden="true" /> {tReports("exportExcel")}
        </Button>
      </div>

      {loading && !answer ? (
        <div className="animate-pulse space-y-3"><div className="h-24 rounded-lg bg-muted" /><div className="h-56 rounded-lg bg-muted" /></div>
      ) : failed && !answer ? (
        <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">{t("loadFailed")}</div>
      ) : summary ? (
        <>
          {/* Six tiles in a row only on a wide screen: at 1440 px their names were cut («Gələnən m…», audit 2026-12-28). */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-6" data-testid="mtm-client-visits-tiles">
            <ColorStatCard wrapLabel label={t("tile.clients")} value={summary.clients} icon={<Stethoscope className="h-4 w-4" />} />
            <ColorStatCard wrapLabel label={t("tile.visits")} value={summary.visits} icon={<CalendarCheck className="h-4 w-4" />}
              subValue={`${t("tile.perClient")}: ${summary.perClient}`} />
            <button type="button" className="text-left" onClick={() => setWithoutVisits(true)} data-testid="mtm-client-visits-tile-unvisited">
              <ColorStatCard wrapLabel label={t("tile.notVisited")} value={summary.notVisited} icon={<UserX className="h-4 w-4" />} hint={t("tile.notVisitedHint")}
                className={summary.notVisited > 0 ? "border-amber-300 dark:border-amber-800" : undefined} />
            </button>
            <ColorStatCard wrapLabel label={t("tile.avg")} value={summary.avgMinutes ?? "—"} icon={<Clock className="h-4 w-4" />} hint={t("tile.avgHint")} />
            <ColorStatCard wrapLabel label={t("tile.inZone")} value={summary.inZoneShare === null ? "—" : `${summary.inZoneShare}%`} icon={<MapPin className="h-4 w-4" />} hint={t("tile.inZoneHint")}
              subValue={t("tile.inZoneOf", { inZone: summary.inZone ?? 0, measured: summary.measured ?? 0, unknown: Math.max(0, summary.visits - (summary.measured ?? 0)) })} />
            <ColorStatCard wrapLabel label={t("tile.joint")} value={summary.joint} icon={<Handshake className="h-4 w-4" />} hint={t("tile.jointHint")} />
          </div>

          {answer?.capped ? <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="mtm-client-visits-capped">{t("capped", { count: CLIENT_VISITS_READ_CAP.toLocaleString(locale) })}</p> : null}

          {rows.length === 0 ? (
            <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">{t("empty")}</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="mtm-client-visits-table">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      {["client", "agents", "visits", "dates", "last", "avg", "zone", "joint", ...(showNorm ? ["norm"] : [])].map((column) => (
                        <th key={column} className="whitespace-nowrap px-3 py-2 font-medium">{t(`col.${column}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const expanded = open.has(row.key)
                      const href = row.kind === "contact" ? `/mtm/contacts/${encodeURIComponent(row.id)}` : `/mtm/customers/${encodeURIComponent(row.id)}`
                      return (
                        <Fragment key={row.key}>
                          <tr className={`border-b align-top last:border-0 ${row.visits > 0 ? "cursor-pointer hover:bg-muted/30" : "bg-muted/20"}`}
                            onClick={row.visits > 0 ? () => toggle(row.key) : undefined} data-testid="mtm-client-visits-row" data-key={row.key}>
                            <td className="min-w-56 px-3 py-2.5">
                              <div className="flex items-start gap-1.5">
                                {row.visits > 0
                                  ? (expanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />)
                                  : <span className="w-4 shrink-0" />}
                                <div className="min-w-0">
                                  <Link href={href} onClick={(event) => event.stopPropagation()} className="font-medium text-foreground hover:underline" title={t("openClient")}>{row.name}</Link>
                                  {row.category ? <span className={`ml-1.5 rounded border px-1.5 text-xs font-semibold ${CATEGORY_CLASS[row.category] ?? "border-border text-muted-foreground"}`}>{row.category}</span> : null}
                                  <p className="text-xs text-muted-foreground">
                                    {[row.specialty ?? (row.kind === "customer" ? t("institution") : null), row.district, row.place].filter(Boolean).join(" · ")}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              {row.agents.length ? (
                                <div className="flex max-w-72 flex-wrap gap-1">
                                  {row.agents.map((agent) => (
                                    <span key={agent.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs" data-testid="mtm-client-visits-agent">
                                      {agent.name} <b className="text-orange-600">×{agent.visits}</b>
                                    </span>
                                  ))}
                                </div>
                              ) : row.responsible.length ? (
                                <span className="text-xs text-muted-foreground">{t("responsible", { names: row.responsible.join(", ") })}</span>
                              ) : null}
                            </td>
                            <td className={`px-3 py-2.5 text-base font-semibold tabular-nums ${row.visits === 0 ? "text-red-700 dark:text-red-400" : ""}`}>{row.visits}</td>
                            <td className="px-3 py-2.5">
                              {row.dates.length ? (
                                <div className="flex max-w-60 flex-wrap gap-1">
                                  {row.dates.slice(0, DATES_SHOWN).map((iso, index) => (
                                    <span key={`${iso}-${index}`} className="rounded bg-muted px-1.5 py-px text-xs tabular-nums">{shortDay(iso)}</span>
                                  ))}
                                  {row.dates.length > DATES_SHOWN ? <span className="text-xs font-semibold text-orange-600">+{row.dates.length - DATES_SHOWN}</span> : null}
                                </div>
                              ) : <span className="text-xs text-muted-foreground">{t("noVisits")}</span>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <div className="font-medium">{row.lastVisit ? day(row.lastVisit) : t("never")}</div>
                              <div className={`text-xs ${row.daysSince !== null && row.daysSince > 14 ? "font-semibold text-red-700 dark:text-red-400" : "text-muted-foreground"}`}>
                                {row.daysSince !== null ? t("daysAgo", { days: row.daysSince }) : t("nobodyCame")}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">{row.avgMinutes !== null ? t("minutes", { value: row.avgMinutes }) : "—"}</td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              {row.measured ? (
                                <Status tone={row.inZone === row.measured ? "in" : row.inZone === 0 ? "out" : "some"}>{row.inZone} / {row.measured}</Status>
                              ) : "—"}
                            </td>
                            <td className="px-3 py-2.5 tabular-nums">{row.joint || "—"}</td>
                            {showNorm ? (
                              <td className="whitespace-nowrap px-3 py-2.5">
                                {row.norm ? (
                                  <span title={t(`norm.${row.norm.state}`)}><Status tone={row.norm.state === "COVERED" ? "in" : "out"}>{row.norm.actual} / {row.norm.required}</Status></span>
                                ) : "—"}
                              </td>
                            ) : null}
                          </tr>
                          {expanded ? (
                            <tr className="border-b bg-muted/20" data-testid="mtm-client-visits-lines">
                              <td colSpan={showNorm ? 9 : 8} className="px-3 pb-3 pl-9">
                                <div className="overflow-x-auto">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="text-left text-muted-foreground">
                                        {["date", "agent", "place", "duration", "zone", "with"].map((column) => <th key={column} className="px-2 py-1.5 font-medium">{t(`line.${column}`)}</th>)}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {row.lines.map((line) => (
                                        <tr key={line.id} className="border-t border-border/60">
                                          <td className="whitespace-nowrap px-2 py-1.5">
                                            <Link href={`/mtm/visits?visitId=${encodeURIComponent(line.id)}`} className="hover:underline" title={t("openVisit")}>{day(line.at)} · {clock(line.at)}</Link>
                                          </td>
                                          <td className="px-2 py-1.5">{line.agent}</td>
                                          <td className="px-2 py-1.5">{line.place}</td>
                                          <td className="whitespace-nowrap px-2 py-1.5">{line.open ? t("open") : line.duration !== null ? t("minutes", { value: line.duration }) : "—"}</td>
                                          <td className="whitespace-nowrap px-2 py-1.5">
                                            <Status tone={line.zone}>
                                              {t(`zone.${line.zone}`)}{line.distanceMeters !== null ? ` · ${t("distance", { meters: line.distanceMeters })}` : ""}
                                            </Status>
                                          </td>
                                          <td className="px-2 py-1.5">
                                            {line.joint.length ? <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{line.joint.join(", ")}</span> : "—"}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span>{t("showing", { shown: rows.length, total: answer?.total ?? rows.length })}</span>
                {answer && rows.length < answer.total ? (
                  <Button size="sm" variant="outline" onClick={() => void load(page + 1)}>{t("loadMore")}</Button>
                ) : null}
              </div>
            </div>
          )}
          {answer && !showNorm ? (
            <p className="text-xs text-muted-foreground" data-testid="mtm-client-visits-norm-note">{answer.normMonth ? t("normNone") : t("normNotMonth")}</p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

function TextSelect({ label, all, value, onChange, options, testId }: {
  label: string; all: string; value: string; onChange: (value: string) => void; options: string[]; testId: string
}) {
  if (options.length === 0 && !value) return null
  return (
    <label className="inline-flex items-center gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}
        className="h-9 min-w-36 max-w-60 rounded-md border border-border bg-background px-2 text-sm">
        <option value="">{all}</option>
        {value && !options.includes(value) ? <option value={value}>{value}</option> : null}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  )
}
