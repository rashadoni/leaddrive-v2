"use client"

/**
 * «Цены» (ERP card 047g, rules B-631, B-632, B-635–B-638; the owner's drawing docs/mockups/erp-prices): the kinds of a sale price, what each item costs by the chosen one,
 * and what stays of it after the goods are paid for. «Cədvəl» is a sheet to type prices into.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { FileText, Loader2, Plus, Search, Settings2 } from "lucide-react"
import { PriceSheet } from "@/components/erp/price-sheet"
import { BackLink, isLoss, kindAddress, PriceBar, priceItemAddress, PRICES_ADDRESS, useFrom, useKindWords } from "@/components/erp/price-parts"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { PRICE_GROUPS, PRICE_LIMITS, RETAIL, type PriceGroup } from "@/lib/erp/prices"
import type { PriceList, PriceRow, Written } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

export type PricesAnswer = PriceList & { seesCost: boolean; mayWrite: boolean; maySet: boolean; guard: boolean }

export function PricesPage() {
  const t = useTranslations("erpWork.prices")
  const locale = useLocale()
  const guide = useScreenGuide("prices")
  const problemText = useErpProblem()
  const words = useKindWords()
  const [look, setLook] = useLook()
  const [kindId, setKindId] = useState<string>(RETAIL)
  const [group, setGroup] = useState<PriceGroup>("all")
  const [search, setSearch] = useState("")
  const [data, setData] = useState<PricesAnswer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [turn, setTurn] = useState(0)
  const [written, setWritten] = useState<Written | null>(null)
  const query = (skip = 0) => `/prices?${new URLSearchParams({ kind: kindId, group, ...(search.trim() ? { search: search.trim() } : {}), ...(skip ? { skip: String(skip) } : {}) })}`
  const address = query()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<PricesAnswer>(address).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, address.includes("search=") ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [address, problemText, turn])
  const again = () => setTurn((now) => now + 1)
  const more = async () => {
    if (!data) return
    setBusy(true)
    try { const next = await warehouseRequest<PricesAnswer>(query(data.rows.length)); setData({ ...next, rows: [...data.rows, ...next.rows] }) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const kind = data?.kinds.find((one) => one.id === data.kindId)
  const dearer = data?.mayWrite && kindId === RETAIL ? data.counts.rose : 0
  // What nobody is told to look at has no pill of its own.
  const groups = PRICE_GROUPS.filter((one) => one === "all" || one === group || ((data?.counts[one] ?? 0) > 0 && (one !== "loss" || data?.seesCost)))
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="prices-page">
      <BackLink href="/warehouse">{t("panel")}</BackLink>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="price" size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="prices-title">{dearer > 0 ? t("title", { count: dearer }) : t("name")}</h1>
          <p className="text-muted-foreground">{t(dearer > 0 ? "titleMeans" : "means")}</p>
          <GuideButton guide={guide} />
        </div>
        {dearer > 0 && <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={`${PRICES_ADDRESS}/rise`} data-testid="prices-rise">{t("look")}</Link></Button>}
        {data?.mayWrite && look && <LookSwitch look={look} onChange={setLook} />}
      </section>
      <GuidePanel guide={guide} />
      {written && data && <WrittenBand written={written} today={data.today} retail={kindId === RETAIL} onClose={() => setWritten(null)} />}
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="prices-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <>
          <div className="grid grid-cols-2 gap-3 @[62rem]:grid-cols-4" role="group" aria-label={t("kinds")} data-testid="price-kinds">
            {data.kinds.map((one) => (
              <button key={one.id} type="button" aria-pressed={kindId === one.id} onClick={() => { setKindId(one.id); setGroup("all") }} data-testid={`price-kind-${one.id}`}
                className={cn(BLOCK, "border-2 text-left leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:p-3", kindId === one.id ? "border-primary bg-primary/10" : "border-transparent hover:border-border")}>
                <b className="block break-words text-lg font-extrabold leading-tight">{words.name(one)}</b>
                <span className={cn("block text-sm font-semibold", GO)}>{words.rule(one)}</span>
                <small className="block text-sm text-muted-foreground">{one.id === RETAIL ? t("retailFor") : t("customers", { count: one.customers })}</small>
              </button>
            ))}
            {data.mayWrite && data.kinds.length <= PRICE_LIMITS.kinds && (
              <Link href={kindAddress("new")} data-testid="price-kind-new" className="flex flex-col justify-center rounded-2xl border-2 border-dashed border-border p-4 leading-snug hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:p-3">
                <b className="flex items-center gap-1.5 text-lg font-extrabold leading-tight"><Plus className="size-5 shrink-0" aria-hidden /> {t("newKind")}</b><span className="text-sm text-muted-foreground">{t("newKindFor")}</span>
              </Link>
            )}
          </div>
          <Ahead data={data} onChanged={again} />
          <section className={BLOCK} data-testid="price-list">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold leading-tight">{kind && t("listOf", { kind: words.name(kind) })}</h2>
              <span className="flex flex-wrap gap-2">
                {data.mayWrite && <Button asChild variant="outline" className="min-h-11"><Link href={`${PRICES_ADDRESS}/change?kind=${encodeURIComponent(kindId)}`} data-testid="prices-change">{t("change")}</Link></Button>}
                {data.mayWrite && <Button asChild variant="outline" className="min-h-11"><Link href={kindAddress(kindId)} data-testid="prices-setup"><Settings2 className="size-4" aria-hidden /> {t("setUp")}</Link></Button>}
                {data.counts.all > data.counts.none && <Button asChild variant="outline" className="min-h-11"><a href={`/api/v1/warehouse/prices/list?${new URLSearchParams({ kind: kindId, lang: locale })}`} target="_blank" rel="noopener" data-testid="prices-pdf"><FileText className="size-4" aria-hidden /> {t("pdf")}</a></Button>}
              </span>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {(data.counts.all > 8 || search) && <span className="relative min-w-56 flex-1"><Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="h-11 rounded-full pl-12 text-base" autoComplete="off" data-testid="prices-search" /></span>}
              {groups.length > 1 && groups.map((one) => <Pill key={one} on={group === one} onPress={() => setGroup(one)} testId={`prices-group-${one}`}>{t(`groups.${one}`)} <b className="tabular-nums">{data.counts[one]}</b></Pill>)}
            </div>
            {!data.rows.length && <p className="py-6 text-muted-foreground" data-testid="prices-none">{t(data.counts.all ? "nothingHere" : "noGoods")}</p>}
            {/* What is typed into the sheet waits there while another name is looked for. */}
            {look === "sheet" && data.mayWrite && kind ? <PriceSheet key={`${kindId}|${turn}`} data={data} kind={kind} onWritten={(next) => { setWritten(next); again() }} />
              : data.rows.length > 0 && <ul className="divide-y" data-testid="price-rows">{data.rows.map((row) => <Row key={row.id} row={row} data={data} />)}</ul>}
            {data.seesCost && data.mode === "in_sum" && data.rows.length > 0 && <p className="mt-3 text-sm text-muted-foreground" data-testid="prices-vat">{t("vatInside")}</p>}
            {data.more && <Button variant="outline" className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => void more()} data-testid="prices-more">{t("more")}</Button>}
          </section>
          {data.maySet && <Guard on={data.guard} onSaved={(guard) => setData({ ...data, guard })} />}
        </>
      )}
    </div>
  )
}

