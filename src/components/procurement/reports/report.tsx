"use client"

/**
 * «Təchizat hesabatları» (the owner's mock-up docs/mockups/procurement-reports): one sentence and the files, what deserves a look,
 * who delivers on time — a square for every order, — what a sale left, the months, and the orders on their shelves. What is on which
 * shelf and who is late often is decided by src/lib/procurement/reports-view.ts.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, ChevronRight, FileDown, Loader2, RotateCw } from "lucide-react"
import { BLOCK, Badge, Block, Pill, Tag, Tile } from "@/components/erp/work-parts"
import { HelpButton } from "@/components/help/help-button"
import { HERO, LIGHT, QUIET, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatDate } from "@/lib/format-date"
import type { ProcurementReport } from "@/lib/procurement/reports"
import { SHELVES, costs, lateBy, lookAt, moneyOf, monthOf, monthsOf, shelfOf, suppliersOf, thinnest, type Money, type ReportDeal, type ReportOrder, type Shelf, type SupplierLine } from "@/lib/procurement/reports-view"
import { cn } from "@/lib/utils"

const DAYS = [30, 90, 180, 365] as const
type Days = (typeof DAYS)[number]
interface Period { days: Days | null; from: string; to: string }
const lastDays = (days: Days): Period => ({ days, from: localDay(-days), to: localDay() })
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/
/** What the server takes too (reportPeriod): from a day to a later one, two years at most. */
const good = (from: string, to: string) => DAY_TEXT.test(from) && DAY_TEXT.test(to) && from <= to && Date.parse(to) - Date.parse(from) <= 730 * 86_400_000
function periodOfAddress(): Period {
  const query = new URLSearchParams(window.location.search), days = DAYS.find((one) => String(one) === query.get("days")), from = query.get("from") ?? "", to = query.get("to") ?? ""
  return days ? lastDays(days) : good(from, to) ? { days: null, from, to } : lastDays(90)
}

/** Rows shown before «show all»: a company may have hundreds. */
const FEW = 6, FEW_DEALS = 3, SQUARES = 12
const MORE = "mt-3.5 min-h-11 w-full rounded-xl"

export function ProcurementReports() {
  const t = useTranslations("procurement.reports")
  const [period, setPeriod] = useState<Period | null>(null), [own, setOwn] = useState<{ from: string; to: string } | null>(null), [data, setData] = useState<ProcurementReport | null>(null), [failed, setFailed] = useState(false), reads = useRef(0)
  useEffect(() => { const first = periodOfAddress(); setPeriod(first); if (!first.days) setOwn({ from: first.from, to: first.to }) }, [])
  const load = useCallback(async () => {
    if (!period) return
    const read = ++reads.current
    try {
      const response = await fetch(`/api/v1/procurement/reports?${new URLSearchParams({ from: period.from, to: period.to })}`)
      if (!response.ok) throw new Error(String(response.status))
      const body = await response.json()
      if (read === reads.current) { setData(body.data); setFailed(false) }
    } catch { if (read === reads.current) { setData(null); setFailed(true) } }
  }, [period])
  useEffect(() => { void load() }, [load])
  const choose = (next: Period) => {
    setPeriod(next); window.history.replaceState(null, "", `${window.location.pathname}?${new URLSearchParams(next.days ? { days: String(next.days) } : { from: next.from, to: next.to })}`)
  }
  const date = (key: "from" | "to", value: string) => { const next = { ...own!, [key]: value }; setOwn(next); if (good(next.from, next.to)) choose({ days: null, ...next }) }
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="procurement-reports">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-extrabold leading-tight">{t("title")}</h1><HelpButton slug="procurement-reports" variant="label" /></div>
      <div className="flex flex-wrap gap-2" data-testid="report-period">
        {DAYS.map((one) => <Pill key={one} on={!own && period?.days === one} onPress={() => { setOwn(null); choose(lastDays(one)) }} testId={`report-days-${one}`}>{t(`days.${one}`)}</Pill>)}
        <Pill on={!!own} onPress={() => period && setOwn({ from: period.from, to: period.to })} testId="report-days-own">{t("days.own")}</Pill>
      </div>
      {own && (
        <div className={cn(BLOCK, "flex flex-wrap items-center gap-x-5 gap-y-3")} data-testid="report-own">
          {(["from", "to"] as const).map((key) => <label key={key} className="flex items-center gap-2.5 font-medium">{t(key)}<Input type="date" value={own[key]} onChange={(event) => date(key, event.target.value)} className="h-11 w-44 rounded-xl" data-testid={`report-${key}`} /></label>)}
          {!good(own.from, own.to) && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">{t("badDates")}</p>}
        </div>
      )}
      {failed ? <div className={cn(BLOCK, "grid justify-items-center gap-3 py-10")} data-testid="report-failed"><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={() => void load()}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div>
        : !data || !period ? <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
        : !data.orders.length ? <div className={cn(BLOCK, "grid justify-items-center gap-2 py-12 text-center")} data-testid="report-empty"><b className="text-lg">{t("empty")}</b><p className="text-muted-foreground">{t("emptyText")}</p><Button asChild variant="outline" className="mt-2 h-11 rounded-xl"><Link href="/procurement/orders">{t("toOrders")}</Link></Button></div>
        : <Report key={`${data.period.from}:${data.period.to}`} data={data} period={period} />}
    </div>
  )
}

