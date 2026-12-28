"use client"

/**
 * «Есть ли на складе?» on the card of a deal, a quote or an invoice (ERP card 047f, rules B-622–B-626): the shelf of each of its goods, one press that keeps them for
 * the customer until a day, and — once kept — the way on: a sale, a longer day, free. Drawn only for whoever sees the warehouse, and only where goods are asked for.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronDown, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { withUnit } from "@/components/erp/production-parts"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { DayChoice, KeptBar } from "@/components/erp/reserve-parts"
import { Badge, BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { dayAfter, untilProblem, type ReserveSource } from "@/lib/erp/reserve"
import type { KeepSheet } from "@/lib/erp/reserve-store"
import { cn } from "@/lib/utils"

export type KeepAnswer = KeepSheet & { mayKeep: boolean; mayAsk: boolean }
const units = (text: string) => toUnits(text, SCALE.quantity)
const least = (a: string, b: string) => (units(a) < units(b) ? a : b)
const less = (a: string, b: string) => { const left = units(a) - units(b); return fromUnits(left > 0n ? left : 0n, SCALE.quantity) }
const some = (text: string) => units(text) > 0n
/** The goods in one number, when they are counted in one unit; else by how many kinds. */
export function useHowMuch() {
  const t = useTranslations("erpWork.reserve")
  return (lines: readonly { quantity: string; unit: string }[]) => {
    const kinds = new Set(lines.map((line) => line.unit))
    return kinds.size === 1 ? withUnit(fromUnits(lines.reduce((sum, line) => sum + units(line.quantity), 0n), SCALE.quantity), lines[0].unit) : t("kinds", { count: lines.length })
  }
}
export const saleHref = (row: { id: string; source: { kind: ReserveSource; id: string } | null }) => `${DOCUMENT_PAGES.sale}/new?${row.source?.kind === "invoice" ? `invoice=${encodeURIComponent(row.source.id)}` : `reservation=${encodeURIComponent(row.id)}`}`

export function KeepGoods({ kind, id, className }: { kind: ReserveSource; id: string; className?: string }) {
  const has = useOrgModules().has("warehouse")
  const [sheet, setSheet] = useState<KeepAnswer | null>(null)
  const read = useCallback(async () => { setSheet(await warehouseRequest<KeepAnswer>(`/reserved/sheet?${new URLSearchParams({ kind, id })}`)) }, [id, kind])
  useEffect(() => {
    if (!has) return
    let live = true
    warehouseRequest<KeepAnswer>(`/reserved/sheet?${new URLSearchParams({ kind, id })}`).then((next) => { if (live) setSheet(next) }).catch(() => { if (live) setSheet(null) })
    return () => { live = false }
  }, [has, id, kind])
  // A deal of services, or a company whose warehouse has no shelf yet: there is nothing to keep.
  if (!has || !sheet || !sheet.lines.length || !sheet.place) return null
  return <Sheet sheet={sheet} onChanged={read} className={className} />
}

