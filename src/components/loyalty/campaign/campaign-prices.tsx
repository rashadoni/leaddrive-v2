"use client"

/**
 * «Qiymətlər»: the company's goods stand on other people's shelves, and the receipts say what each shelf asks — for
 * them and for the competitor beside them. Every store is one line on one scale, so the gap is seen before it is read.
 * A competitor is marked by one press on a line of the list below, not typed into a form.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Loader2, MapPin, ReceiptText, ShoppingBasket, Swords, Tags, X } from "lucide-react"
import { IconTile } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import type { OtherGoods, PriceCell, ProductPrices } from "@/lib/loyalty/campaign/prices"
import type { CampaignPrices as Report } from "@/lib/loyalty/campaign/prices-store"
import { Block, Notice, ask, dayText } from "./campaign-parts"

const money = (value: number) => `${value.toFixed(2)} ₼`
/** Two colours, one meaning each, on every line; the price is written at the mark, so colour is never alone. */
const OWN = "bg-[#1a73c9] dark:bg-[#3f8fdd]"
const RIVAL = "bg-[#ea580c] dark:bg-[#dd6417]"
const OTHERS_FIRST = 8

export function CampaignPrices({ id, receipts }: { id: string; receipts: number }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const p = useTranslations("slice2.loyaltyCampaigns.prices")
  const [report, setReport] = useState<Report | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  // Only the newest answer is shown: a look begun before «Rəqibdir» must not take the mark back off the screen.
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    const answer = await ask<Report>(`/${encodeURIComponent(id)}/prices`)
    if (read !== reads.current) return
    setFailed(!answer.ok)
    if (answer.ok) setReport(answer.data)
  }, [id])
  // A new receipt (the campaign is asked for every 20 s) brings the prices again.
  useEffect(() => {
    void load()
  }, [load, receipts])

  async function change(body: Record<string, unknown>, said: string) {
    if (busy) return
    setBusy(true)
    setNote(null)
    const read = ++reads.current
    const answer = await ask<Report>(`/${encodeURIComponent(id)}/prices`, body)
    setBusy(false)
    if (!answer.ok) {
      const problem = String(answer.body.problem ?? "")
      return setNote({ ok: false, text: p.has(`problems.${problem}`) ? p(`problems.${problem}`) : t("errors.FAILED") })
    }
    if (read === reads.current) setReport(answer.data)
    setNote({ ok: true, text: said })
  }

  if (!report) {
    return failed
      ? <Notice tone="bad">{t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}>{t("retry")}</Button></Notice>
      : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>
  }
  if (report.receipts === 0) {
    return (
      <section className="rounded-2xl border border-border bg-card p-6 sm:p-8" data-testid="prices-empty">
        <IconTile icon={Tags} tint="teal" size="lg" />
        <h2 className="mt-4 text-2xl font-bold tracking-tight">{p("empty.title")}</h2>
        <p className="mt-1.5 max-w-prose text-[15px] leading-6 text-muted-foreground">{p("empty.text")}</p>
      </section>
    )
  }

  const product = report.products.find((row) => row.id === picked) ?? report.products[0]
  return (
    <div className="space-y-5" data-testid="campaign-prices">
      {failed && <Notice tone="bad">{t("loadFailed")}</Notice>}
      {report.priced === 0 && <Notice tone="wait" testId="prices-none">{p("noPrices")}</Notice>}
      {report.products.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={p("product")}>
          {report.products.map((row) => (
            <button key={row.id} type="button" aria-pressed={row.id === product.id} onClick={() => setPicked(row.id)} data-testid="prices-product"
              className={`min-h-10 rounded-full border px-4 py-1.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${row.id === product.id ? "border-primary bg-orange-50 text-orange-950 dark:bg-orange-950/40 dark:text-orange-100" : "border-border bg-card hover:border-primary/50"}`}>
              {row.name}
            </button>
          ))}
        </div>
      )}
      {note && <Notice tone={note.ok ? "good" : "bad"} testId="prices-note">{note.text}</Notice>}
      {product && report.priced > 0 && <Shelf product={product} mayManage={report.mayManage} busy={busy} onUnmark={(rival) => void change({ remove: rival.id }, p("unmarked", { name: rival.name }))} />}
      <Others report={report} busy={busy} onMark={(body, name) => void change(body, p("marked", { name }))} />
      {report.cut && <p className="text-sm text-muted-foreground">{p("cut", { count: report.receipts })}</p>}
    </div>
  )
}