function Row({ row, data }: { row: PriceRow; data: PricesAnswer }) {
  const t = useTranslations("erpWork.prices")
  const { day } = useDays(data.today, true)
  return (
    <li>
      <Link href={priceItemAddress(row.id)} data-testid={`price-${row.id}`} className={cn("-mx-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-xl px-2 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", data.seesCost && "@[52rem]:grid-cols-[auto_minmax(0,1fr)_minmax(0,24rem)_7rem]")}>
        <Badge name={row.name} />
        <span className="min-w-0">
          <b className="block break-words font-bold leading-snug">{row.name}</b>
          <span className="mt-0.5 flex flex-wrap gap-1.5">
            {row.before && row.purchase && <Tag tone="hot" testId="price-rose">{t("rose", { before: figure(row.before), now: figure(row.purchase) })}</Tag>}
            {row.next?.price && <Tag testId="price-next">{t("next", { price: figure(row.next.price), day: day(row.next.from) })}</Tag>}
            {row.own && data.kindId !== RETAIL && data.kinds.find((one) => one.id === data.kindId)?.basis !== "hand" && <Tag testId="price-own">{t("ownPrice")}</Tag>}
            {row.byOffer && <Tag testId="price-offer">{t("byOffer")}</Tag>}
            {isLoss(row.stays) && <Tag tone="bad" testId="price-loss">{t("atLoss")}</Tag>}
          </span>
        </span>
        {data.seesCost && <span className="max-[52rem]:col-span-full max-[52rem]:row-start-2 @max-[52rem]:col-span-full @max-[52rem]:row-start-2"><PriceBar purchase={row.price ? row.purchase : null} stays={row.stays} /></span>}
        <strong className="whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{row.price ? manat(row.price) : <span className="text-base font-semibold text-muted-foreground">{t("noPrice")}</span>}</strong>
      </Link>
    </li>
  )
}

