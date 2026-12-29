"use client"

/**
 * «Panel» of «Склад» (the owner's mock-ups docs/mockups/warehouse and docs/mockups/erp-ux, «Давай»): what is there and
 * what moved, one tile a job, what waits for the person, the week, the latest documents. Every figure is of the books;
 * what is rarer — the other documents, the reports, the directories — stands below, each once. A new screen of the
 * warehouse gets its place here.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, Search } from "lucide-react"
import { DocumentRow } from "@/components/erp/documents-feed"
import { FirstSteps } from "@/components/erp/first-steps"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, Block, BLOCK, Picture, Pill, PlacesBar, PlacesLegend, Tag, Tile, useDays, useDocumentSaying } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { BOOK_PAGES, type DocumentKind } from "@/lib/erp/documents"
import { movesByDay, plainQuantity, weekOf, type DocumentGlance, type StockGlance, type WarehouseSummary } from "@/lib/erp/warehouse-work"
import { useMayWriteKind } from "@/components/erp/use-may-write"
import { cn } from "@/lib/utils"

/** The jobs of every day. A tile opens the job itself for who may do it, and its list for who only reads. */
export const WAREHOUSE_WALL = [
  ["receive", "/warehouse/receipts"], ["eqaime", "/warehouse/eqaime"], ["sale", "/warehouse/sales"], ["transfer", "/warehouse/transfers"],
  ["count", "/warehouse/stocktakings"], ["stock", "/warehouse/reports/stock"], ["own", "/warehouse/requisitions"], ["writeoff", "/warehouse/write-offs"],
] as const
const OPENS_NEW: Partial<Record<string, DocumentKind>> = { receive: "receipt", sale: "sale", transfer: "transfer", count: "stocktaking", own: "requisition", writeoff: "writeoff" }
/** Rarer jobs, with their drawings. */
export const WAREHOUSE_MORE = [
  ["low", "/warehouse/supply"], ["price", "/warehouse/prices"], ["label", "/warehouse/labels"], ["reserve", "/warehouse/reserved"], ["reversal", "/warehouse/returns"], ["surplus", "/warehouse/surpluses"], ["opening", "/warehouse/opening-stock"], ["turnover", "/warehouse/reports/turnover"], ["negative", "/warehouse/reports/negative"],
  ["cost", "/warehouse/reports/movement"], ["chart", "/warehouse/reports/check"],
] as const
/** A company that produces receives from its workshop every day (card 047a): the job takes the place of the write-off, which goes to the rarer ones. */
export const WAREHOUSE_MAKING = ["production", "/warehouse/production"] as const
function useTiles() {
  const making = useOrgModules().has("manufacturing")
  return { wall: making ? WAREHOUSE_WALL.map((one) => (one[0] === "writeoff" ? WAREHOUSE_MAKING : one)) : WAREHOUSE_WALL, more: making ? [...WAREHOUSE_WALL.filter((one) => one[0] === "writeoff"), ...WAREHOUSE_MORE] : WAREHOUSE_MORE }
}
/** The directories and the settings, by the name the menu gives them. */
export const WAREHOUSE_DIRECTORIES = [
  ["warehouseCounterparties", "/warehouse/counterparties"], ["warehouseNomenclature", "/warehouse/nomenclature"], ["warehouseWarehouses", "/warehouse/warehouses"],
  ["warehouseUnits", "/warehouse/units"], ["warehouseNomenclatureGroups", "/warehouse/nomenclature-groups"], ["warehouseFileLoad", "/warehouse/file-load"],
  ["warehouseOtherIncomeExpenses", "/warehouse/other-income-expenses"], ["warehouseCostItems", "/warehouse/cost-items"], ["warehousePosting", "/warehouse/posting"],
] as const

