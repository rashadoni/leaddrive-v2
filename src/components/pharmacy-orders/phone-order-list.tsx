"use client"

import { ArrowDown, ArrowUp, ArrowUpDown, MessageCircle, Phone, Search, Smartphone, X } from "lucide-react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { cn } from "@/lib/utils"

import { PhoneOrderStatus, formatMoney, formatOrderDate, type PhoneOrderStatusValue } from "./phone-order-format"
import { ManagerNoticeSettings } from "./manager-notice-settings"
import { WhatsAppOrdersSettings } from "@/components/pharmacy-orders/whatsapp-orders-settings"
import { PhoneOrdersViews } from "./phone-orders-views"

type Row = {
  id: string; label: string; status: PhoneOrderStatusValue; createdAt: string; callStartedAt: string
  pharmacyName: string | null; pharmacyIdentification: string; total: string; currency: string
  lineCount: number; notFoundCount: number; source?: string; agentName?: string | null
}
const FILTERS = ["", "pending_review", "confirmed", "rejected"] as const
/** Where the order was given (owner 2026-11-29: one list, and «при желании отделять»; 2026-12-14: the field agents'). */
const SOURCES = ["", "phone", "whatsapp", "agent"] as const
const SOURCE_LOOK = {
  phone: { Icon: Phone, label: "sourcePhone", colour: "bg-sky-50 text-sky-600" },
  whatsapp: { Icon: MessageCircle, label: "sourceWhatsApp", colour: "bg-emerald-50 text-emerald-600" },
  agent: { Icon: Smartphone, label: "sourceAgent", colour: "bg-amber-50 text-amber-700" },
} as const
const sourceOf = (source: string | undefined): keyof typeof SOURCE_LOOK => source === "whatsapp" || source === "agent" ? source : "phone"
/** Columns a click sorts by (owner 2026-12-03: «поиски … также сортировки»); the server sorts, so it holds past 200. */
type SortColumn = "date" | "number" | "pharmacy" | "lines" | "total"
type Sort = { column: SortColumn; direction: "asc" | "desc" }
const NEWEST: Sort = { column: "date", direction: "desc" }
/** A first click on a text column reads A→Z; on a date, a count or a sum — the biggest first. */
const FIRST_DIRECTION: Record<SortColumn, "asc" | "desc"> = { date: "desc", number: "desc", pharmacy: "asc", lines: "desc", total: "desc" }
const SEARCH_PAUSE_MS = 300

