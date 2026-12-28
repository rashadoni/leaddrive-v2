"use client"

/** The pieces the screens of «Из цеха на склад» share (ERP card 047a; the owner's pictures docs/mockups/erp-production). */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus, X } from "lucide-react"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export const some = (text: string | null | undefined) => Boolean(text && /[1-9]/.test(text))
/** «19.200», «m²» → «19,2 m²». */
export const withUnit = (quantity: string, unit: string) => `${plainQuantity(quantity).replace(/^-/, "−")}${unit ? ` ${unit}` : ""}`

/** How much of what is there will go: the whole bar is the warehouse, the orange of it — what leaves; red — it is not enough. */
export function StockBar({ needed, stock }: { needed: string; stock: string }) {
  const asked = toUnits(needed, SCALE.quantity), there = toUnits(stock, SCALE.quantity)
  const short = asked > there
  const width = asked <= 0n ? 0 : short ? (there <= 0n ? 0 : Number((there * 100n) / asked)) : Math.max(2, Number((asked * 100n) / there))
  return <span className={cn("block h-2 w-full overflow-hidden rounded-full", short ? "bg-destructive/15" : "bg-emerald-600/25")} aria-hidden><span className={cn("block h-full rounded-full", short ? "bg-destructive" : "bg-primary")} style={{ width: `${width}%` }} /></span>
}

export interface Named { id: string; name: string; unit: string }
/** Goods found by a name, as cards to press; nothing found — it can be made here, when the person may. */
export function GoodsSearch({ label, first = [], onPick, onClose, makes, testId }: {
  label: string; /** Offered before anything is typed. */ first?: readonly (Named & { note?: string })[]; onPick: (item: Named) => void; onClose?: () => void; /** The kind a new item gets; without it none is made here. */ makes?: "product" | "goods"; testId: string
}) {
  const t = useTranslations("erpWork.production.find")
  const problemText = useErpProblem()
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; items: Named[] } | null>(null)
  const [failed, setFailed] = useState("")
  const [making, setMaking] = useState(false)
  const [unit, setUnit] = useState("ədəd")
  const text = search.trim()
  useEffect(() => {
    if (!text) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ items: Named[] }>(`/nomenclature?search=${encodeURIComponent(text)}&document=writeoff`).then(({ items }) => { if (live) { setFound({ of: text, items: items.slice(0, 12) }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [problemText, text])
  const make = async () => {
    setMaking(true)
    setFailed("")
    try {
      const { id } = await warehouseRequest<{ id: string }>("/nomenclature", { method: "POST", body: { erpKind: makes, name: text, fullName: "", sku: "", folderId: "", unit: unit.trim() || "ədəd", vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null } })
      onPick({ id, name: text, unit: unit.trim() || "ədəd" })
    } catch (error) { setFailed(problemText(error)) } finally { setMaking(false) }
  }
  const shown: readonly (Named & { note?: string })[] = text ? (found?.of === text ? found.items : []) : first
  const waits = Boolean(text) && found?.of !== text && !failed
  const absent = Boolean(text) && found?.of === text && !found.items.some((one) => one.name.trim().toLocaleLowerCase("az") === text.toLocaleLowerCase("az"))
  return (
    <div className="space-y-3 rounded-2xl border-2 border-primary/50 bg-card p-3.5" data-testid={testId}>
      <div className="flex items-center gap-2">
        <Input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder={label} aria-label={label} className="h-12 text-base" autoComplete="off" data-testid={`${testId}-input`} />
        {waits && <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
        {onClose && <Button type="button" variant="ghost" className="size-11 shrink-0 p-0" onClick={onClose} aria-label={t("close")} title={t("close")}><X className="size-5" aria-hidden /></Button>}
      </div>
      {shown.length > 0 && <ul className="grid gap-2 @[40rem]:grid-cols-2 @[64rem]:grid-cols-3">{shown.map((one) => (
        <li key={one.id}><button type="button" onClick={() => onPick(one)} className="flex min-h-16 w-full items-center gap-3 rounded-xl bg-muted/60 p-2.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`${testId}-${one.id}`}>
          <Badge name={one.name} size="sm" /><span className="min-w-0"><b className="block break-words leading-snug">{one.name}</b><span className="block text-sm text-muted-foreground">{one.note ?? one.unit}</span></span>
        </button></li>
      ))}</ul>}
      {text && found?.of === text && !found.items.length && <p className="text-muted-foreground" data-testid={`${testId}-none`}>{t("none")}</p>}
      {makes && absent && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-xl bg-primary/8 p-3">
          <span className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{text}</b><span className="block text-sm text-muted-foreground">{t("makeText")}</span></span>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">{t("unit")}<Input value={unit} onChange={(event) => setUnit(event.target.value)} className="h-11 w-24" data-testid={`${testId}-unit`} /></label>
          <Button type="button" variant="outline" className="min-h-11 bg-card" disabled={making} onClick={() => void make()} data-testid={`${testId}-make`}>{making ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />} {t("make")}</Button>
        </div>
      )}
      {failed && <p className="text-sm font-semibold text-red-700 dark:text-red-300" role="alert">{failed}</p>}
    </div>
  )
}

/** One of the goods in «Что изменится на складе?»: what was and what will be. */
export function Flow({ name, was, now, by, up = false, bad = false, testId }: { name: string; was: string; now: string; by: string; up?: boolean; bad?: boolean; testId?: string }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-2xl p-2.5", up ? "bg-emerald-600/12" : bad ? "bg-destructive/10" : "bg-muted/60")} data-testid={testId}>
      <Badge name={name || "?"} size="sm" />
      <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{name}</b><span className="block text-sm tabular-nums text-muted-foreground">{was} → <span className={cn("font-semibold", bad ? "text-red-700 dark:text-red-300" : "text-foreground")}>{now}</span></span></span>
      <b className={cn("shrink-0 whitespace-nowrap text-lg tabular-nums", up && "text-emerald-800 dark:text-emerald-300", bad && "text-red-700 dark:text-red-300")}>{by}</b>
    </li>
  )
}

/** A line of a sum: what it is, and how much. */
export const SumLine = ({ name, children, strong = false, testId }: { name: ReactNode; children: ReactNode; strong?: boolean; testId?: string }) => (
  <p className={cn("flex items-baseline justify-between gap-3", strong ? "text-[1.05rem] font-bold" : "text-muted-foreground")} data-testid={testId}><span className="min-w-0 break-words">{name}</span><b className={cn("shrink-0 whitespace-nowrap tabular-nums", strong ? "text-lg font-extrabold" : "font-bold text-foreground")}>{children}</b></p>
)