export function WarehousePanel() {
  const t = useTranslations("erpWork.panel")
  const problemText = useErpProblem()
  const [data, setData] = useState<WarehouseSummary | null>(null)
  const [failed, setFailed] = useState("")
  const [place, setPlace] = useState<string | null>(null)
  const [day, setDay] = useState<string | null>(null)
  const guide = useScreenGuide("panel")
  const { wall } = useTiles()
  const mayWriteKind = useMayWriteKind()
  /** A job opens for whoever may do it; its list — for whoever reads (lib/erp/access.ts). */
  const opensNew = (tile: string) => { const kind = OPENS_NEW[tile]; return Boolean(kind && data?.mayWrite && mayWriteKind(kind)) }
  useEffect(() => {
    let live = true
    warehouseRequest<WarehouseSummary>("/summary").then((answer) => { if (live) setData(answer) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText])
  const week = useMemo(() => (data ? movesByDay(weekOf(data.today), data.days, place) : []), [data, place])
  const several = (data?.warehouses.length ?? 0) > 1
  /** The first day: nothing to count, nothing that waits — the figures would all be zeros. */
  const empty = Boolean(data?.start && data.mayWrite && mayWriteKind("receipt") && !data.items && !data.drafts.count)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="warehouse-panel">
      <section className={cn(BLOCK, "grid items-start gap-x-6 gap-y-4 @[56rem]:grid-cols-2")}>
        <div className="flex items-center gap-4">
          <Picture name="warehouse" from="modules" size="lg" />
          <div className="min-w-0">
            <h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1>
            <p className="text-muted-foreground">{t("hint")}</p>
            <GuideButton guide={guide} />
          </div>
        </div>
        <StockSearch warehouses={data?.warehouses ?? []} mayWrite={data?.mayWrite === true} />
        {several && (
          <div className="flex flex-wrap gap-2 @[56rem]:col-span-2" role="group" aria-label={t("place")} data-testid="panel-places">
            <Pill on={place === null} onPress={() => setPlace(null)}>{t("everywhere")}</Pill>
            {data!.warehouses.map((one) => <Pill key={one.id} on={place === one.id} onPress={() => setPlace(one.id)} testId={`place-${one.id}`}>{one.name}</Pill>)}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="panel-failed">{failed}</p>}
      {data?.start && data.mayWrite && mayWriteKind("receipt") && <FirstSteps start={data.start} />}
      {data && !empty && <Figures data={data} week={week} place={place} />}
      <section className={BLOCK} aria-label={t("jobs")}>
        <div className="grid grid-cols-2 gap-2.5 @[56rem]:grid-cols-4" data-testid="warehouse-wall">
          {wall.map(([tile, href]) => <Tile key={tile} picture={tile} name={t(`tiles.${tile}.name`)} text={t(`tiles.${tile}.text`)} href={opensNew(tile) ? `${href}/new` : href} testId={`panel-${tile}`} stacked />)}
        </div>
      </section>
      {!data && !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>}
      {data && !empty && (
        <div className="grid gap-4 @[62rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Waiting data={data} />
          <Week week={week} today={data.today} chosen={day} onChoose={setDay} />
        </div>
      )}
      {data && !empty && <Latest data={data} place={place} day={day} />}
      <Rest />
    </div>
  )
}

const Spark = ({ values }: { values: readonly number[] }) => {
  const top = Math.max(1, ...values)
  return (
    <span className="flex h-9 items-end gap-1" aria-hidden>
      {values.map((value, index) => <span key={index} className={cn("flex-1 rounded-t-[4px] rounded-b-[2px]", index === values.length - 1 ? "bg-primary" : "bg-foreground/15")} style={{ height: `${10 + (value / top) * 90}%` }} />)}
    </span>
  )
}
/** The figures: goods there, documents in and out of the week, the e-qaimə of the month's sales. */
function Figures({ data, week, place }: { data: WarehouseSummary; week: readonly { in: number; out: number }[]; place: string | null }) {
  const t = useTranslations("erpWork.panel.figures")
  const items = place ? data.warehouses.find((one) => one.id === place)?.items ?? 0 : data.items
  const sum = (way: "in" | "out") => week.reduce((all, one) => all + one[way], 0)
  const { missing, late, withNumber } = data.eqaime
  const numbered = Math.max(missing + withNumber, 1)
  const shownPlaces = place ? data.warehouses.filter((one) => one.id === place) : data.warehouses
  const card = (key: string, picture: string, href: string, number: string, text: string, foot: React.ReactNode) => (
    <Link href={href} className={cn(BLOCK, "flex flex-col gap-3 border-2 border-transparent transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:p-3.5")} data-testid={`figure-${key}`}>
      <span className="flex items-center gap-3"><Picture name={picture} size="sm" /><span className="min-w-0"><span className="block text-3xl font-extrabold leading-none tabular-nums">{number}</span><span className="mt-1 block text-balance text-sm leading-snug text-muted-foreground">{text}</span></span></span>
      <span className="mt-auto block">{foot}</span>
    </Link>
  )
  return (
    <div className="grid grid-cols-2 gap-3 @[56rem]:grid-cols-4" data-testid="panel-figures">
      {card("items", "stock", "/warehouse/reports/stock", String(items), t("items", { count: items }), <><PlacesBar places={shownPlaces.slice(0, 5).map((one) => ({ id: one.id, amount: one.items }))} />{shownPlaces.length > 1 && shownPlaces.length < 4 && <span className="mt-1.5 block max-sm:hidden"><PlacesLegend places={shownPlaces.map((one) => ({ id: one.id, name: one.name, text: String(one.items) }))} /></span>}</>)}
      {card("in", "receive", "/warehouse/documents?shelf=in", String(sum("in")), t("in", { count: sum("in") }), <Spark values={week.map((one) => one.in)} />)}
      {card("out", "sale", "/warehouse/documents?shelf=out", String(sum("out")), t("out", { count: sum("out") }), <Spark values={week.map((one) => one.out)} />)}
      {card("eqaime", "eqaime", "/warehouse/documents?shelf=eqaime", String(missing), t(missing ? "eqaime" : "eqaimeNone", { count: missing }), (
        <span className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          {[["bg-emerald-600", withNumber], ["bg-foreground/25", missing - late], ["bg-primary", late]].map(([colour, amount]) => (amount ? <span key={colour} className={cn("block h-full", colour)} style={{ width: `${(Number(amount) / numbered) * 100}%` }} /> : null))}
        </span>
      ))}
    </div>
  )
}

/** «Sizi gözləyir»: what is late or left half-done; each thing looked after stands here also when it is in order. */
/** How many goods have to be ordered today (card 047c). Asked by itself: the panel does not wait for four weeks of movements to be counted. */
function useToOrder() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    warehouseRequest<{ counts: { now: number } }>("/supply?group=now").then((answer) => { if (live) setCount(answer.counts?.now ?? 0) }).catch(() => { /* the panel is whole without it */ })
    return () => { live = false }
  }, [])
  return count
}