/** A mark before the order's number: a call, WhatsApp or an agent in the field. */
function OrderSource({ source, label }: { source: string | undefined; label: string }) {
  const { Icon, colour } = SOURCE_LOOK[sourceOf(source)]
  return (
    <span title={label} aria-label={label} data-testid={`order-source-${sourceOf(source)}`}
      className={cn("mr-2 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle", colour)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </span>
  )
}

export function PhoneOrderList() {
  const t = useTranslations("pharmacyPhoneOrders")
  const locale = useLocale()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("pending_review")
  const [source, setSource] = useState<(typeof SOURCES)[number]>("")
  const [rows, setRows] = useState<Row[] | null>(null)
  const [more, setMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<Sort>(NEWEST)

  // The search goes to the server a moment after the last key, not on every letter.
  useEffect(() => {
    const words = typed.trim()
    if (words === search) return
    const timer = setTimeout(() => setSearch(words), SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [typed, search])

  useEffect(() => {
    let live = true
    const sorted = sort.column !== NEWEST.column || sort.direction !== NEWEST.direction
    const query = new URLSearchParams({ ...(filter ? { status: filter } : {}), ...(source ? { source } : {}),
      ...(search ? { q: search } : {}), ...(sorted ? { sort: sort.column, dir: sort.direction } : {}) }).toString()
    void fetch(`/api/v1/pharmacy-orders${query ? `?${query}` : ""}`, { cache: "no-store" }).then(async response => {
      if (!live) return
      const body = response.ok ? await response.json() : null
      if (!live) return
      setFailed(!response.ok)
      setRows(body?.data ?? [])
      setMore(body?.more === true)
    })
    return () => { live = false }
  }, [filter, source, search, sort])

  const sortBy = (column: SortColumn) => setSort(current => current.column === column
    ? { column, direction: current.direction === "asc" ? "desc" : "asc" }
    : { column, direction: FIRST_DIRECTION[column] })
  const header = (column: SortColumn, label: string, className?: string) => {
    const active = sort.column === column
    const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown
    return (
      <th className={cn("py-2 font-medium", className)}
        aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" data-testid={`orders-sort-${column}`} onClick={() => sortBy(column)} title={t("sortBy")}
          className={cn("inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground", active && "text-foreground")}>
          {label}<Icon className={cn("h-3 w-3", !active && "opacity-40")} aria-hidden />
        </button>
      </th>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-5 sm:px-7">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <PhoneOrdersViews active="orders" />
      <ManagerNoticeSettings />
      <WhatsAppOrdersSettings />
      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2 border-b border-border text-sm">
        <div className="flex gap-5">
          {FILTERS.map(value => (
            <button key={value || "all"} type="button" onClick={() => { if (value !== filter) { setRows(null); setFilter(value) } }}
              className={cn("-mb-px border-b-2 pb-2 font-medium", filter === value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {value ? t(`status.${value}`) : t("filterAll")}
            </button>
          ))}
        </div>
        <div className="mb-2 inline-flex rounded-full border border-border bg-card p-0.5 text-xs" role="group" aria-label={t("sourceFilter")}>
          {SOURCES.map(value => {
            const look = value ? SOURCE_LOOK[value] : null
            return <button key={value || "all"} type="button" data-testid={`orders-source-${value || "all"}`} aria-pressed={source === value}
              onClick={() => { if (value !== source) { setRows(null); setSource(value) } }}
              className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium",
                source === value ? "bg-muted text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {look ? <look.Icon className="h-3.5 w-3.5" aria-hidden /> : null}
              {look ? t(look.label) : t("sourceAll")}
            </button>
          })}
        </div>
      </div>
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input type="search" value={typed} onChange={event => setTyped(event.target.value)} data-testid="orders-search"
          placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")}
          className="h-10 w-full rounded-full border border-border bg-card pl-9 pr-9 text-sm outline-none placeholder:text-muted-foreground focus:border-primary" />
        {typed ? (
          <button type="button" onClick={() => { setTyped(""); setSearch("") }} aria-label={t("searchClear")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>
      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        {rows === null ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("loading")}</p>
          : failed ? <p className="px-4 py-6 text-sm text-red-600">{t("errorGeneric")}</p>
          : rows.length === 0 ? <p className="px-4 py-6 text-sm text-muted-foreground">{search ? t("searchNothing", { query: search }) : t("empty")}</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    {header("number", t("colOrder"), "pl-4")}
                    {header("date", t("colDate"))}
                    {header("pharmacy", t("colPharmacy"))}
                    {header("lines", t("colLines"))}
                    {header("total", t("colTotal"), "text-right")}
                    <th className="py-2 pl-6 font-medium">{t("colStatus")}</th>
                    <th className="py-2 pr-4" />
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {rows.map(row => (
                    <tr key={row.id} className="border-t border-border">
                      <td className="py-2.5 pl-4 font-semibold">
                        <OrderSource source={row.source} label={t(SOURCE_LOOK[sourceOf(row.source)].label)} />
                        <Link href={`/orders/${row.id}`} className="hover:underline">{row.label}</Link>
                        {row.agentName ? <span className="ml-2 font-normal text-muted-foreground">{row.agentName}</span> : null}</td>
                      <td className="whitespace-nowrap py-2.5 text-muted-foreground" title={new Date(row.callStartedAt).toLocaleString(locale)}>
                        {formatOrderDate(row.callStartedAt, locale)}</td>
                      <td className="py-2.5">{row.pharmacyName ?? <span className="text-muted-foreground">{t(`identification.${row.pharmacyIdentification}`)}</span>}</td>
                      <td className="py-2.5">
                        {t("linesShort", { count: row.lineCount })}
                        {row.notFoundCount ? <> · <span className="font-semibold text-amber-600">{t("kpiReview", { count: row.notFoundCount })}</span></> : null}
                      </td>
                      <td className="py-2.5 text-right font-semibold">{formatMoney(row.total, locale)} {row.currency}</td>
                      <td className="py-2.5 pl-6"><PhoneOrderStatus status={row.status} label={t(`status.${row.status}`)} /></td>
                      <td className="py-2.5 pr-4 text-right">
                        <Link href={`/orders/${row.id}`} className="inline-flex h-8 items-center rounded-full border border-border bg-card px-4 text-xs font-medium hover:bg-muted/50">{t("open")}</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {more ? <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground" data-testid="orders-more">{t("listMore")}</p> : null}
            </div>
          )}
      </section>
    </div>
  )
}