/** Prices written ahead: when, how many, and the way back while they have not begun. */
function Ahead({ data, onChanged }: { data: PricesAnswer; onChanged: () => void }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const since = useFrom(data.today)
  const words = useKindWords()
  const [asking, setAsking] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  if (!data.ahead.length) return null
  const cancel = async (id: string) => {
    setBusy(true)
    try { await warehouseRequest(`/prices/changes/${encodeURIComponent(id)}`, { method: "DELETE" }); toast.success(t("ahead.canceled")); setAsking(""); setFailed(""); onChanged() } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <section className={cn(BLOCK, "py-2 md:py-2")} data-testid="prices-ahead">
      <ul className="divide-y">
        {data.ahead.map((one) => {
          const kind = data.kinds.find((each) => each.id === one.kindId)
          return (
            <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-60"><b>{t("ahead.name", { since: since(one.from), count: one.count })}</b>{kind && data.kinds.length > 1 && <span className="text-muted-foreground"> · {words.name(kind)}</span>}</span>
              {data.mayWrite && (asking === one.id
                ? <span className="flex flex-wrap items-center gap-2"><span className="font-semibold">{t("ahead.ask")}</span><Button variant="outline" className="min-h-10" disabled={busy} onClick={() => void cancel(one.id)} data-testid="ahead-yes">{t("ahead.yes")}</Button><Button variant="ghost" className="min-h-10" onClick={() => setAsking("")}>{t("ahead.no")}</Button></span>
                : <Button variant="outline" className="min-h-10" onClick={() => setAsking(one.id)} data-testid={`ahead-${one.id}`}>{t("ahead.cancel")}</Button>)}
            </li>
          )
        })}
      </ul>
      {failed && <p className="pb-2 text-sm text-destructive" role="alert">{failed}</p>}
    </section>
  )
}

/** What the press did: from which day, and — the retail price is on the shelf — the labels that are old now. */
export function WrittenBand({ written, today, retail, onClose }: { written: Written; today: string; retail: boolean; onClose?: () => void }) {
  const t = useTranslations("erpWork.prices")
  const since = useFrom(today)
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4" role="status" data-testid="prices-written">
      <Picture name={retail && written.now ? "label" : "price"} size="md" />
      <div className="min-w-0 flex-1 basis-60"><b className="block text-lg font-extrabold leading-tight">{written.now ? t("written.now", { count: written.count }) : t("written.later", { count: written.count, since: since(written.from) })}</b>
        <span className="text-muted-foreground">{t(written.now ? (retail ? "written.labels" : "written.sales") : "written.waits")}</span></div>
      {retail && written.now && written.itemIds.length > 0 && <Button asChild className="min-h-11"><Link href={`/warehouse/labels?items=${written.itemIds.slice(0, 100).map(encodeURIComponent).join(",")}`} data-testid="written-labels">{t("written.print")}</Link></Button>}
      {onClose && <Button variant="ghost" className="min-h-11" onClick={onClose} data-testid="written-close">{t("written.close")}</Button>}
    </section>
  )
}

/** «Не продавать дешевле закупки» (rule B-637). */
function Guard({ on, onSaved }: { on: boolean; onSaved: (on: boolean) => void }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const save = async (guard: boolean) => {
    setBusy(true)
    try { onSaved((await warehouseRequest<{ guard: boolean }>("/prices/settings", { method: "PUT", body: { guard } })).guard); setFailed(""); toast.success(t("guard.saved")) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <section className={BLOCK} data-testid="prices-guard">
      <label className="flex items-center justify-between gap-4"><span><span className="block text-lg font-bold leading-tight">{t("guard.name")}</span><span className="text-sm text-muted-foreground">{t(on ? "guard.on" : "guard.off")}</span></span><Switch checked={on} disabled={busy} onCheckedChange={(next: boolean) => void save(next)} data-testid="guard-switch" /></label>
      {failed && <p className="mt-2 text-sm text-destructive" role="alert">{failed}</p>}
    </section>
  )
}
