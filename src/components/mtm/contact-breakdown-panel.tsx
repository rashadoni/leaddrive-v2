"use client"

import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, ChevronUp, MapPin, Stethoscope, Users } from "lucide-react"
import type { ContactBreakdown, ContactBreakdownLine } from "@/lib/mtm/contact-breakdown"

const OPEN_KEY = "ld-mtm-contact-breakdown-open"

/**
 * «Müştərilər» in numbers (owner 2026-12-28): how many clients the list holds
 * by specialty, agent and district, under the filters already chosen. A line
 * is a press — it sets the filter that shows those clients; the chosen one is
 * marked and pressed again takes the filter off.
 */
export function ContactBreakdownPanel({
  query,
  chosen,
  onSpecialty,
  onAgent,
  onArea,
}: {
  /** The list's own query, without page — the numbers move with the filters. */
  query: string
  chosen: { specialties: string[]; agentId: string; area: string }
  onSpecialty: (value: string) => void
  onAgent: (value: string) => void
  onArea: (value: string) => void
}) {
  const t = useTranslations("mtmContactBreakdown")
  const [open, setOpen] = useState(true)
  const [data, setData] = useState<(ContactBreakdown & { areasCapped: boolean }) | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)

  useEffect(() => {
    try {
      if (window.localStorage.getItem(OPEN_KEY) === "0") setOpen(false)
    } catch {}
  }, [])

  useEffect(() => {
    if (!open) return
    const read = ++reads.current
    const timer = setTimeout(() => {
      void fetch(`/api/v1/mtm/contacts?${query}&breakdown=1`, { headers: { Accept: "application/json" } })
        .then((response) => response.json().then((body) => ({ ok: response.ok, body })))
        .then(({ ok, body }) => {
          if (read !== reads.current) return
          if (!ok || !body?.success) throw new Error("failed")
          setFailed(false)
          setData(body.data)
        })
        .catch(() => { if (read === reads.current) setFailed(true) })
    }, 250)
    return () => clearTimeout(timer)
  }, [open, query])

  const toggle = () => {
    setOpen((value) => {
      try { window.localStorage.setItem(OPEN_KEY, value ? "0" : "1") } catch {}
      return !value
    })
  }

  return (
    <section className="rounded-2xl border border-border bg-card" data-testid="mtm-contact-breakdown">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
        <span className="flex flex-wrap items-baseline gap-2">
          <b className="text-base font-semibold">{t("title")}</b>
          {data ? <span className="text-sm text-muted-foreground" data-testid="mtm-contact-breakdown-total">{t("total", { count: data.total })}</span> : null}
        </span>
        <span className="flex items-center gap-1 text-sm font-semibold text-primary">
          {open ? t("hide") : t("show")}
          {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
        </span>
      </button>
      {open ? (
        failed ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">{t("failed")}</p>
        ) : (
          <div className="grid gap-3 px-4 pb-4 md:grid-cols-3">
            <Bars
              icon={Stethoscope}
              title={t("bySpecialty")}
              lines={data?.specialties}
              isChosen={(line) => chosen.specialties.some((value) => value.toLocaleLowerCase("tr") === line.value.toLocaleLowerCase("tr"))}
              onPick={(line) => onSpecialty(line.value)}
              without={data && data.without.specialty > 0 ? t("withoutSpecialty", { count: data.without.specialty }) : null}
              testId="mtm-contact-breakdown-specialty"
            />
            <Bars
              icon={Users}
              title={t("byAgent")}
              lines={data?.agents}
              isChosen={(line) => chosen.agentId === line.value}
              onPick={(line) => onAgent(line.value)}
              without={data && data.without.agent > 0 ? t("withoutAgent", { count: data.without.agent }) : null}
              testId="mtm-contact-breakdown-agent"
            />
            <Bars
              icon={MapPin}
              title={t("byArea")}
              lines={data?.areasCapped ? [] : data?.areas}
              isChosen={(line) => chosen.area === line.value}
              onPick={(line) => onArea(line.value)}
              without={data?.areasCapped ? t("areasCapped") : data && data.without.area > 0 ? t("withoutArea", { count: data.without.area }) : null}
              testId="mtm-contact-breakdown-area"
            />
          </div>
        )
      ) : null}
    </section>
  )
}

function Bars({
  icon: Icon,
  title,
  lines,
  isChosen,
  onPick,
  without,
  testId,
}: {
  icon: typeof Users
  title: string
  lines: ContactBreakdownLine[] | undefined
  isChosen: (line: ContactBreakdownLine) => boolean
  onPick: (line: ContactBreakdownLine) => void
  without: string | null
  testId: string
}) {
  const t = useTranslations("mtmContactBreakdown")
  const most = Math.max(1, ...(lines ?? []).map((line) => line.count))
  return (
    <div className="rounded-xl bg-muted/40 p-3" data-testid={testId}>
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Icon className="h-4 w-4 text-primary" aria-hidden="true" />{title}</h3>
      {!lines ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : null}
      {lines && lines.length === 0 && !without ? <p className="text-xs text-muted-foreground">{t("nothing")}</p> : null}
      <div className="grid gap-1">
        {(lines ?? []).map((line) => {
          const on = isChosen(line)
          return (
            <button
              key={line.value}
              type="button"
              onClick={() => onPick(line)}
              aria-pressed={on}
              title={on ? t("unpick") : t("pick")}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-card ${on ? "bg-card ring-2 ring-primary/30" : ""}`}
            >
              <span className="truncate">{line.label}</span>
              <b className="tabular-nums">{line.count}</b>
              <span className="col-span-2 mt-0.5 h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-primary/70" style={{ width: `${Math.max(4, Math.round((line.count / most) * 100))}%` }} />
              </span>
            </button>
          )
        })}
      </div>
      {without ? <p className="mt-2 text-xs text-muted-foreground">{without}</p> : null}
    </div>
  )
}
