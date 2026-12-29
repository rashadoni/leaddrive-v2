"use client"

/**
 * «Что скоро закончится?» (ERP card 047c, rules B-601–B-607; the owner's drawing docs/mockups/erp-low-stock): what to order today, on a line of days — how long
 * the shelf is full, when what is ordered now arrives —, how much of it, and one press to purchasing. «Cədvəl» is the program's «Настройка поддержания запасов».
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Copy, Loader2, Minus, Plus, Truck } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { withUnit } from "@/components/erp/production-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { SupplySheet } from "@/components/erp/supply-sheet"
import { Badge, BLOCK, LookSwitch, Picture, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { packsIn, SUPPLY_GROUPS, toPacks, type SupplyGroup } from "@/lib/erp/supply"
import type { SupplyItem, SupplyShelf } from "@/lib/erp/supply-store"
import { cn } from "@/lib/utils"

export const SUPPLY_PAGE_ADDRESS = "/warehouse/supply"
export type SupplyAnswer = SupplyShelf & { sums: boolean; mayWrite: boolean; mayAsk: boolean; purchasing: boolean }
/** What is ordered of an item; it keeps the item, for the list below may show others by now. */
type Basket = Record<string, { item: SupplyItem; quantity: string }>
type Sent = { id: string; number: string; lines: Basket[string][] }

const cost = (quantity: string, price: string) => (price ? fromUnits((toUnits(quantity, SCALE.quantity) * toUnits(price, SCALE.price) + 500n) / 1000n, SCALE.money) : "")
const total = (sums: readonly string[]) => fromUnits(sums.reduce((all, one) => all + toUnits(one || "0", SCALE.money), 0n), SCALE.money)
export const addressOf = (id: string, organization: string) => `${SUPPLY_PAGE_ADDRESS}/${id}${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`
const dueOf = (items: readonly SupplyItem[]): Basket => Object.fromEntries(items.filter((one) => one.group === "now" && one.order !== "0.000").map((item) => [item.id, { item, quantity: item.order }]))
const daysTo = (day: string, today: string) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)