/** Goods bought dearer whose price stands still (card 047g): asked by itself, and only of whoever sets prices — anybody else is refused and sees nothing. */
function useDearer() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    warehouseRequest<{ rows: unknown[] }>("/prices/dearer").then((answer) => { if (live) setCount(answer.rows?.length ?? 0) }).catch(() => { /* the panel is whole without it */ })
    return () => { live = false }
  }, [])
  return count
}

function Waiting({ data }: { data: WarehouseSummary }) {
  const t = useTranslations("erpWork.panel.waiting")
  const toOrder = useToOrder()
  const dearer = useDearer()
  const say = useDocumentSaying()
  const { day } = useDays(data.today)
  const { missing, late, lateNames } = data.eqaime
  const row = (key: string, picture: string, name: string, text: string, href: string, action: string, hot = false) => (
    <li key={key} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3.5 rounded-2xl p-3 max-sm:grid-cols-[2.75rem_minmax(0,1fr)]", hot ? "bg-primary/8" : "bg-muted/60")} data-testid={`waiting-${key}`}>
      <Picture name={picture} size="sm" />
      <span className="min-w-0"><b className="block break-words leading-snug">{name}</b>{text && <span className="block text-sm leading-snug text-muted-foreground">{text}</span>}</span>
      <Button asChild variant={hot ? "default" : "outline"} className="min-h-10 max-sm:col-span-full"><Link href={href}>{action}</Link></Button>
    </li>
  )
  const fine = (key: string, picture: string, name: string) => (
    <li key={key} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3.5 rounded-2xl bg-muted/60 p-3" data-testid={`fine-${key}`}>
      <Picture name={picture} size="sm" /><span className="font-semibold leading-snug text-muted-foreground">{name}</span>
      <span className="grid size-8 place-items-center rounded-full bg-emerald-600/12 text-emerald-700 dark:text-emerald-300"><Check className="size-4.5" aria-label={t("fine")} /></span>
    </li>
  )
  const mayReceive = useMayWriteKind()("receipt")
  const incoming = mayReceive ? data.incoming ?? 0 : 0
  const count = (missing ? 1 : 0) + data.drafts.count + (data.negative ? 1 : 0) + (incoming ? 1 : 0) + (toOrder ? 1 : 0) + (dearer ? 1 : 0)
  const draftName = (one: DocumentGlance) => (one.kind === "stocktaking" ? t("count", { place: one.warehouseName }) : t("draft", { said: say(one) }))
  return (
    <Block title={t("title")} side={count > 0 ? <Tag tone="hot">{t("jobs", { count })}</Tag> : <Tag tone="good" testId="waiting-none">{t("nothing")}</Tag>} testId="panel-waiting">
      <ul className="grid gap-2">
        {incoming > 0 && row("incoming", "receive", t("incoming", { count: incoming }), t("incomingText"), "/warehouse/eqaime", t("receive"), true)}
        {toOrder > 0 && row("supply", "low", t("supply", { count: toOrder }), t("supplyText"), "/warehouse/supply", t("supplyLook"))}
        {dearer > 0 && row("prices", "price", t("prices", { count: dearer }), t("pricesText"), "/warehouse/prices/rise", t("supplyLook"))}
        {late > 0 && row("eqaime", "eqaime", t("eqaime", { count: late }), lateNames.join(", "), "/warehouse/documents?shelf=eqaime", t("writeNumber"), true)}
        {late === 0 && missing > 0 && row("eqaime", "eqaime", t("eqaimeToday", { count: missing }), t("eqaimeTodayText"), "/warehouse/documents?shelf=eqaime", t("writeNumber"))}
        {data.negative > 0 && row("negative", "negative", t("negative", { count: data.negative }), t("negativeText"), "/warehouse/reports/negative", t("look"))}
        {data.drafts.first.map((one) => row(`draft-${one.id}`, one.kind === "stocktaking" ? "count" : "draft", draftName(one), t("draftText", { day: day(one.date) }), `${BOOK_PAGES[one.kind]}/${one.id}`, t("continue")))}
        {missing === 0 && fine("eqaime", "eqaime", t("eqaimeFine"))}
        {data.negative === 0 && fine("negative", "stock", t("negativeFine"))}
        {data.drafts.count === 0 && fine("drafts", "draft", t("draftsFine"))}
      </ul>
      {data.drafts.count > data.drafts.first.length && <Button asChild variant="ghost" className="mt-2 min-h-10 text-orange-800 dark:text-orange-300"><Link href="/warehouse/documents?shelf=draft">{t("allDrafts", { count: data.drafts.count })}</Link></Button>}
    </Block>
  )
}

