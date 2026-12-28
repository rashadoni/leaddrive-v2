"use client"

/** One item's prices (ERP card 047g, rule B-638; the owner's drawing docs/mockups/erp-prices): how the price and the purchase went through the year, whom it costs how much, and a new price in place. */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { BackLink, DayChoice, isLoss, PriceBar, PRICES_ADDRESS, PriceStepper, useFrom, useKindWords } from "@/components/erp/price-parts"
import { WrittenBand } from "@/components/erp/prices"
import { figure, manat } from "@/components/erp/payment-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, BLOCK, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { net, RETAIL, stays } from "@/lib/erp/prices"
import type { PriceStory, Written } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

type Answer = PriceStory & { seesCost: boolean; mayWrite: boolean }

export function PriceItemPage({ id }: { id: string }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const words = useKindWords()
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [turn, setTurn] = useState(0)
  const [editing, setEditing] = useState("")
  const [price, setPrice] = useState("")
  const [from, setFrom] = useState("")
  const [busy, setBusy] = useState(false)
  const [written, setWritten] = useState<{ done: Written; kindId: string } | null>(null)
  const since = useFrom(data?.today ?? "")
  useEffect(() => {
    let live = true
    warehouseRequest<Answer>(`/prices/items/${encodeURIComponent(id)}`).then((next) => { if (live) { setData(next); setFrom((now) => now || next.today); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText, turn])
  const kind = data?.kinds.find((one) => one.id === editing)
  const edit = (kindId: string) => {
    const one = data!.kinds.find((each) => each.id === kindId)!
    setWritten(null)
    setPrice(one.price ?? data!.kinds[0].price ?? data!.purchase ?? "1.00")
    setEditing(kindId)
  }
  const write = async (value: string | null) => {
    setBusy(true)
    try {
      const done = await warehouseRequest<Written>("/prices", { method: "POST", body: { kindId: editing, from, prices: [{ itemId: id, price: value }] } })
      setWritten({ done, kindId: editing })
      setEditing("")
      setFailed("")
      setTurn((now) => now + 1)
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const retail = data?.kinds[0]
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="price-item-page">
      <BackLink href={PRICES_ADDRESS}>{t("name")}</BackLink>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="item-failed">{failed}</p>}
      {!data || !retail ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <>
          <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
            <Badge name={data.name} />
            <div className="min-w-0 flex-1 basis-60"><h1 className="break-words text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="item-name">{data.name}</h1>
              <p className={cn("text-muted-foreground", isLoss(data.stays) && "font-semibold text-red-700 dark:text-red-300")} data-testid="item-stays">{!retail.price ? t("item.noPrice") : data.stays === null ? t("item.price", { price: figure(retail.price) }) : t(isLoss(data.stays) ? "item.loss" : "item.stays", { sum: figure(data.stays.replace("-", "")), unit: data.unit || t("item.unit") })}</p></div>
            {data.mayWrite && !data.byOffer && !kind && <Button className="min-h-12 px-6 text-base font-semibold max-sm:w-full" onClick={() => edit(RETAIL)} data-testid="item-change">{t("changeOne")}</Button>}
          </section>
          {data.byOffer && <section className={cn(BLOCK, "text-muted-foreground")} data-testid="item-offer">{t("item.byOffer")}</section>}
          {written && <WrittenBand written={written.done} today={data.today} retail={written.kindId === RETAIL} />}
          {kind && price && (
            <section className={cn(BLOCK, "grid items-end gap-5 border-2 border-primary/50 @[60rem]:grid-cols-[22rem_minmax(0,1fr)_16rem]")} data-testid="item-edit">
              <div className="space-y-2.5"><h2 className="font-bold">{t("item.new", { kind: words.name(kind) })}</h2><PriceStepper wide value={price} step={kind.step} label={t("item.new", { kind: words.name(kind) })} onChange={setPrice} testId="item-price" />{data.purchase && <PriceBar purchase={data.purchase} stays={stays(price, data.purchase, data.rate, data.mode)} />}</div>
              <div><h2 className="mb-2 font-bold">{t("from.name")}</h2><DayChoice today={data.today} value={from} onChange={setFrom} /></div>
              <div className="grid gap-2">
                <Button className="min-h-12 whitespace-normal text-base font-semibold" disabled={busy || price === kind.price} onClick={() => void write(price)} data-testid="item-write">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("item.put", { since: since(from) })}</Button>
                {kind.own && kind.id !== RETAIL && kind.basis !== "hand" && <Button variant="outline" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => void write(null)} data-testid="item-rule">{t("item.byRule")}</Button>}
                <Button variant="ghost" className="min-h-11" onClick={() => setEditing("")} data-testid="item-cancel">{t("ahead.no")}</Button>
              </div>
            </section>
          )}
          <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_24rem]">
            <section className={BLOCK} data-testid="item-story"><h2 className="mb-2 text-xl font-extrabold leading-tight">{t("item.how")}</h2><Story data={data} /></section>
            <section className={BLOCK} data-testid="item-kinds"><h2 className="mb-1 text-xl font-extrabold leading-tight">{t("item.whom")}</h2>
              <ul className="divide-y">{data.kinds.map((one) => (
                <li key={one.id} className="space-y-2 py-3" data-testid={`item-kind-${one.id}`}>
                  <div className="flex items-center gap-3"><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{words.name(one)}</b><span className="text-sm text-muted-foreground">{one.own && one.id !== RETAIL && one.basis !== "hand" ? <Tag>{t("ownPrice")}</Tag> : words.rule(one)}</span></span>
                    <strong className="whitespace-nowrap text-xl font-extrabold tabular-nums">{one.price ? manat(one.price) : "—"}</strong>
                    {data.mayWrite && !data.byOffer && one.id !== RETAIL && <Button size="sm" variant="outline" className="min-h-10" onClick={() => edit(one.id)} data-testid={`item-change-${one.id}`}>{t("item.change")}</Button>}</div>
                  {data.seesCost && one.price && data.purchase && <PriceBar purchase={data.purchase} stays={one.stays} />}
                </li>
              ))}</ul>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

const W = 720, H = 300, LEFT = 46, RIGHT = 14, TOP = 26, BOTTOM = 30
const DAY = 86_400_000
/** The year of an item: both prices go in steps, and the green between them is what stays. */
function Story({ data }: { data: Answer }) {
  const t = useTranslations("erpWork.prices")
  const { day } = useDays(data.today, true)
  const { sold, paid } = data
  if (!sold.length && !paid.length) return <p className="py-4 text-muted-foreground" data-testid="story-empty">{t("item.noStory")}</p>
  const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`), end = at(data.today) + DAY
  // Not earlier than the first thing known: a price of yesterday is not drawn as a line of a year.
  const first = Math.min(...[...sold, ...paid].map((one) => at(one.from))), begin = Math.min(first, end - 30 * DAY)
  const sums = [...sold, ...paid].map((one) => Number(one.price)), low = Math.min(...sums), high = Math.max(...sums), pad = Math.max((high - low) * 0.18, high * 0.04, 0.1)
  const bottom = Math.max(0, low - pad), top = high + pad
  const x = (moment: number) => LEFT + ((moment - begin) / (end - begin)) * (W - LEFT - RIGHT), y = (sum: number) => H - BOTTOM - ((sum - bottom) / (top - bottom)) * (H - TOP - BOTTOM)
  const line = (all: readonly { from: string; price: string }[]) => (all.length ? `${all.map((one, index) => (index ? `H${x(at(one.from))}V${y(Number(one.price))}` : `M${x(at(one.from))} ${y(Number(one.price))}`)).join("")}H${x(end)}` : "")
  const on = (all: readonly { from: string; price: string }[], moment: number) => { const past = all.filter((one) => at(one.from) <= moment); return past.length ? Number(past.at(-1)!.price) : null }
  const turns = [...new Set([...sold, ...paid].map((one) => at(one.from)))].sort((a, b) => a - b)
  const spans = turns.flatMap((moment, index) => { const price = on(sold, moment), buy = on(paid, moment); return price === null || buy === null ? [] : [{ moment, until: turns[index + 1] ?? end, price, buy }] })
  // A price with ƏDV inside and a purchase without it are not one measure: what lies between them is not what stays.
  const measured = net("100.00", data.rate, data.mode) === "100.00"
  const nice = [bottom + (top - bottom) * 0.2, bottom + (top - bottom) * 0.5, bottom + (top - bottom) * 0.8]
  const last = sold.at(-1), bought = paid.at(-1)
  // The two figures stand at the right end, clear of the lines there: the sale above whatever is highest, the purchase below whatever is lowest.
  const ending = (all: readonly { from: string; price: string }[]) => all.filter((_, index) => index === all.length - 1 || x(at(all[index + 1].from)) > W - RIGHT - 70).map((one) => y(Number(one.price)))
  const ends = [...ending(sold), ...ending(paid)]
  return (
    <figure className="m-0" data-testid="story">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t("item.drawn", { sold: sold.map((one) => `${figure(one.price)} (${day(one.from)})`).join(", ") || "—", paid: paid.map((one) => `${figure(one.price)} (${day(one.from)})`).join(", ") || "—" })}>
        {nice.map((sum) => <g key={sum}><path d={`M${LEFT} ${y(sum)}H${W - RIGHT}`} className="stroke-border" fill="none" /><text x={0} y={y(sum) + 5} className="fill-muted-foreground text-[13px] font-semibold @max-[40rem]:text-[24px] tabular-nums">{sum.toFixed(sum < 10 ? 1 : 0).replace(".", ",")}</text></g>)}
        {measured && spans.map((one) => <rect key={one.moment} x={x(one.moment)} width={Math.max(0, x(one.until) - x(one.moment))} y={Math.min(y(one.price), y(one.buy))} height={Math.abs(y(one.price) - y(one.buy))} className={one.price >= one.buy ? "fill-emerald-600/20" : "fill-red-600/25"} />)}
        <path d={line(paid)} className="stroke-[#ea580c]" strokeWidth={3.5} fill="none" strokeLinejoin="round" />
        <path d={line(sold)} className="stroke-foreground" strokeWidth={4} fill="none" strokeLinejoin="round" />
        {bought && <circle cx={x(at(bought.from))} cy={y(Number(bought.price))} r={6} className="fill-[#ea580c]" />}
        {last && <text x={W - RIGHT} y={(bought && Number(last.price) < Number(bought.price) ? Math.max(...ends) + 22 : Math.min(...ends) - 9)} textAnchor="end" className="fill-foreground text-[17px] font-extrabold @max-[40rem]:text-[30px] tabular-nums">{figure(last.price)}</text>}
        {bought && <text x={W - RIGHT} y={(last && Number(last.price) < Number(bought.price) ? Math.min(...ends) - 9 : Math.max(...ends) + 22)} textAnchor="end" className="fill-orange-800 text-[16px] font-extrabold @max-[40rem]:text-[30px] tabular-nums dark:fill-orange-300">{figure(bought.price)}</text>}
        <text x={LEFT} y={H - 6} className="fill-muted-foreground text-[13px] font-semibold @max-[40rem]:text-[24px]">{day(new Date(begin).toISOString())}</text><text x={W - RIGHT} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[13px] font-semibold @max-[40rem]:text-[24px]">{t("item.today")}</text>
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded bg-foreground" aria-hidden />{t("item.sold")}</span>
        {data.seesCost && <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded bg-[#ea580c]" aria-hidden />{t("item.bought")}</span>}
        {measured && spans.length > 0 && <span className="inline-flex items-center gap-2"><span className="size-3.5 rounded bg-emerald-600/25" aria-hidden />{t("item.left")}</span>}
        {!measured && data.seesCost && <span data-testid="story-vat">{t("item.vat")}</span>}
      </figcaption>
    </figure>
  )
}