function useWords() {
  const locale = useLocale(), { day } = useCardDays()
  const sum = (value: number, currency: string) => sumText(value, currency, locale), sums = (money: Money) => money.map((one) => sum(one.total, one.currency)).join(" + ")
  const number = (value: number) => (locale === "en" ? String(value) : String(value).replace(".", ","))
  const month = (value: string, short = false) => formatDate(new Date(`${value}-15T12:00:00`), locale, short ? { month: "short" } : { month: "long", year: "numeric" })
  return { locale, day, sum, sums, number, month }
}

function Report({ data, period }: { data: ProcurementReport; period: Period }) {
  const t = useTranslations("procurement.reports"), { locale, day, sums, number } = useWords(), money = moneyOf(data.orders), currency = money[0]?.currency ?? data.orders[0].currency, k = data.kpis
  const [open, setOpen] = useState<string | null>(null), [month, setMonth] = useState<string | null>(null)
  const file = (format: "xlsx" | "pdf") => `/api/v1/procurement/reports/export?${new URLSearchParams({ from: period.from, to: period.to, format, lang: locale === "ru" || locale === "en" ? locale : "az" })}`
  const months = monthsOf(period.from, period.to), figures = [["orders", String(k.orders)], ["onTime", k.onTimePct === null ? "—" : `${Math.round(k.onTimePct)}%`], ["delay", k.averageDelayDays === null ? "—" : t("daysText", { n: number(k.averageDelayDays) })], ["approval", k.averageApprovalHours === null ? "—" : t("hoursText", { n: number(k.averageApprovalHours) })]] as const
  return (
    <>
      <section className={HERO} data-testid="report-hero">
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,350px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2">
            <p className="text-[#dcc9ba]">{day(period.from)} — {day(period.to)}</p>
            <p className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[34px]" data-testid="report-says">{money.length ? t("spent", { sum: sums(money) }) : t("nothing")}</p>
            <p className="text-[#dcc9ba]" data-testid="report-delivered">{k.judged ? t("delivered", { total: k.judged, onTime: k.onTime }) : t("notJudged")}</p>
            <div className="mt-2 flex flex-wrap gap-2.5"><a href={file("pdf")} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="report-pdf"><FileDown aria-hidden />{t("pdf")}</a><a href={file("xlsx")} className={cn(QUIET, "max-[480px]:w-full")} data-testid="report-xlsx"><FileDown aria-hidden />{t("excel")}</a></div>
          </div>
          <dl className="grid grid-cols-2 content-center gap-x-4 gap-y-3 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
            {figures.map(([key, value]) => <div key={key} data-testid={`figure-${key}`}><dt className="text-sm text-[#dcc9ba]">{t(`fig.${key}`)}</dt><dd className="text-[26px] font-bold leading-tight tabular-nums">{value}</dd></div>)}
          </dl>
        </div>
      </section>
      <LookAt data={data} currency={currency} onSupplier={(id) => { setOpen(id); requestAnimationFrame(() => document.getElementById(`report-supplier-${id}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" })) }} />
      <Suppliers orders={data.orders} currency={currency} open={open} onOpen={setOpen} />
      <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", data.deals.length > 0 && months.length > 1 && "@[860px]:grid-cols-2")}>
        {data.deals.length > 0 && <Deals deals={data.deals} />}
        {months.length > 1 && money.length > 0 && <Months orders={data.orders} months={months} money={money} month={month} onMonth={setMonth} />}
      </div>
      <Orders key={month ?? "all"} orders={data.orders} month={month} onEvery={() => setMonth(null)} />
    </>
  )
}

function LookAt({ data, currency, onSupplier }: { data: ProcurementReport; currency: string; onSupplier: (id: string) => void }) {
  const t = useTranslations("procurement.reports.look"), { sum } = useWords(), { late, supplier, deal } = lookAt(data, currency)
  if (!late && !supplier && !deal) return null
  return (
    <Block title={t("title")} testId="report-look"><div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-3">
      {late && <Tile picture="documents/deadline" href={`/procurement/orders/${late.id}`} name={t("late", { number: late.number, days: late.lateDays })} text={`${late.supplier}, ${sum(late.total, late.currency)}`} testId="look-late" />}
      {supplier && <Tile picture="documents/waiting" onPress={() => onSupplier(supplier.id)} name={t("supplier", { name: supplier.name })} text={t("supplierText", { total: supplier.orders.length, late: supplier.late })} testId="look-supplier" />}
      {deal && <Tile picture="warehouse/cost" href={`/deals/${deal.dealId}`} name={t(deal.margin! < 0 ? "loss" : "deal")} text={`${deal.deal}: ${sum(deal.margin!, deal.currency)}, ${Math.round(deal.marginPct!)}%`} testId="look-deal" />}
    </div></Block>
  )
}

const SQUARE = "grid h-8 min-w-8 place-items-center rounded-[9px] px-1.5 text-sm font-bold tabular-nums"
const GROUND = { inTime: "bg-emerald-600/15 text-emerald-800 dark:text-emerald-300", late: "bg-destructive/12 text-red-700 dark:text-red-300", open: "border-2 border-dashed border-muted-foreground/40" } as const
const kindOf = (order: ReportOrder): keyof typeof GROUND => (lateBy(order) ? "late" : shelfOf(order) === "got" ? "inTime" : "open")
function Square({ kind, days }: { kind: keyof typeof GROUND; days?: number }) { return <span className={cn(SQUARE, GROUND[kind])}>{kind === "inTime" ? <Check className="size-4" /> : kind === "late" ? days : null}</span> }

function Suppliers({ orders, currency, open, onOpen }: { orders: ReportOrder[]; currency: string; open: string | null; onOpen: (id: string | null) => void }) {
  const t = useTranslations("procurement.reports.who"), [sort, setSort] = useState<"sum" | "late">("sum"), [all, setAll] = useState(false), lines = suppliersOf(orders, sort, currency)
  // One chosen from a tile above is shown even when it stands low in the list.
  const shown = all ? lines : lines.filter((line, index) => index < FEW || line.id === open)
  if (!lines.length) return null
  return (
    <Block testId="report-suppliers" title={t("title")} side={<div className="flex flex-wrap gap-2">{(["sum", "late"] as const).map((one) => <Pill key={one} on={sort === one} onPress={() => setSort(one)} testId={`suppliers-${one}`}>{t(one)}</Pill>)}</div>}>
      <p className="-mt-2 mb-1 text-muted-foreground">{t("text")}</p>
      <ul className="divide-y">{shown.map((line) => <SupplierRow key={line.id} line={line} open={open === line.id} onOpen={() => onOpen(open === line.id ? null : line.id)} />)}</ul>
      {!all && lines.length > shown.length && <Button variant="outline" className={MORE} onClick={() => setAll(true)} data-testid="suppliers-all">{t("all", { count: lines.length })}</Button>}
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t pt-3.5 text-sm text-muted-foreground" data-testid="suppliers-legend">{([["inTime", "inTime"], ["late", "lateDays"], ["open", "open"]] as const).map(([kind, word]) => <span key={kind} className="inline-flex items-center gap-2"><span aria-hidden><Square kind={kind} days={3} /></span>{t(word)}</span>)}</div>
    </Block>
  )
}

function SupplierRow({ line, open, onOpen }: { line: SupplierLine; open: boolean; onOpen: () => void }) {
  const t = useTranslations("procurement.reports.who"), { sums } = useWords(), last = line.orders.slice(-SQUARES), count = (kind: keyof typeof GROUND) => line.orders.filter((one) => kindOf(one) === kind).length, earlier = line.orders.length - FEW
  return (
    <li id={`report-supplier-${line.id}`} data-supplier={line.id}>
      <button type="button" aria-expanded={open} onClick={onOpen} data-testid={`supplier-${line.id}`} className="grid w-full grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-xl py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[760px]:grid-cols-[2.75rem_minmax(0,1.2fr)_minmax(0,1.6fr)_auto_1.25rem] @[760px]:gap-x-4 @[760px]:px-1.5">
        <Badge name={line.name} round />
        <span className="min-w-0"><b className="block leading-snug [overflow-wrap:anywhere]">{line.name}</b><span className="text-sm text-muted-foreground">{t("count", { count: line.orders.length })}</span></span>
        <span className="flex flex-wrap items-center gap-1.5 @max-[760px]:col-span-3 @max-[760px]:row-start-2" role="img" aria-label={t("squares", { inTime: count("inTime"), late: count("late"), open: count("open") })}>{line.orders.length > SQUARES && <span className="pr-1 text-sm text-muted-foreground">+{line.orders.length - SQUARES}</span>}{last.map((one) => <Square key={one.id} kind={kindOf(one)} days={lateBy(one)} />)}</span>
        <b className="text-right text-[17px] tabular-nums">{line.money.length ? line.money.map((one) => <span key={one.currency} className="block whitespace-nowrap">{sums([one])}</span>) : "—"}</b>
        <ChevronRight aria-hidden className={cn("size-5 text-muted-foreground transition-transform @max-[760px]:hidden", open && "rotate-90")} />
      </button>
      {open && <div className="grid gap-2 pb-4 @[760px]:pl-[4.1rem]" data-testid={`supplier-orders-${line.id}`}>
        {line.orders.slice(-FEW).reverse().map((one) => <OrderTile key={one.id} order={one} own />)}
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1"><Link href={`/procurement/suppliers/${line.id}`} className="inline-flex min-h-11 items-center gap-1 font-semibold text-orange-800 underline-offset-4 hover:underline dark:text-orange-300">{t("card")}<ChevronRight className="size-4" aria-hidden /></Link>{earlier > 0 && <span className="text-sm text-muted-foreground">{t("earlier", { count: earlier })}</span>}</span>
      </div>}
    </li>
  )
}

function OrderTile({ order, own = false }: { order: ReportOrder; /** Under its supplier: the day instead of the name. */ own?: boolean }) {
  const { day, sum } = useWords(), made = day(order.createdAt)
  return (
    <Link href={`/procurement/orders/${order.id}`} data-testid={`order-${order.id}`} className={cn("flex items-start justify-between gap-3 rounded-2xl border p-3.5 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", order.late && "border-destructive/50")}>
      <span className="min-w-0"><b className="block leading-snug [overflow-wrap:anywhere]">{own ? made : order.supplier}</b><span className="block text-sm text-muted-foreground">{own ? order.number : `${order.number} · ${made}`}</span></span>
      <span className="grid shrink-0 justify-items-end gap-1.5"><b className="tabular-nums">{sum(order.total, order.currency)}</b><OrderTag order={order} /></span>
    </Link>
  )
}

function OrderTag({ order }: { order: ReportOrder }) {
  const t = useTranslations("procurement.reports.tag"), ts = useTranslations("procurement.common.orderStatus"), { day } = useWords(), shelf = shelfOf(order)
  if (shelf === "late") return <Tag tone="bad">{t("now", { days: order.lateDays })}</Tag>
  if (shelf === "got") return order.delayDays ? <Tag tone="bad">{t("came", { days: order.delayDays })}</Tag> : <Tag tone="good">{order.delayDays === 0 ? t("inTime") : ts("received")}</Tag>
  return shelf === "way" && order.expectedDeliveryAt ? <Tag>{t("due", { day: day(order.expectedDeliveryAt) })}</Tag> : <Tag tone={shelf === "wait" ? "hot" : "plain"}>{ts(order.status as "draft")}</Tag>
}

function Deals({ deals }: { deals: ReportDeal[] }) {
  const t = useTranslations("procurement.reports.deal"), [all, setAll] = useState(false), least = thinnest(deals)?.dealId, shown = all ? deals : deals.slice(0, FEW_DEALS)
  return (
    <Block title={t("title")} testId="report-deals"><p className="-mt-2 mb-3 text-muted-foreground">{t("text")}</p>
      <ul className="divide-y">{shown.map((one) => <li key={one.dealId} className="py-3 first:pt-0 last:pb-0"><DealRow deal={one} least={one.dealId === least} /></li>)}</ul>
      {!all && deals.length > shown.length && <Button variant="outline" className={MORE} onClick={() => setAll(true)} data-testid="deals-all">{t("all", { count: deals.length })}</Button>}
    </Block>
  )
}

function DealRow({ deal, least }: { deal: ReportDeal; least: boolean }) {
  const t = useTranslations("procurement.reports.deal"), { sum } = useWords(), money = (value: number) => sum(value, deal.currency), loss = (deal.margin ?? 0) < 0, share = deal.marginPct === null ? 0 : Math.min(100, Math.max(0, deal.marginPct))
  return (
    <Link href={`/deals/${deal.dealId}`} data-testid={`deal-${deal.dealId}`} className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="flex items-baseline justify-between gap-3"><b className="underline-offset-4 hover:underline [overflow-wrap:anywhere]">{deal.deal}</b>{deal.marginPct !== null && <b className={cn("shrink-0 tabular-nums", loss ? "text-red-700 dark:text-red-300" : least ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>{Math.round(deal.marginPct)}%</b>}</span>
      {deal.marginPct !== null && <span className="my-2 flex h-9 overflow-hidden rounded-[10px] text-sm font-bold tabular-nums">
        <span className={cn("flex items-center overflow-hidden whitespace-nowrap px-3", loss ? "bg-destructive/15 text-red-800 dark:text-red-200" : "bg-muted")} style={{ width: `${100 - share}%` }}>{t("goods", { sum: money(deal.cost!) })}</span>
        {share > 0 && <span className={cn("flex items-center overflow-hidden whitespace-nowrap", least ? "bg-amber-400 text-amber-950" : "bg-emerald-700 text-white", share >= 25 && "px-3")} style={{ width: `${share}%` }}>{share >= 25 && money(deal.margin!)}</span>}
      </span>}
      <span className="block text-sm text-muted-foreground">{deal.otherCurrency ? t("other") : deal.marginPct === null ? t("noPrice", { cost: money(deal.cost ?? 0) }) : t(loss ? "loss" : "left", { revenue: money(deal.revenue), left: money(Math.abs(deal.margin!)) })}</span>
    </Link>
  )
}

function Months({ orders, months, money, month, onMonth }: { orders: ReportOrder[]; months: string[]; money: Money; month: string | null; onMonth: (month: string | null) => void }) {
  const t = useTranslations("procurement.reports.month"), { sum, month: name } = useWords(), [currency, setCurrency] = useState(money[0].currency), at = new Map<string, number>()
  for (const order of orders) if (costs(order) && order.currency === currency) at.set(monthOf(order.createdAt), (at.get(monthOf(order.createdAt)) ?? 0) + order.total)
  const top = Math.max(...at.values(), 0.01), of = (one: string) => at.get(one) ?? 0
  return (
    <Block title={t("title")} testId="report-months" className="flex flex-col" side={money.length > 1 && <div className="flex gap-2">{money.map((one) => <Pill key={one.currency} on={currency === one.currency} onPress={() => setCurrency(one.currency)} testId={`months-${one.currency}`}>{one.currency}</Pill>)}</div>}>
      <p className="-mt-2 mb-3 text-muted-foreground">{t("text")}</p>
      <div className={cn("mt-auto flex h-48 items-end", months.length > 12 ? "gap-0.5" : "gap-1.5 @[620px]:gap-2.5")}>{months.map((one) => (
        <button key={one} type="button" aria-pressed={month === one} aria-label={`${name(one)}: ${sum(of(one), currency)}`} title={sum(of(one), currency)} onClick={() => onMonth(month === one ? null : one)} data-testid={`month-${one}`} className="group flex h-full min-w-0 flex-1 flex-col justify-end gap-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className={cn("block w-full rounded-t-lg transition-colors", month === one ? "bg-primary" : "bg-primary/40 group-hover:bg-primary/60")} style={{ height: `${of(one) ? Math.max(3, (of(one) / top) * 86) : 1}%` }} />
          <span className={cn("truncate text-center text-xs", month === one ? "font-bold" : "text-muted-foreground")}>{name(one, true)}</span>
        </button>
      ))}</div>
      {month && <p className="mt-3" data-testid="month-sum"><span className="text-muted-foreground">{name(month)}:</span> <b className="tabular-nums">{sum(of(month), currency)}</b></p>}
    </Block>
  )
}

function Orders({ orders, month, onEvery }: { orders: ReportOrder[]; month: string | null; onEvery: () => void }) {
  const t = useTranslations("procurement.reports.list"), { month: name } = useWords(), [shelf, setShelf] = useState<Shelf | "all">("all"), [all, setAll] = useState(false)
  const here = month ? orders.filter((one) => monthOf(one.createdAt) === month) : orders, rows = here.filter((one) => shelf === "all" || shelfOf(one) === shelf).sort((a, b) => Number(b.late) - Number(a.late) || b.createdAt.localeCompare(a.createdAt)), shown = all ? rows : rows.slice(0, FEW)
  const pick = (next: Shelf | "all") => { setShelf(next); setAll(false) }
  return (
    <Block title={month ? t("of", { month: name(month) }) : t("title")} side={month && <Pill on={false} onPress={onEvery} testId="orders-every">{t("every")}</Pill>} testId="report-orders">
      <div className="flex flex-wrap gap-2">{(["all", ...SHELVES] as const).map((one) => { const count = one === "all" ? here.length : here.filter((row) => shelfOf(row) === one).length; return one === "all" || count > 0 ? <Pill key={one} on={shelf === one} onPress={() => pick(one)} testId={`shelf-${one}`}>{t(one)} <b className="ml-1 tabular-nums">{count}</b></Pill> : null })}</div>
      {shown.length ? <ul className="mt-3.5 grid grid-cols-[minmax(0,1fr)] gap-2.5 @[620px]:grid-cols-2 @[1000px]:grid-cols-3">{shown.map((one) => <li key={one.id} className="[&>a]:h-full"><OrderTile order={one} /></li>)}</ul> : <p className="py-6 text-center text-muted-foreground">—</p>}
      {rows.length > FEW && <Button variant="outline" className={MORE} onClick={() => setAll(!all)} data-testid="orders-all">{all ? t("less") : t("more", { count: rows.length })}</Button>}
    </Block>
  )
}
