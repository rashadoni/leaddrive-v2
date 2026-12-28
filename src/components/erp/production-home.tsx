"use client"

/**
 * «Из цеха на склад» (ERP card 047a, rule B-499a; the owner's pictures docs/mockups/erp-production): what the workshop has ready and what is short for the
 * rest, what came this month, the last reports. «Cədvəl» is the program's list of the document.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Plus } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { some, StockBar, withUnit } from "@/components/erp/production-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { shortNumber } from "@/components/erp/vat-month-parts"
import { Badge, Block, BLOCK, LookSwitch, Picture, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { documentDateText, OUTPUT_COST_PAGE, PRODUCTION_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { WorkshopOrder } from "@/lib/erp/production-source"
import type { ProductionGlance, WorkshopHome } from "@/lib/erp/production-store"
import { cn } from "@/lib/utils"

type Home = WorkshopHome & { mayWrite: boolean; sums: boolean }
type Listed = { documents: ProductionGlance[]; more: boolean; mayWrite: boolean; sums: boolean }
export const newProductionPage = (ask: Record<string, string | null | undefined> = {}) => {
  const query = new URLSearchParams(Object.entries(ask).filter((one): one is [string, string] => Boolean(one[1]))).toString()
  return `${PRODUCTION_PAGE}/new${query ? `?${query}` : ""}`
}

const Wait = () => <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="production-failed">{text}</p> : null)

export function ProductionHome({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.production")
  const guide = useScreenGuide("production")
  const [organization] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const [warehouse, setWarehouse] = useState("")
  const problemText = useErpProblem()
  const [home, setHome] = useState<(Home & { of: string }) | null>(null)
  const [list, setList] = useState<(Listed & { of: string }) | null>(null)
  const [failed, setFailed] = useState("")
  const sheet = look === "sheet"
  const address = `/production?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(sheet ? { list: "1" } : warehouse ? { warehouse } : {}) })}`
  useEffect(() => {
    if (!look) return
    let live = true
    const take = look === "sheet" ? warehouseRequest<Listed>(address).then((next) => { if (live) setList({ of: address, ...next }) }) : warehouseRequest<Home>(address).then((next) => { if (live) setHome({ of: address, ...next }) })
    take.then(() => { if (live) setFailed("") }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [address, look, problemText])
  const mayWrite = (sheet ? list : home)?.mayWrite === true
  const place = home?.warehouses.find((one) => one.id === home.warehouseId)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="production-page">
      <Link href="/warehouse" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "space-y-5")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="production" size="lg" />
          <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="text-muted-foreground">{t("titleText")}</p><GuideButton guide={guide} /></div>
          <span className="flex flex-wrap items-center gap-2.5">{filter}{look && <LookSwitch look={look} onChange={setLook} />}</span>
        </div>
        {!sheet && home && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {home.warehouses.length > 1
              ? <label className="flex flex-wrap items-center gap-2 text-muted-foreground">{t("place")}<select value={home.warehouseId ?? ""} onChange={(event) => setWarehouse(event.target.value)} className="h-11 max-w-full rounded-lg border border-input bg-background px-3 font-semibold text-foreground" data-testid="production-warehouse">{home.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
              : <span className="text-muted-foreground">{place ? `${t("place")} ${place.name}` : ""}</span>}
            {mayWrite && <Button asChild variant={home.orders.some((one) => one.status === "ready") ? "outline" : "default"} className="min-h-12 px-6 text-base max-sm:w-full"><Link href={newProductionPage({ organization, warehouse: home.warehouseId })} data-testid="production-without-order"><Plus className="size-5" aria-hidden /> {t("withoutOrder")}</Link></Button>}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {!look || (sheet ? !list : !home) ? !failed && <Wait /> : sheet ? <SheetList data={list!} fresh={list!.of === address} organization={organization} /> : <Simple home={home!} organization={organization} fresh={home!.of === address} />}
    </div>
  )
}

function Simple({ home, organization, fresh }: { home: Home; organization: string; fresh: boolean }) {
  const t = useTranslations("erpWork.production")
  const [all, setAll] = useState(false)
  const shown = all ? home.orders : home.orders.slice(0, 9)
  return (
    <div className={cn("space-y-4", !fresh && "opacity-60")}>
      <Block title={t("orders.title")} testId="workshop-orders" side={home.orders.length > shown.length && <Button variant="outline" className="min-h-11" onClick={() => setAll(true)} data-testid="orders-all">{t("orders.all", { count: home.orders.length })}</Button>}>
        {!home.orders.length ? <p className="text-muted-foreground" data-testid="orders-none">{t("orders.none")}</p>
          : <ul className={cn("grid gap-3", shown.length > 1 && "@[42rem]:grid-cols-2", shown.length > 2 && "@[66rem]:grid-cols-3")}>{shown.map((one) => <li key={one.id} className="flex"><OrderCard order={one} home={home} organization={organization} /></li>)}</ul>}
      </Block>
      <Month home={home} organization={organization} />
      {home.last.length > 0 && <Block title={t("last.title")} testId="production-last"><ul className="divide-y">{home.last.map((one) => <li key={one.id}><Written one={one} /></li>)}</ul></Block>}
    </div>
  )
}

/** An order of the workshop: what is left of it, whether the warehouse has what it asks for, and the one thing to do. */
function OrderCard({ order, home, organization }: { order: WorkshopOrder; home: Home; organization: string }) {
  const t = useTranslations("erpWork.production.orders")
  const { day } = useDays(home.now.slice(0, 10), true)
  const ready = order.status === "ready"
  const needs = order.needs.slice(0, 4)
  const late = order.due < home.now.slice(0, 10) && !ready
  const href = newProductionPage({ order: order.id, organization, warehouse: home.warehouseId })
  const about = [order.number, order.customerName || t("forStock")].join(" · ")
  const part = some(order.handed)
  return (
    <section className={cn("flex w-full flex-col gap-3.5 rounded-2xl border-2 p-4", ready && !order.short ? "border-primary bg-primary/5" : "border-border")} data-testid={`workshop-order-${order.id}`}>
      <div className="flex items-center gap-3"><Badge name={order.name || "?"} /><div className="min-w-0"><h3 className="break-words text-lg font-extrabold leading-snug">{order.name} × {withUnit(order.left, "")}</h3><p className="break-words text-sm text-muted-foreground">{about}</p></div></div>
      {part && <p className="text-sm text-muted-foreground" data-testid="order-part">{t("part", { handed: withUnit(order.handed, order.unit), ordered: withUnit(order.ordered, order.unit) })}</p>}
      {needs.length > 0 && <ul className="space-y-2">{needs.map((one, index) => {
        const short = one.itemId !== null && toNumber(one.needed) > toNumber(one.stock)
        return (
          <li key={index} className="space-y-1">
            <span className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate" title={one.name}>{one.name}</span><span className={cn("shrink-0 tabular-nums", short ? "font-bold text-red-700 dark:text-red-300" : "text-muted-foreground")}>{one.itemId ? t("need", { needed: withUnit(one.needed, ""), stock: withUnit(one.stock, one.unit) }) : t("unnamed")}</span></span>
            {one.itemId && <StockBar needed={one.needed} stock={one.stock} />}
          </li>
        )
      })}{order.needs.length > needs.length && <li className="text-sm text-muted-foreground">{t("more", { count: order.needs.length - needs.length })}</li>}</ul>}
      <div className="mt-auto flex flex-wrap gap-1.5">
        {ready ? <Tag tone="good">{t("ready")}</Tag> : <Tag>{order.stage ? t("stage", { name: order.stage.name, place: order.stage.place, of: order.stage.of }) : t("planned")}</Tag>}
        {order.short > 0 && <Tag tone="bad" testId="order-short">{t("short", { count: order.short })}</Tag>}
        {late && <Tag tone="hot">{t("late", { day: day(order.due) })}</Tag>}
      </div>
      {home.mayWrite && <Button asChild variant={ready && !order.short ? "default" : "outline"} className={cn("min-h-12 w-full text-base", !(ready && !order.short) && "bg-card")}><Link href={href} data-testid={`order-go-${order.id}`}>{t(order.short ? "seeShort" : ready ? "accept" : "acceptEarly")}</Link></Button>}
    </section>
  )
}
const toNumber = (text: string) => Number(text)