function Sheet({ sheet, onChanged, className }: { sheet: KeepAnswer; onChanged: () => Promise<void>; className?: string }) {
  const t = useTranslations("erpWork.reserve")
  const problemText = useErpProblem()
  const howMuch = useHowMuch()
  const { day } = useDays()
  const { reservation, lines, source, place } = sheet
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const [until, setUntil] = useState(() => dayAfter(sheet.today, Math.min(7, sheet.days)))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const kept = lines.filter((line) => some(line.mine)), can = lines.map((line) => ({ quantity: least(line.needed, line.free), unit: line.unit })).filter((line) => some(line.quantity))
  const short = lines.map((line) => ({ ...line, missing: less(line.needed, reservation ? line.mine : line.free) })).filter((line) => some(line.missing))
  const run = async (press: () => Promise<unknown>, said: string) => {
    setBusy(true)
    setFailed("")
    try {
      await press()
      await onChanged()
      setAsking(false)
      setOpen(true)
      toast.success(said)
    } catch (error) {
      setFailed(problemText(error))
      // A colleague was quicker: what stands now is shown.
      if (error instanceof ErpError && error.status === 409) await onChanged().catch(() => {})
    } finally {
      setBusy(false)
    }
  }
  // The whole of what the deal asks for is promised: what is not there yet stands behind the customer when it comes.
  const keep = () => run(() => warehouseRequest("/reserved", { method: "POST", body: { source: { kind: source.kind, id: source.id }, ...place, until, items: lines.map((line) => ({ itemId: line.itemId, quantity: line.needed })) } }), t("done.kept", { day: day(until) }))
  const prolong = () => run(() => warehouseRequest(`/reserved/${reservation!.id}`, { method: "PUT", body: { until } }), t("done.longer", { day: day(until) }))
  const letGo = () => run(() => warehouseRequest(`/reserved/${reservation!.id}`, { method: "DELETE" }), t("done.free"))
  const title = reservation ? t("keptTitle", { amount: kept.length ? howMuch(kept.map((line) => ({ quantity: line.mine, unit: line.unit }))) : t("nothingYet"), day: day(reservation.until) }) : short.length ? t("shortTitle", { count: short.length, all: lines.length }) : t("enoughTitle")
  return (
    <section className={cn(BLOCK, "@container", className)} data-testid="keep-goods" data-kept={Boolean(reservation)}>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <Picture name="reserve" />
        <button type="button" onClick={() => setOpen((now) => !now)} aria-expanded={open} className="min-w-0 flex-1 basis-56 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="keep-open">
          <span className="block text-lg font-bold leading-tight">{title}</span>
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">{t(open ? "hide" : "show")} <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden /></span>
        </button>
        {sheet.mayKeep && (reservation ? (
          <span className="flex flex-wrap gap-2">
            <Button asChild className="min-h-11"><Link href={saleHref({ id: reservation.id, source })} data-testid="keep-sell">{t("sell")}</Link></Button>
            <Button variant="outline" className="min-h-11" onClick={() => { setAsking((now) => !now); setOpen(true) }} disabled={busy} aria-expanded={asking} data-testid="keep-longer">{t("longer")}</Button>
            <Button variant="outline" className="min-h-11" onClick={() => void letGo()} disabled={busy} data-testid="keep-free">{t("letGo")}</Button>
          </span>
        ) : <Button className="min-h-11 max-sm:w-full" onClick={() => { setAsking((now) => !now); setOpen(true) }} disabled={busy} aria-expanded={asking} data-testid="keep-ask">{t("keep")}</Button>)}
      </div>
      {failed && <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="keep-failed">{failed}</p>}
      {asking && sheet.mayKeep && (
        <div className="mt-4 space-y-3.5 rounded-2xl border-2 border-primary bg-primary/5 p-4" data-testid="keep-asking">
          <div><h3 className="text-lg font-bold leading-tight">{t(reservation ? "howLonger" : "howLong")}</h3><p className="text-sm text-muted-foreground">{t("howLongMeans")}</p></div>
          {!sheet.counterpartyId ? <p className="font-semibold" data-testid="keep-no-customer">{t("noCustomer")}</p> : (
            <>
              <DayChoice today={sheet.today} most={sheet.days} value={until} onChange={setUntil} />
              <div className="flex flex-wrap gap-2">
                <Button className="min-h-11" onClick={() => void (reservation ? prolong() : keep())} disabled={busy || untilProblem(sheet.today, until, sheet.days) !== null} data-testid="keep-confirm">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {reservation ? t("confirmLonger", { day: day(until) }) : can.length ? t("confirm", { amount: howMuch(can) }) : t("confirmWait")}</Button>
                <Button variant="ghost" className="min-h-11" onClick={() => setAsking(false)}>{t("notNow")}</Button>
              </div>
            </>
          )}
        </div>
      )}
      {open && (
        <ul className="mt-3" data-testid="keep-lines">
          {lines.map((line) => {
            const missing = less(line.needed, reservation ? line.mine : line.free)
            return (
              <li key={line.itemId} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 border-t py-3 first:border-t-0 @[44rem]:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,20rem)_7rem]" data-line={line.itemId}>
                <Badge name={line.name} size="sm" />
                <span className="min-w-0"><b className="block break-words leading-snug">{line.name}</b><span className="text-sm text-muted-foreground">{t("needed", { amount: withUnit(line.needed, line.unit) })}</span></span>
                <span className="justify-self-end @[44rem]:order-last"><Tag tone={some(missing) ? "bad" : "good"}>{some(missing) ? t(reservation ? "waiting" : "missing", { amount: withUnit(missing, line.unit) }) : t(reservation ? "keptTag" : "enough")}</Tag></span>
                <div className="col-span-full @[44rem]:col-span-1"><KeptBar mine={line.mine} others={line.others} free={less(line.free, line.mine)} unit={line.unit} /></div>
              </li>
            )
          })}
        </ul>
      )}
      {open && short.length > 0 && (
        <p className="mt-1 text-sm text-muted-foreground" data-testid="keep-short">{t(reservation ? "comesItself" : "shortMeans")}{sheet.mayAsk && <> <Link href="/warehouse/supply" className="font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("order")}</Link></>}</p>
      )}
    </section>
  )
}