function Week({ week, today, chosen, onChoose }: { week: readonly { day: string; in: number; out: number }[]; today: string; chosen: string | null; onChoose: (day: string | null) => void }) {
  const t = useTranslations("erpWork.panel.week")
  const { day: dayText } = useDays(today)
  const top = Math.max(1, ...week.flatMap((one) => [one.in, one.out]))
  const legend = (colour: string, text: string) => <span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-[3px]", colour)} aria-hidden />{text}</span>
  return (
    <Block title={t("title")} side={<span className="flex gap-4 text-sm text-muted-foreground">{legend("bg-emerald-600", t("in"))}{legend("bg-primary", t("out"))}</span>} className="flex flex-col" testId="panel-week">
      <div className="grid min-h-44 flex-1 grid-cols-7 gap-1.5 sm:gap-2">
        {week.map((one) => (
          <button key={one.day} type="button" aria-pressed={chosen === one.day} onClick={() => onChoose(chosen === one.day ? null : one.day)} title={t("day", { day: dayText(one.day), came: one.in, went: one.out })} data-testid={`day-${one.day}`}
            className={cn("grid grid-rows-[1fr_auto] justify-items-center gap-1.5 rounded-2xl border-2 border-transparent bg-muted/60 px-1 pb-1.5 pt-2 hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === one.day && "border-primary bg-primary/8 hover:border-primary")}>
            <span className="flex h-full w-full items-end justify-center gap-1" aria-hidden>
              <span className="w-2.5 rounded-t-[5px] rounded-b-[2px] bg-emerald-600 sm:w-3" style={{ height: `${4 + (one.in / top) * 96}%` }} />
              <span className="w-2.5 rounded-t-[5px] rounded-b-[2px] bg-primary sm:w-3" style={{ height: `${4 + (one.out / top) * 96}%` }} />
            </span>
            {/* On a phone the word does not fit under its bars: today is its number on the orange. */}
            <span className={cn("text-xs font-semibold tabular-nums text-muted-foreground", one.day === today && "max-sm:rounded-full max-sm:bg-primary max-sm:px-1.5 max-sm:text-primary-foreground")}>
              {one.day === today ? <><span className="max-sm:hidden">{t("today")}</span><span className="sm:hidden">{Number(one.day.slice(8))}</span></> : Number(one.day.slice(8))}
            </span>
            <span className="sr-only">{t("day", { day: dayText(one.day), came: one.in, went: one.out })}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{t("hint")}</p>
    </Block>
  )
}

/** The latest documents; a day of the week or a warehouse narrows them. */
function Latest({ data, place, day }: { data: WarehouseSummary; place: string | null; day: string | null }) {
  const t = useTranslations("erpWork.panel.latest")
  const { day: dayText } = useDays(data.today)
  const [found, setFound] = useState<{ key: string; documents: DocumentGlance[] } | null>(null)
  const key = `${place ?? ""}|${day ?? ""}`
  useEffect(() => {
    if (!place && !day) return
    let live = true
    const query = new URLSearchParams({ ...(place ? { warehouse: place } : {}), ...(day ? { day } : {}) })
    warehouseRequest<{ documents: DocumentGlance[] }>(`/documents?${query.toString()}`).then((answer) => { if (live) setFound({ key, documents: answer.documents }) }).catch(() => { if (live) setFound({ key, documents: [] }) })
    return () => { live = false }
  }, [day, key, place])
  const documents = !place && !day ? data.recent : found?.key === key ? found.documents.slice(0, day ? 30 : 6) : null
  return (
    <Block title={day ? t("ofDay", { day: dayText(day) }) : t("title")} side={<Button asChild variant="ghost" className="min-h-10 text-orange-800 dark:text-orange-300"><Link href={day ? `/warehouse/documents?day=${day}` : "/warehouse/documents"}>{t("all")}</Link></Button>} testId="panel-latest">
      {!documents ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("title")} />
        : documents.length ? <div>{documents.map((one) => <DocumentRow key={one.id} one={one} today={data.today} />)}</div>
          : <p className="py-3 text-muted-foreground" data-testid="latest-none">{t(day ? "noneOfDay" : "none")}</p>}
    </Block>
  )
}

/** «Mal axtar»: where the item is and how much, without leaving the panel. */
function StockSearch({ warehouses, mayWrite }: { warehouses: readonly { id: string; name: string }[]; mayWrite: boolean }) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.panel.search")
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<{ query: string; items: StockGlance[] } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const words = query.trim()
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    const asked = text.trim()
    if (!asked) return
    timer.current = setTimeout(() => {
      warehouseRequest<{ items: StockGlance[] }>(`/stock?search=${encodeURIComponent(asked)}`).then((answer) => setFound({ query: asked, items: answer.items })).catch(() => setFound({ query: asked, items: [] }))
    }, 250)
  }
  const items = words && found?.query === words ? found.items : null
  const nameOf = (id: string) => warehouses.find((one) => one.id === id)?.name ?? ""
  return (
    <div className="min-w-0">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={query} onChange={(event) => search(event.target.value)} placeholder={t("placeholder")} aria-label={t("placeholder")} className="h-13 rounded-2xl pl-12 text-base" data-testid="panel-search" autoComplete="off" />
      </div>
      {items && (
        <ul className="mt-2.5 grid gap-2" data-testid="panel-found">
          {items.map((item) => {
            // In the order of the warehouses, so a colour means the same place in every bar.
            const places = warehouses.map((one) => ({ id: one.id, name: one.name, quantity: item.places.find((place) => place.warehouseId === one.id)?.quantity ?? "0" }))
            const there = places.filter((one) => /[1-9]/.test(one.quantity))
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-muted/60 p-2.5" data-found={item.id}>
                <Badge name={item.name} size="sm" />
                <span className="min-w-40 flex-1">
                  <Link href={`/warehouse/nomenclature/${item.id}`} className="block break-words font-bold leading-snug hover:underline">{item.name}</Link>
                  {there.length ? <><span className="my-1.5 block"><PlacesBar places={places.map((one) => ({ id: one.id, amount: Number(one.quantity) }))} /></span><PlacesLegend places={places.map((one) => ({ id: one.id, name: nameOf(one.id), text: `${plainQuantity(one.quantity)} ${item.unit}` }))} /></> : <span className="block text-sm text-muted-foreground">{t("nowhere")}</span>}
                </span>
                {mayWrite && mayWriteKind(there.length ? "sale" : "receipt") && <Button asChild variant="outline" size="sm" className="min-h-9"><Link href={`/warehouse/${there.length ? "sales" : "receipts"}/new?item=${item.id}`}>{t(there.length ? "sell" : "receive")}</Link></Button>}
              </li>
            )
          })}
          {!items.length && <li className="px-1 text-muted-foreground" data-testid="panel-found-none">{t("nothing", { query: words })}</li>}
        </ul>
      )}
    </div>
  )
}

/** What is not needed every day: the other jobs, the directories and the settings. */
function Rest() {
  const t = useTranslations("erpWork.panel")
  const menu = useTranslations("nav")
  const { more } = useTiles()
  const [open, setOpen] = useState(false)
  return (
    <section className={BLOCK} aria-label={t("rest")}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((before) => !before)} className="flex min-h-10 w-full items-center justify-between gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="panel-rest">
        <span><span className="block text-lg font-bold leading-tight">{t("rest")}</span><span className="block text-sm text-muted-foreground">{t("restText")}</span></span>
        <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <div hidden={!open} className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-2.5 @[56rem]:grid-cols-3">
          {more.map(([tile, href]) => <Tile key={tile} picture={tile} name={t(`tiles.${tile}.name`)} text={t(`tiles.${tile}.text`)} href={href} testId={`panel-${tile}`} stacked />)}
        </div>
        {/* The names are the program's; what each is for is said in plain words beside it. */}
        <div className="grid gap-2 @[34rem]:grid-cols-3" data-testid="warehouse-directories">
          {WAREHOUSE_DIRECTORIES.map(([key, href]) => <Link key={href} href={href} className="rounded-2xl border p-3 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><b className="block leading-snug">{menu(key)}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t(`directories.${key}`)}</span></Link>)}
        </div>
      </div>
    </section>
  )
}