/* ---------- one product on every shelf ---------- */

function Shelf({ product, mayManage, busy, onUnmark }: { product: ProductPrices; mayManage: boolean; busy: boolean; onUnmark: (rival: { id: string; name: string }) => void }) {
  const p = useTranslations("slice2.loyaltyCampaigns.prices")
  const [all, setAll] = useState(false)
  const worst = product.stores[0]
  const nameOf = (id: string | null) => product.rivals.find((rival) => rival.id === id)?.name ?? ""
  const shown = all ? product.stores : product.stores.slice(0, 12)
  const values = product.stores.flatMap((store) => [...(store.own ? [store.own.price] : []), ...Object.values(store.rivals).map((cell) => cell.price)])
  const low = Math.min(...values)
  const high = Math.max(...values)
  const place = (price: number) => (high === low ? 50 : 9 + ((price - low) / (high - low)) * 82)

  const range = product.low !== null && product.high !== null ? (product.low === product.high ? money(product.low) : `${product.low.toFixed(2)}–${money(product.high)}`) : null
  const headline = product.stores.length === 0
    ? p("says.nowhere", { product: product.name })
    : worst?.gap && worst.gap > 0 ? p("says.cheaper", { store: worst.name, gap: money(worst.gap) })
      : product.compared > 0 ? p("says.never")
        : product.rivals.length > 0 ? p("says.notMet") : range ? p("says.own", { product: product.name, range }) : p("says.nowhere", { product: product.name })
  const facts = [
    range && (product.rivals.length > 0 || product.stores.length === 0) ? p("facts.range", { range }) : null,
    product.compared > 0 ? p("facts.cheaper", { count: product.cheaper, all: product.compared }) : null,
    product.rivals.length === 0 && product.stores.length > 0 ? p("facts.choose") : null,
  ].filter(Boolean)

  return (
    <Block title={headline} hint={facts.join(" ")} icon={Tags} tint="teal" testId="prices-shelf">
      {product.stores.length > 0 && (
        <>
          {/* One colour needs no key: the title names the product. */}
          {product.rivals.length > 0 && <ul className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm" aria-label={p("legend")}>
            <li className="flex items-center gap-2 font-medium"><span className={`h-3.5 w-3.5 rounded-full ${OWN}`} aria-hidden />{product.name}</li>
            {product.rivals.map((rival) => (
              <li key={rival.id} className="flex items-center gap-2 font-medium">
                <span className={`h-3.5 w-3.5 rounded-full ${RIVAL}`} aria-hidden /><span className="break-words font-mono text-[13px]">{rival.name}</span>
                {mayManage && <button type="button" onClick={() => onUnmark(rival)} aria-disabled={busy} aria-label={`${p("unmark")}: ${rival.name}`} data-testid="rival-remove" className="inline-flex h-8 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"><X className="h-3.5 w-3.5" aria-hidden />{p("unmark")}</button>}
              </li>
            ))}
          </ul>}
          <ul className="divide-y divide-border border-y border-border @container" data-testid="prices-stores">
            {shown.map((store) => {
              const cells = Object.entries(store.rivals)
              const points = [...(store.own ? [store.own.price] : []), ...cells.map(([, cell]) => cell.price)].map(place)
              return (
                <li key={store.key} className="grid items-center gap-x-5 gap-y-1 py-3 @[680px]:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_9.5rem]" data-testid="price-store">
                  <div className="min-w-0">
                    <p className="break-words font-semibold leading-snug">{store.name}</p>
                    {store.address && <p className="mt-0.5 flex items-start gap-1 text-xs leading-4 text-muted-foreground"><MapPin className="mt-px h-3 w-3 shrink-0" aria-hidden /><span className="line-clamp-2">{store.address}</span></p>}
                  </div>
                  <div className={`relative ${product.rivals.length > 0 ? "h-[68px]" : "h-14"}`}>
                    <span className="absolute inset-x-0 top-1/2 h-px bg-border" aria-hidden />
                    <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted-foreground/35" style={{ left: `${Math.min(...points)}%`, width: `${Math.max(...points) - Math.min(...points)}%` }} aria-hidden />
                    {cells.map(([rivalId, cell]) => <Mark key={rivalId} at={place(cell.price)} cell={cell} name={nameOf(rivalId)} rival beside={cell.price === store.own?.price} written={rivalId === store.rival} />)}
                    {store.own && <Mark at={place(store.own.price)} cell={store.own} name={product.name} beside={cells.some(([, cell]) => cell.price === store.own?.price)} written />}
                  </div>
                  <p className="text-sm font-semibold tabular-nums @[680px]:text-right" data-testid="price-gap">
                    {store.gap === null ? <span className="font-normal text-muted-foreground">{store.own ? (product.rivals.length > 0 ? p("noRivalHere") : "") : p("noOwnHere")}</span>
                      : store.gap > 0 ? <span className="inline-block whitespace-nowrap rounded-md bg-red-100 px-2 py-0.5 text-red-900 dark:bg-red-950/60 dark:text-red-100">{p("gap.cheaper", { gap: money(store.gap) })}</span>
                        : store.gap < 0 ? <span className="inline-block whitespace-nowrap rounded-md bg-emerald-100 px-2 py-0.5 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100">{p("gap.dearer", { gap: money(-store.gap) })}</span>
                          : <span className="text-muted-foreground">{p("gap.same")}</span>}
                  </p>
                </li>
              )
            })}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!all && product.stores.length > shown.length && <Button variant="outline" onClick={() => setAll(true)}>{p("allStores", { count: product.stores.length })}</Button>}
            <p className="text-sm text-muted-foreground">{p("lastSeen")}</p>
          </div>
          <PriceTable product={product} />
        </>
      )}
    </Block>
  )
}