export function SupplyPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.supply")
  const guide = useScreenGuide("supply")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const [group, setGroup] = useState<SupplyGroup>("now")
  const [shelf, setShelf] = useState<(SupplyAnswer & { of: string }) | null>(null)
  const [basket, setBasket] = useState<Basket | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [turn, setTurn] = useState(0)
  // Another organization has another warehouse: what was ticked in the first one is not its request.
  const [of, setOf] = useState(organization)
  if (of !== organization) { setOf(organization); setBasket(null); setGroup("now") }
  const sheet = look === "sheet"
  const query = (skip = 0) => `/supply?${new URLSearchParams({ ...(sheet ? {} : { group }), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(skip ? { skip: String(skip) } : {}) })}`
  const address = query()
  useEffect(() => {
    if (!look) return
    let live = true
    warehouseRequest<SupplyAnswer>(address).then((next) => {
      if (!live) return
      setShelf({ of: address, ...next })
      setFailed("")
      // What has to be ordered today is in the request from the start; what a person took out stays out.
      setBasket((now) => now ?? (group === "now" ? dueOf(next.items) : now))
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [address, group, look, problemText, turn])
  const chosen = basket ?? {}
  const put = (item: SupplyItem, quantity: string | null) => setBasket((now) => {
    const next = { ...(now ?? {}) }
    if (quantity === null) delete next[item.id]
    else next[item.id] = { item, quantity }
    return next
  })
  const more = async () => {
    if (!shelf) return
    setBusy(true)
    try {
      const next = await warehouseRequest<SupplyAnswer>(query(shelf.items.length))
      setShelf((now) => (now?.of === address ? { ...now, items: [...now.items, ...next.items], more: next.more } : now))
      if (group === "now") setBasket((now) => ({ ...dueOf(next.items), ...now }))
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const send = async () => {
    const lines = Object.values(chosen)
    setBusy(true)
    setFailed("")
    try {
      // The day the first of them runs out is the day it is needed by.
      const first = Math.min(...lines.map((one) => one.item.lasts ?? 0))
      const neededBy = new Date(Date.parse(shelf!.today) + first * 86_400_000).toISOString().slice(0, 10)
      const { request } = await warehouseRequest<{ request: { id: string; number: string } }>("/supply/ask", { method: "POST", body: {
        title: t("request.title"), neededBy, lines: lines.map(({ item, quantity }) => ({ itemId: item.id, quantity, ...(item.supplier ? { note: item.supplier.slice(0, 300) } : {}) })),
      } })
      setSent({ ...request, lines })
      setBasket(null)
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  if (sent) return <SentPage sent={sent} onBack={() => { setSent(null); setGroup("now"); setTurn((now) => now + 1) }} />
  const fresh = shelf?.of === address, length = scaleOf(shelf?.items ?? [], shelf?.today ?? "")
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="supply-page">
      <Link href="/warehouse" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="low" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="supply-title">{shelf ? t("title", { count: shelf.counts.now }) : t("name")}</h1>
          <p className="text-muted-foreground">{t("about")}</p>
          <GuideButton guide={guide} />
        </div>
        <span className="flex flex-wrap items-center gap-2.5">{filter}{look && <LookSwitch look={look} onChange={setLook} />}</span>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="supply-failed">{failed}</p>}
      {!shelf ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div> : sheet ? (
        <SupplySheet shelf={shelf} fresh={fresh} organization={organization} busy={busy} onMore={() => void more()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 @[56rem]:grid-cols-4" role="group" aria-label={t("name")} data-testid="supply-groups">
            {SUPPLY_GROUPS.map((one) => (
              <button key={one} type="button" aria-pressed={group === one} onClick={() => setGroup(one)} data-testid={`supply-group-${one}`}
                className={cn(BLOCK, "flex items-center gap-3.5 border-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:p-3", group === one ? "border-primary bg-primary/10" : "border-transparent hover:border-border")}>
                <b className={cn("min-w-9 text-4xl font-extrabold leading-none tabular-nums max-sm:min-w-0 max-sm:text-3xl", one === "now" && shelf.counts.now > 0 && "text-red-700 dark:text-red-300", one === "enough" && "text-emerald-800 dark:text-emerald-300")}>{shelf.counts[one]}</b>
                <span><span className="block font-bold leading-tight">{t(`groups.${one}.name`)}</span><small className="block text-sm leading-snug text-muted-foreground max-sm:hidden">{t(`groups.${one}.text`)}</small></span>
              </button>
            ))}
          </div>
          <div className={cn("grid items-start gap-4", shelf.mayWrite && "@[64rem]:grid-cols-[minmax(0,1fr)_22.5rem]")}>
            <section className={cn(BLOCK, "py-1 md:py-1", !fresh && "opacity-60")} data-testid="supply-list">
              {!shelf.items.length ? <p className="py-6 text-muted-foreground" data-testid="supply-none">{t(`groups.${group}.none`)}</p> : (
                <ul className="divide-y">{shelf.items.map((item) => <Item key={item.id} item={item} answer={shelf} length={length} organization={organization} taken={chosen[item.id]?.quantity ?? null} onTake={(quantity) => put(item, quantity)} />)}</ul>
              )}
              {shelf.more && fresh && <div className="border-t py-3"><Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void more()} data-testid="supply-more">{t("more")}</Button></div>}
            </section>
            {shelf.mayWrite && <Request lines={Object.values(chosen)} answer={shelf} busy={busy} onSend={() => void send()} />}
          </div>
        </>
      )}
    </div>
  )
}

/** In how many days new goods come: those on their way by their day, those ordered today by the road; null — on the way, and nobody named the day. */
function arrivesIn(item: SupplyItem, today: string): number | null {
  if (item.group !== "coming") return item.leadDays
  const [first] = item.coming.flatMap((one) => (one.day ? [one.day] : [])).sort()
  return first ? Math.max(0, daysTo(first, today)) : null
}
/** One scale for the whole list, so that the lines are compared by the eye. */
const scaleOf = (items: readonly SupplyItem[], today: string) => Math.min(60, Math.max(14, Math.ceil(Math.max(0, ...items.map((one) => Math.max(arrivesIn(one, today) ?? 0, Math.min(one.lasts ?? 0, 45)))) * 1.35)))

/** The line of days: green or orange — what is there, red stripes — the shelf stands empty, the lorry — the day the goods come. */
function Days({ item, today, length }: { item: SupplyItem; today: string; length: number }) {
  const t = useTranslations("erpWork.supply")
  const arrives = arrivesIn(item, today), lasts = item.lasts ?? 0
  const at = (days: number) => `${Math.min(100, (days / length) * 100)}%`
  const empty = arrives !== null && lasts < arrives
  return (
    <div className="relative my-2.5 h-6 rounded-lg bg-muted" role="img" aria-label={t("line", { lasts, arrives: arrives ?? 0, known: arrives === null ? "no" : "yes" })} data-testid="supply-days">
      <span className={cn("absolute inset-y-0 left-0 rounded-lg", item.group === "now" || empty ? "bg-gradient-to-r from-[#f0a35e] to-[#ea580c]" : "bg-[#2ea160]")} style={{ width: at(lasts) }} />
      {empty && <span className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,rgba(220,38,38,.32)_0_6px,rgba(220,38,38,.1)_6px_12px)]" style={{ left: at(lasts), width: `calc(${at(arrives)} - ${at(lasts)})` }} data-testid="supply-empty" />}
      {arrives !== null && <span className="absolute -top-1.5 grid size-9 -translate-x-1/2 place-items-center rounded-full border bg-card shadow-md" style={{ left: `clamp(1.125rem, ${at(arrives)}, calc(100% - 1.125rem))` }}><Truck className="size-5" aria-hidden /></span>}
    </div>
  )
}

function Item({ item, answer, length, organization, taken, onTake }: { item: SupplyItem; answer: SupplyAnswer; length: number; organization: string; taken: string | null; onTake: (quantity: string | null) => void }) {
  const t = useTranslations("erpWork.supply")
  const { day } = useDays(answer.today, true)
  const may = answer.mayWrite && item.order !== "0.000"
  const quantity = taken ?? item.order
  const step = item.pack !== "0.000" ? item.pack : "1.000"
  const [typed, setTyped] = useState<string | null>(null)
  const move = (by: 1n | -1n) => {
    const next = toUnits(quantity, SCALE.quantity) + by * toUnits(step, SCALE.quantity)
    onTake(toPacks(fromUnits(next > 0n ? next : 0n, SCALE.quantity), item.pack))
  }
  const written = () => {
    if (typed === null) return
    const value = readNumber(typed)
    setTyped(null)
    if (value !== null && /[1-9]/.test(value) && !value.startsWith("-")) onTake(toPacks(value, item.pack))
  }
  const packs = packsIn(quantity, item.pack), sum = cost(quantity, item.price), link = addressOf(item.id, organization)
  const arrived = item.coming.find((one) => one.arrived)
  return (
    <li className={cn("grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 py-4", may && "@[44rem]:grid-cols-[auto_auto_minmax(0,1fr)_12rem]")} data-testid={`supply-${item.id}`}>
      {may ? (
        <button type="button" role="checkbox" aria-checked={taken !== null} aria-label={t("take", { name: item.name })} onClick={() => onTake(taken === null ? item.order : null)} data-testid={`take-${item.id}`} data-crm-color-role="toggle"
          className={cn("grid size-8 place-items-center rounded-lg border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", taken !== null ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card")}>
          {taken !== null && <Check className="size-5" aria-hidden />}
        </button>
      ) : <span />}
      <Badge name={item.name} />
      <div className="min-w-0 max-sm:contents">
        <Link href={link} className="block text-lg font-bold leading-tight hover:underline" data-testid={`supply-open-${item.id}`}>{item.name}</Link>
        <div className="max-sm:col-span-full"><Days item={item} today={answer.today} length={length} />
          <p className="flex flex-wrap gap-x-3.5 gap-y-0.5 text-sm text-muted-foreground">
            <span>{t.rich("held", { quantity: withUnit(item.held, item.unit), b: (text) => <b className="text-foreground">{text}</b> })}</span>
            {Number(item.promised) > 0 && <Link href="/warehouse/reserved" className={cn("font-semibold hover:underline", GO)} data-testid={`supply-promised-${item.id}`}>{t("promised", { quantity: withUnit(item.promised, item.unit) })}</Link>}
            {item.daily !== "0.000" && <span>{t.rich("daily", { quantity: formatFigure(item.daily, 1).replace(/[,.]0$/, ""), b: (text) => <b className="text-foreground">{text}</b> })}</span>}
            {item.group === "now" && <b className={item.empty ? "text-red-700 dark:text-red-300" : "text-foreground"} data-testid="supply-word">{item.empty ? t("empty", { days: item.empty }) : item.own ? t("belowOwn") : t("today")}</b>}
            {item.group === "soon" && <span data-testid="supply-word">{t("left", { days: item.left })}</span>}
            {arrived ? <Link href="/warehouse/receipts/new" className={cn("font-semibold hover:underline", GO)} data-testid="supply-arrived">{t("arrived", { number: arrived.number })}</Link>
              : item.coming.slice(0, 1).map((one) => <span key={one.id} data-testid="supply-coming">{t(one.kind === "request" ? "asked" : one.day ? "comes" : "ordered", { quantity: withUnit(one.quantity, item.unit), number: one.number, day: one.day ? day(one.day) : "" })}</span>)}
          </p>
        </div>
      </div>
      {may && (
        <div className="col-span-full grid gap-1 max-[44rem]:grid-cols-[minmax(0,1fr)_auto] max-[44rem]:items-center max-[44rem]:gap-3 @[44rem]:col-span-1">
          <span className="flex items-center overflow-hidden rounded-xl border bg-card">
            <button type="button" className="grid h-11 w-12 place-items-center hover:bg-muted" onClick={() => move(-1n)} aria-label={t("less")} data-testid={`less-${item.id}`}><Minus className="size-5" aria-hidden /></button>
            <input inputMode="decimal" value={typed ?? withUnit(quantity, "")} onChange={(event) => setTyped(event.target.value)} onBlur={written} onKeyDown={(event) => { if (event.key === "Enter") written() }} aria-label={t("howMany", { name: item.name })} data-testid={`quantity-${item.id}`}
              className="h-11 w-full min-w-0 border-0 bg-transparent text-center text-xl font-extrabold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <button type="button" className="grid h-11 w-12 place-items-center hover:bg-muted" onClick={() => move(1n)} aria-label={t("moreOf")} data-testid={`more-${item.id}`}><Plus className="size-5" aria-hidden /></button>
          </span>
          <span className="text-center text-sm tabular-nums text-muted-foreground">{[packs !== null ? t("packs", { packs, size: withUnit(item.pack, "") }) : item.unit, sum && manat(sum)].filter(Boolean).join(" · ")}</span>
        </div>
      )}
    </li>
  )
}

/** The request as it goes to purchasing: by supplier, with the sum by the last prices. A company without «Закупки» takes the list to the supplier itself. */
function Request({ lines, answer, busy, onSend }: { lines: Basket[string][]; answer: SupplyAnswer; busy: boolean; onSend: () => void }) {
  const t = useTranslations("erpWork.supply")
  const [copied, setCopied] = useState("")
  const bySupplier = useMemo(() => [...new Set(lines.map((one) => one.item.supplier))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b, "az")).map((supplier) => ({ supplier, lines: lines.filter((one) => one.item.supplier === supplier) })), [lines])
  const sums = lines.map((one) => cost(one.quantity, one.item.price)), priced = sums.filter(Boolean)
  const copy = async (supplier: string, own: Basket[string][]) => {
    try {
      await navigator.clipboard.writeText(own.map((one) => `${one.item.name} — ${withUnit(one.quantity, one.item.unit)}`).join("\n"))
      setCopied(supplier)
    } catch { setCopied("") }
  }
  return (
    <section className={cn(BLOCK, "space-y-3.5 @[64rem]:sticky @[64rem]:top-4")} data-testid="supply-request">
      <h2 className="text-lg font-bold leading-tight">{t(answer.purchasing ? "request.name" : "request.list")}</h2>
      {!lines.length ? <p className="text-muted-foreground">{t("request.nothing")}</p> : bySupplier.map(({ supplier, lines: own }) => (
        <div key={supplier} className="space-y-2.5 rounded-2xl bg-muted/60 p-3.5" data-testid="request-supplier">
          <p className="flex items-baseline justify-between gap-3"><b className="leading-tight">{supplier || t("request.noSupplier")}</b>{answer.sums && own.some((one) => one.item.price) && <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(total(own.map((one) => cost(one.quantity, one.item.price))))}</span>}</p>
          {own.map((one) => <p key={one.item.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-[0.95rem] leading-tight"><Badge name={one.item.name} size="sm" /><span>{one.item.name}</span><b className="whitespace-nowrap tabular-nums">{withUnit(one.quantity, one.item.unit)}</b></p>)}
          {!answer.purchasing && <Button variant="outline" className="min-h-10 w-full" onClick={() => void copy(supplier, own)} data-testid="request-copy">{copied === supplier ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {t(copied === supplier ? "request.copied" : "request.copy")}</Button>}
        </div>
      ))}
      {answer.sums && priced.length > 0 && <p className="flex items-baseline justify-between gap-3" data-testid="request-sum"><span className="text-muted-foreground">{t(priced.length < lines.length ? "request.sumSome" : "request.sum")}</span><b className="whitespace-nowrap text-2xl font-extrabold tabular-nums">{manat(total(sums))}</b></p>}
      {answer.purchasing && (answer.mayAsk
        ? <Button className="min-h-13 w-full whitespace-normal text-base font-semibold" disabled={!lines.length || busy} onClick={onSend} data-testid="request-send">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("request.send")}</Button>
        : <p className="text-sm text-muted-foreground" data-testid="request-may-not">{t("request.mayNot")}</p>)}
    </section>
  )
}

function SentPage({ sent, onBack }: { sent: Sent; onBack: () => void }) {
  const t = useTranslations("erpWork.supply")
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="supply-sent">
      <button type="button" onClick={onBack} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="sent-back"><ArrowLeft className="size-4" aria-hidden /> {t("name")}</button>
      <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-5">
        <span className="grid size-16 shrink-0 place-items-center rounded-full bg-[#2ea160] text-white"><Check className="size-8" strokeWidth={3} aria-hidden /></span>
        <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("sent.title")}</h1><p>{t("sent.text", { number: sent.number, count: sent.lines.length })}</p></div>
        <Button asChild variant="outline" className="min-h-11"><Link href={`/procurement/requests/${sent.id}`} data-testid="sent-open">{t("sent.open")}</Link></Button>
      </section>
      <section className={BLOCK}>
        <ol className="grid grid-cols-2 gap-2.5 @[48rem]:grid-cols-4">
          {(["request", "order", "road", "there"] as const).map((step, index) => (
            <li key={step} className={cn("rounded-2xl border-2 p-3.5", index === 0 ? "border-primary bg-primary/10" : "border-transparent bg-muted/60")}>
              <span className={cn("mb-2 grid size-9 place-items-center rounded-full font-extrabold", index === 0 ? "bg-primary text-primary-foreground" : "bg-card")}>{index === 0 ? <Check className="size-5" aria-hidden /> : index + 1}</span>
              <b className="block leading-tight">{t(`sent.steps.${step}.name`)}</b><span className="text-sm text-muted-foreground">{t(`sent.steps.${step}.text`)}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3.5 text-muted-foreground">{t("sent.once")}</p>
      </section>
      <div className="grid gap-3 @[40rem]:grid-cols-2 @[64rem]:grid-cols-3">
        {sent.lines.map(({ item, quantity }) => <section key={item.id} className={cn(BLOCK, "flex items-center gap-3.5")}><Badge name={item.name} /><div className="min-w-0"><b className="block leading-tight">{item.name}</b><span className="block text-xl font-extrabold tabular-nums">{withUnit(quantity, item.unit)}</span><span className="text-sm text-muted-foreground">{item.supplier}</span></div></section>)}
      </div>
    </div>
  )
}