function Month({ home, organization }: { home: Home; organization: string }) {
  const t = useTranslations("erpWork.production.month")
  const modules = useOrgModules()
  const { month } = home
  if (!month.releases) return null
  const tiles: { key: string; picture: [string, "warehouse" | "documents" | "accounting"]; big: string; text: string; href?: string }[] = [
    { key: "made", picture: ["stock", "warehouse"], big: month.quantity === null ? t("releases", { count: month.releases }) : withUnit(month.quantity, month.unit), text: t("made") },
    ...(home.sums ? [{ key: "spent", picture: ["cost", "warehouse"] as [string, "warehouse"], big: manat(month.spent), text: t("spent") }] : []),
    { key: "plan", picture: ["count", "warehouse"], big: t("open"), text: t("openText"), href: home.sums && modules.has("accounting") ? `${OUTPUT_COST_PAGE}?${new URLSearchParams({ month: home.now.slice(0, 7), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) })}` : undefined },
  ]
  return (
    <ul className={cn("grid gap-3", home.sums ? "@[46rem]:grid-cols-3" : "@[46rem]:grid-cols-2")} data-testid="production-month">{tiles.map((one) => (
      <li key={one.key} className={cn(BLOCK, "flex items-center gap-3.5")}><Picture name={one.picture[0]} from={one.picture[1]} /><span className="min-w-0"><b className="block break-words text-xl font-extrabold leading-tight tabular-nums">{one.big}</b><span className="block text-sm leading-snug text-muted-foreground">{one.text}</span>{one.href && <Link href={one.href} className={cn("inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)} data-testid="month-real">{t("real")}</Link>}</span></li>
    ))}</ul>
  )
}

function Written({ one }: { one: ProductionGlance }) {
  const t = useTranslations("erpWork.production.last")
  const words = useTranslations("erpDocuments")
  const { day } = useDays()
  const first = one.products[0]
  return (
    <Link href={`${PRODUCTION_PAGE}/${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`production-${one.id}`}>
      <Badge name={first?.name || "?"} size="sm" />
      <span className="min-w-0 flex-1 basis-52"><b className={cn("block break-words leading-snug", one.state === "marked" && "text-muted-foreground line-through")}>{first ? `${first.name} × ${withUnit(first.quantity, "")}` : t("empty")}{one.products.length > 1 && ` ${t("and", { count: one.products.length - 1 })}`}</b><span className="block text-sm text-muted-foreground">{[day(one.date), one.order ? t("order", { number: one.order.number }) : t("noOrder"), one.warehouseName].filter(Boolean).join(" · ")}</span></span>
      <span className="ml-auto flex items-center gap-3">{one.state !== "posted" && <Tag tone={one.state === "marked" ? "bad" : "plain"}>{words(`states.${one.state}`)}</Tag>}{one.spent !== null && <span className="text-right"><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(one.spent)}</b><span className="block text-sm text-muted-foreground">{t("materials")}</span></span>}</span>
    </Link>
  )
}

/** The program's list (rule B-491): «Tarix», «Nömrə», «Anbar», «Təşkilat», «Şərh». */
function SheetList({ data, fresh, organization }: { data: Listed; fresh: boolean; organization: string }) {
  const s = useTranslations("erpWork.production.sheet")
  const words = useTranslations("erpDocuments")
  const router = useRouter()
  const TH = "px-3 py-2.5"
  return (
    <section className="rounded-xl border bg-card" data-testid="production-sheet-list">
      {data.mayWrite && <div className="flex flex-wrap items-center gap-2 border-b p-3"><Button variant="outline" onClick={() => router.push(newProductionPage({ organization, table: "1" }))} data-testid="sheet-create"><Plus className="size-4" aria-hidden /> {words("commands.create")}</Button></div>}
      <div className={cn("overflow-x-auto", !fresh && "opacity-60")}><table className="w-full text-sm">
        <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground"><th className={TH}>{s("date")}</th><th className={TH}>{s("number")}</th><th className={TH}>{s("product")}</th><th className={TH}>{s("order")}</th><th className={TH}>{s("warehouse")}</th><th className={TH}>{s("organization")}</th>{data.sums && <th className={cn(TH, "text-right")}>{s("spent")}</th>}<th className={TH}>{s("comment")}</th></tr></thead>
        <tbody>{!data.documents.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">{s("nothing")}</td></tr>}
          {data.documents.map((one) => (
            <tr key={one.id} className={cn("border-b last:border-b-0 hover:bg-muted/40", one.state === "marked" && "text-muted-foreground line-through")} data-testid={`sheet-row-${one.id}`}>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{documentDateText(one.date)}</td>
              <td className="whitespace-nowrap px-3 py-2"><Link href={`${PRODUCTION_PAGE}/${one.id}`} className={cn("font-semibold hover:underline", GO)}>{shortNumber(one.number) ? one.number : one.id}</Link>{one.state === "draft" && <> <Tag>{words("states.draft")}</Tag></>}</td>
              <td className="px-3 py-2">{one.products.map((row) => `${row.name} × ${withUnit(row.quantity, row.unit)}`).join(", ")}</td><td className="whitespace-nowrap px-3 py-2">{one.order?.number ?? ""}</td><td className="px-3 py-2">{one.warehouseName}</td><td className="px-3 py-2">{one.legalEntityName}</td>
              {data.sums && <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{one.spent === null ? "" : figure(one.spent)}</td>}<td className="px-3 py-2">{one.comment}</td>
            </tr>
          ))}</tbody>
      </table></div>
      {data.more && <p className="border-t px-3 py-2.5 text-sm text-muted-foreground">{s("most", { count: data.documents.length })}</p>}
    </section>
  )
}