function Mark({ at, cell, name, rival = false, beside, written }: { at: number; cell: PriceCell; name: string; rival?: boolean; /** The same price as the other one: the two stand side by side instead of one under the other. */ beside: boolean; written: boolean }) {
  const p = useTranslations("slice2.loyaltyCampaigns.prices")
  const said = `${name} — ${money(cell.price)}${cell.low !== cell.high ? ` (${cell.low.toFixed(2)}–${cell.high.toFixed(2)})` : ""} · ${p("seen", { count: cell.receipts })}${cell.day ? ` · ${dayText(cell.day)}` : ""}`
  return (
    // The mark is larger under the pointer than it looks.
    <span className="group absolute top-0 h-full w-11 -translate-x-1/2" style={{ left: `${at}%` }} title={said} role="img" aria-label={said}>
      <span className={`absolute top-1/2 h-4 w-4 ${beside ? (rival ? "left-[68%]" : "left-[32%]") : "left-1/2"} -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card transition-transform group-hover:scale-125 ${rival ? RIVAL : OWN}`} />
      {written && <span className={`absolute left-1/2 -translate-x-1/2 text-[15px] font-bold leading-none tabular-nums ${rival ? "bottom-1" : "top-1"}`}>{cell.price.toFixed(2)}</span>}
    </span>
  )
}

