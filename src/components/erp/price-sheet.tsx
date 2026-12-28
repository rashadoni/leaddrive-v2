"use client"

/** «Cədvəl» of «Цены»: prices are typed one under another — the only quick way to give hundreds of goods a price of their own —, and go in together from one day. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { figure } from "@/components/erp/payment-parts"
import { DayChoice, isLoss, useFrom } from "@/components/erp/price-parts"
import type { PricesAnswer } from "@/components/erp/prices"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { RETAIL, stays, type PriceKind } from "@/lib/erp/prices"
import type { PriceRow, Written } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

/** What a field says: a price, nothing written, the rule again (an own price rubbed out), or no price at all. */
const readPrice = (text: string): string | null => { const read = readNumber(text); return read !== null && !read.startsWith("-") && toUnits(read, SCALE.price) > 0n ? fromUnits(toUnits(read, SCALE.price), SCALE.price) : null }

export function PriceSheet({ data, kind, onWritten }: { data: PricesAnswer; kind: PriceKind; onWritten: (written: Written) => void }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const since = useFrom(data.today)
  const [typed, setTyped] = useState<Record<string, { row: PriceRow; text: string }>>({})
  const [from, setFrom] = useState(data.today)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const news = Object.values(typed).flatMap(({ row, text }) => {
    const price = readPrice(text)
    if (!text.trim()) return row.own && kind.id !== RETAIL ? [{ row, price: null, wrong: false }] : []
    return price === row.price ? [] : [{ row, price, wrong: price === null }]
  })
  const wrong = new Set(news.filter((one) => one.wrong).map((one) => one.row.id)), ready = news.filter((one) => !one.wrong)
  const write = async () => {
    setBusy(true)
    try { onWritten(await warehouseRequest<Written>("/prices", { method: "POST", body: { kindId: kind.id, from, prices: ready.map(({ row, price }) => ({ itemId: row.id, price })) } })) } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  return (
    <div data-testid="price-sheet">
      {data.rows.length > 0 && <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-muted/60 text-left text-muted-foreground"><tr>{["item", "unit", "bought", "price", "stays"].filter((one) => data.seesCost || (one !== "bought" && one !== "stays")).map((one) => <th key={one} scope="col" className={cn("px-3 py-2 font-semibold", one !== "item" && one !== "unit" && "text-right")}>{t(`sheet.${one}`)}</th>)}</tr></thead>
          <tbody className="divide-y">
            {data.rows.map((row) => {
              const text = typed[row.id]?.text, price = text === undefined ? row.price : readPrice(text), left = text === undefined ? row.stays : stays(price, row.purchase, row.rate, data.mode)
              return (
                <tr key={row.id} data-testid={`sheet-${row.id}`}>
                  <td className="px-3 py-1.5 font-medium">{row.name}</td><td className="px-3 py-1.5 text-muted-foreground">{row.unit}</td>
                  {data.seesCost && <td className="px-3 py-1.5 text-right tabular-nums">{row.purchase ? figure(row.purchase) : "—"}</td>}
                  <td className="px-3 py-1.5 text-right"><Input inputMode="decimal" autoComplete="off" disabled={row.byOffer} value={text ?? (row.price ? figure(row.price) : "")} placeholder={t("noPrice")} aria-label={t("sheet.priceOf", { name: row.name })} aria-invalid={wrong.has(row.id)} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setTyped((now) => ({ ...now, [row.id]: { row, text: event.target.value } }))}
                    className={cn("ml-auto h-9 w-28 text-right tabular-nums", text !== undefined && news.some((one) => one.row.id === row.id) && "border-primary bg-primary/8 font-bold", wrong.has(row.id) && "border-destructive")} data-testid={`sheet-price-${row.id}`} /></td>
                  {data.seesCost && <td className={cn("px-3 py-1.5 text-right font-semibold tabular-nums", isLoss(left) && "text-red-700 dark:text-red-300")}>{left ? figure(left) : "—"}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>}
      {wrong.size > 0 && <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid="sheet-wrong">{t("sheet.wrong", { count: wrong.size })}</p>}
      {ready.length > 0 && (
        <div className="mt-4 grid items-end gap-4 rounded-2xl bg-muted/60 p-4 @[64rem]:grid-cols-[minmax(0,1fr)_20rem]" data-testid="sheet-foot">
          <div><h3 className="mb-2 font-bold">{t("from.name")}</h3><DayChoice today={data.today} value={from} onChange={setFrom} /></div>
          <Button className="min-h-13 w-full text-base font-semibold" disabled={busy || wrong.size > 0} onClick={() => void write()} data-testid="sheet-write">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("put", { since: since(from), count: ready.length })}</Button>
        </div>
      )}
      {failed && <p className="mt-2 text-destructive" role="alert" data-testid="sheet-failed">{failed}</p>}
    </div>
  )
}
