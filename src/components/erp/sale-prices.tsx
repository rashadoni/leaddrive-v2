"use client"

/**
 * The price a customer buys at, inside a sale (ERP card 047g, rules B-634, B-637; the owner's drawing docs/mockups/erp-prices): the sale takes it itself, «Başqa qiymət» puts
 * another kind to what stands there already, and a line cheaper than the purchase says so.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { PRICES_ADDRESS, useKindWords } from "@/components/erp/price-parts"
import type { DocumentWork, FormLine } from "@/components/erp/document-state"
import { figure } from "@/components/erp/payment-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Picture, Pill, Tile } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { stays, type PriceKind } from "@/lib/erp/prices"
import type { DearerRow } from "@/lib/erp/prices-store"
import type { StepItems } from "@/lib/erp/warehouse-work"

export interface SalePrices { kinds: PriceKind[]; /** The kind the lines are written by. */ kind: PriceKind | null; /** Chosen in this sale, not the customer's own. */ asked: string; put: (kindId: string) => void }
/** The kinds of price a sale may be written by; one kind — there is nothing to choose, and nothing is shown. */
export function useSalePrices(work: DocumentWork): SalePrices | null {
  const customer = work.kind === "sale" ? work.form?.counterpartyId ?? "" : ""
  const [own, setOwn] = useState<{ of: string; kindId: string; kinds: PriceKind[] } | null>(null)
  const [asked, setAsked] = useState<{ of: string; kindId: string } | null>(null)
  useEffect(() => {
    if (!customer) return
    let live = true
    // Whoever may not see prices of sale is refused here and writes the sale without them, as before.
    warehouseRequest<{ kindId: string; kinds: PriceKind[] }>(`/prices/customers?counterparty=${encodeURIComponent(customer)}`).then((next) => { if (live) setOwn({ of: customer, ...next }) }).catch(() => { if (live) setOwn(null) })
    return () => { live = false }
  }, [customer])
  if (!customer || own?.of !== customer || own.kinds.length < 2) return null
  const chosen = asked?.of === customer ? asked.kindId : ""
  return { kinds: own.kinds, kind: own.kinds.find((one) => one.id === (chosen || own.kindId)) ?? null, asked: chosen && chosen !== own.kindId ? chosen : "", put: (kindId) => setAsked({ of: customer, kindId }) }
}

const cents = (text: string) => toUnits(readNumber(text) ?? "0", SCALE.price)
/** What an item costs by the kind the sale is written by. */
export const priceIn = (data: StepItems | null, itemId: string): string | undefined => data?.ownPrices?.[itemId] ?? (data?.items.find((one) => one.id === itemId)?.price || undefined)

export function SaleKind({ work, sale, data }: { work: DocumentWork; sale: SalePrices; data: StepItems | null }) {
  const t = useTranslations("erpWork.prices.sale")
  const words = useKindWords()
  const problemText = useErpProblem()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const { form, base, changeLine } = work
  if (!form || !sale.kind) return null
  const put = (prices: Record<string, string>) => form.lines.forEach((line) => { const price = prices[line.itemId]; if (price && cents(price) !== cents(line.price)) changeLine(line.key, { price: figure(price).replace(/\s/g, "") }) })
  const pick = async (kindId: string) => {
    setBusy(true)
    try {
      if (form.lines.length) {
        const query = new URLSearchParams({ organization: form.legalEntityId, warehouse: form.warehouseId, at: form.date, counterparty: form.counterpartyId, priceKind: kindId, own: [...new Set(form.lines.map((line) => line.itemId).filter(Boolean))].slice(0, 100).join(",") })
        put((await warehouseRequest<StepItems>(`${base}/goods?${query}`)).ownPrices ?? {})
      }
      sale.put(kindId)
      setOpen(false)
      setFailed("")
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const others = form.lines.filter((line) => { const price = data?.ownPrices?.[line.itemId]; return Boolean(price) && cents(price!) !== cents(line.price) })
  return (
    <div className="mb-5 space-y-3 rounded-2xl bg-primary/8 p-3.5" data-testid="sale-kind">
      <div className="flex flex-wrap items-center gap-3">
        <Picture name="price" size="sm" />
        <span className="min-w-0 flex-1 basis-48"><b className="block leading-snug" data-testid="sale-kind-name">{t("buys", { kind: words.name(sale.kind) })}</b><span className="block text-sm text-muted-foreground">{words.rule(sale.kind)}</span></span>
        <Button type="button" variant="outline" className="min-h-10 bg-card" aria-expanded={open} onClick={() => setOpen((now) => !now)} data-testid="sale-kind-other">{t("other")}</Button>
      </div>
      {open && <div className="flex flex-wrap items-center gap-2" data-testid="sale-kinds">{sale.kinds.map((one) => <Pill key={one.id} on={one.id === sale.kind!.id} onPress={() => void pick(one.id)} testId={`sale-kind-${one.id}`}>{words.name(one)}</Pill>)}{busy && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />}</div>}
      {!open && others.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-t border-primary/20 pt-3 text-sm" data-testid="sale-kind-differs"><span className="min-w-0 flex-1 basis-48">{t("differs", { count: others.length })}</span>
          <Button type="button" size="sm" variant="outline" className="min-h-9 bg-card" onClick={() => put(data!.ownPrices!)} data-testid="sale-kind-put">{t("put", { kind: words.name(sale.kind) })}</Button></div>
      )}
      {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
    </div>
  )
}

/** «Дешевле закупки»: said at the line to whoever sees what the goods were bought for. */
export function LineAtLoss({ work, line, no, bought, price, kindName }: { work: DocumentWork; line: FormLine; no: number; bought: string | undefined; price: string | undefined; kindName: string }) {
  const t = useTranslations("erpWork.prices.sale")
  const typed = readNumber(line.price)
  if (!bought || typed === null || !/[1-9]/.test(typed) || !work.form) return null
  const left = stays(typed, bought, line.vatRate, work.form.priceMode)
  if (left === null || !left.startsWith("-")) return null
  const better = price && cents(price) > toUnits(typed, SCALE.price) ? price : ""
  return (
    <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-destructive/8 px-3 py-2 text-sm font-semibold text-red-700 dark:text-red-300" role="status" data-testid={`line-loss-${no}`}>
      <span className="min-w-0 flex-1 basis-52">{t("loss", { bought: figure(bought) })}</span>
      {better && <Button type="button" size="sm" variant="outline" className="min-h-9 bg-card text-foreground" onClick={() => work.changeLine(line.key, { price: figure(better).replace(/\s/g, "") })} data-testid={`line-loss-put-${no}`}>{t("putPrice", { kind: kindName, price: figure(better) })}</Button>}
    </div>
  )
}

/** A receipt that brought something dearer leads to its new price; whoever does not set prices sees nothing. */
export function DearerOfReceipt({ itemIds }: { itemIds: readonly string[] }) {
  const t = useTranslations("erpWork.prices.receipt")
  const [count, setCount] = useState(0)
  const key = itemIds.join(",")
  useEffect(() => {
    let live = true
    const own = new Set(key.split(","))
    warehouseRequest<{ rows: DearerRow[] }>("/prices/dearer").then(({ rows }) => { if (live) setCount(rows.filter((row) => own.has(row.id)).length) }).catch(() => { /* the document is whole without it */ })
    return () => { live = false }
  }, [key])
  return count > 0 ? <Tile picture="price" name={t("name", { count })} text={t("text")} href={`${PRICES_ADDRESS}/rise`} testId="based-on-prices" /> : null
}