/** The same figures as text: for a reader of the screen, for copying, and for several competitors at once. */
function PriceTable({ product }: { product: ProductPrices }) {
  const p = useTranslations("slice2.loyaltyCampaigns.prices")
  const cell = (value: PriceCell | null | undefined) => value ? <><b className="font-semibold tabular-nums">{money(value.price)}</b><span className="block text-xs text-muted-foreground">{p("seen", { count: value.receipts })}{value.day ? ` · ${dayText(value.day)}` : ""}</span></> : <span className="text-muted-foreground">—</span>
  return (
    <details className="group mt-4 text-sm">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md font-medium text-orange-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:text-orange-300"><ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />{p("table")}</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-left">
          <thead><tr className="border-b border-border align-bottom text-muted-foreground"><th className="py-2 pr-4 font-medium">{p("store")}</th><th className="py-2 pr-4 font-medium">{product.name}</th>{product.rivals.map((rival) => <th key={rival.id} className="py-2 pr-4 font-mono text-[13px] font-medium">{rival.name}</th>)}</tr></thead>
          <tbody>{product.stores.map((store) => <tr key={store.key} className="border-b border-border/60 align-top"><td className="py-2 pr-4">{store.name}{store.address && <span className="block text-xs text-muted-foreground">{store.address}</span>}</td><td className="py-2 pr-4">{cell(store.own)}</td>{product.rivals.map((rival) => <td key={rival.id} className="py-2 pr-4">{cell(store.rivals[rival.id])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  )
}

/* ---------- what else is in the basket ---------- */

function Others({ report, busy, onMark }: { report: Report; busy: boolean; onMark: (body: Record<string, unknown>, name: string) => void }) {
  const p = useTranslations("slice2.loyaltyCampaigns.prices")
  const [asking, setAsking] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const rivals = report.products.flatMap((product) => product.rivals)
  const shown = all ? report.others : report.others.slice(0, OTHERS_FIRST)
  const most = Math.max(1, ...report.others.map((row) => row.receipts))
  const price = (row: OtherGoods) => (row.low === null || row.high === null ? "" : row.low === row.high ? money(row.low) : `${row.low.toFixed(2)}–${money(row.high)}`)

  function press(row: OtherGoods) {
    // One product and nobody marked yet: there is nothing to ask.
    if (report.products.length === 1 && rivals.length === 0) return onMark({ text: row.text, against: report.products[0].id }, row.text)
    setAsking(asking === row.key ? null : row.key)
  }
  const choose = (row: OtherGoods, body: Record<string, unknown>) => {
    setAsking(null)
    onMark({ text: row.text, ...body }, row.text)
  }

  return (
    <Block title={p("others.title")} hint={report.mayManage ? p("others.hint") : p("others.hintRead")} icon={ShoppingBasket} tint="amber" testId="prices-others">
      {report.others.length === 0 ? <p className="text-sm text-muted-foreground">{p("others.none")}</p> : (
        <ul className="divide-y divide-border">
          {shown.map((row) => (
            <li key={row.key} className="py-3 first:pt-0" data-testid="other-row">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="min-w-52 flex-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 break-words font-mono font-semibold">{row.text}</span><span className="shrink-0 tabular-nums text-muted-foreground">{price(row)}</span></div>
                  <div className="mt-1.5 flex items-center gap-3"><span className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-amber-500" style={{ width: `${Math.max(2, (row.receipts / most) * 100)}%` }} /></span><span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground"><ReceiptText className="h-3.5 w-3.5" aria-hidden />{p("others.share", { count: row.receipts, share: row.share })}</span></div>
                </div>
                {report.mayManage && <Button variant="outline" size="sm" aria-expanded={asking === row.key} aria-disabled={busy} onClick={() => press(row)} data-testid="rival-mark"><Swords /> {p("mark")}</Button>}
              </div>
              {asking === row.key && (
                <div className="mt-3 rounded-xl border border-border bg-muted/40 p-4" data-testid="rival-ask">
                  <p className="mb-2.5 text-sm font-semibold">{p("ask.against")}</p>
                  <div className="flex flex-wrap gap-2">{report.products.map((product) => <Button key={product.id} size="sm" onClick={() => choose(row, { against: product.id })} data-testid="rival-against">{product.name}</Button>)}</div>
                  {rivals.length > 0 && <>
                    <p className="mb-2.5 mt-4 text-sm font-semibold">{p("ask.same")}</p>
                    <div className="flex flex-wrap gap-2">{rivals.map((rival) => <Button key={rival.id} size="sm" variant="outline" className="font-mono" onClick={() => choose(row, { same: rival.id })} data-testid="rival-same">{rival.name}</Button>)}</div>
                  </>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!all && report.others.length > OTHERS_FIRST && <Button variant="outline" className="mt-4" onClick={() => setAll(true)}>{p("others.all", { count: report.others.length })}</Button>}
    </Block>
  )
}
