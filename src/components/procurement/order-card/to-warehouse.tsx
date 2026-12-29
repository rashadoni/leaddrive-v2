"use client"

/** «Anbara qəbul et»: how much came and which item of the warehouse each line is. Asked once — the next order of this supplier knows. */
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Check, Loader2, Plus, Search } from "lucide-react"
import { toast } from "sonner"
import { Badge, Picture } from "@/components/erp/work-parts"
import { formatQuantity } from "@/components/procurement/format"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { typedPrice } from "@/lib/procurement/inquiry/rules"
import type { Receiving, ReceivingLine } from "@/lib/procurement/stock-receipt"
import { cn } from "@/lib/utils"

type Item = NonNullable<ReceivingLine["item"]>
interface Came { quantity: string; item: Item | null; off: boolean }
const SELECT = "h-12 w-full rounded-xl border bg-background px-3 text-base"
const REFUSED = ["CURRENCY", "STATUS", "ITEM_NOT_FOUND", "WAREHOUSE_OFF"]

export function ToWarehouse({ open, onOpenChange, orderId, receiving }: { open: boolean; onOpenChange: (open: boolean) => void; orderId: string; receiving: Receiving }) {
  const t = useTranslations("procurement.toWarehouse")
  const locale = useLocale()
  const router = useRouter()
  const [came, setCame] = useState<Record<string, Came>>({})
  const [place, setPlace] = useState({ warehouse: "", organization: "" })
  const [picking, setPicking] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setCame(Object.fromEntries(receiving.lines.map((line) => [line.id, { quantity: String(line.due), item: line.item, off: false }])))
    setPlace({ warehouse: receiving.warehouses[0]?.id ?? "", organization: receiving.organizations[0]?.id ?? "" })
    setPicking(null); setWrong(null)
    // Filled once per opening: a fresh reading must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const change = (id: string, part: Partial<Came>) => { setWrong(null); setCame((now) => ({ ...now, [id]: { ...now[id], ...part } })) }
  const ready = receiving.warehouses.length > 0 && receiving.organizations.length > 0
  const taken = receiving.lines.filter((line) => came[line.id] && !came[line.id].off)

  const save = async () => {
    const without = taken.find((line) => !came[line.id].item)
    if (without) { setWrong(without.id); setPicking(without.id); return }
    const empty = taken.find((line) => !(Number(typedPrice(came[line.id].quantity)) > 0))
    if (empty) { setWrong(empty.id); return }
    if (taken.length === 0) { setWrong("none"); return }
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/procurement/orders/${orderId}/receipt`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warehouseId: place.warehouse, legalEntityId: place.organization, lines: taken.map((line) => ({ orderItemId: line.id, itemId: came[line.id].item!.id, quantity: typedPrice(came[line.id].quantity) })) }),
      })
      const out = (await res.json().catch(() => ({}))) as { code?: string; data?: { href: string } }
      if (!res.ok || !out.data) { toast.error(t(`refused.${out.code && REFUSED.includes(out.code) ? out.code : "other"}` as never)); return }
      toast.success(t("done"))
      router.push(out.data.href)
    } catch { toast.error(t("refused.other")) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value) }} widthClassName="max-w-[46rem]" mobileFullscreen>
      <DialogHeader><div className="flex items-center gap-3.5"><Picture name="warehouse/receive" /><DialogTitle className="!text-xl !font-bold">{t("title")}</DialogTitle></div></DialogHeader>
      <DialogContent>
        {!ready ? <p className="py-6 text-muted-foreground" data-testid="to-warehouse-empty">{t("noWarehouse")}</p> : (
          <div className="grid gap-3" data-testid="to-warehouse">
            {(receiving.warehouses.length > 1 || receiving.organizations.length > 1) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {receiving.warehouses.length > 1 && <label className="grid gap-1.5 text-sm font-semibold">{t("warehouse")}<select className={SELECT} value={place.warehouse} data-testid="to-warehouse-place" onChange={(event) => setPlace({ ...place, warehouse: event.target.value })}>{receiving.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>}
                {receiving.organizations.length > 1 && <label className="grid gap-1.5 text-sm font-semibold">{t("organization")}<select className={SELECT} value={place.organization} onChange={(event) => setPlace({ ...place, organization: event.target.value })}>{receiving.organizations.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>}
              </div>
            )}
            {receiving.lines.map((line) => {
              const one = came[line.id]
              if (!one) return null
              return (
                <section key={line.id} data-testid={`to-warehouse-${line.id}`} className={cn("grid gap-3 rounded-2xl border-2 p-3.5", one.off ? "border-transparent bg-muted/60" : wrong === line.id ? "border-red-600" : one.item ? "border-emerald-600/60" : "border-border")}>
                  <div className="flex items-start gap-3">
                    <Badge name={line.name} /><div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{line.name}</b><span className="text-sm text-muted-foreground">{t("due", { count: `${formatQuantity(line.due, locale)}${line.unit ? ` ${line.unit}` : ""}` })}</span></div>
                    <Button type="button" variant="ghost" className="min-h-11 rounded-xl px-3" data-testid={`to-warehouse-off-${line.id}`} onClick={() => { change(line.id, { off: !one.off }); setPicking(null) }}>{t(one.off ? "came" : "notCame")}</Button>
                  </div>
                  {!one.off && <>
                    <div className="grid gap-3 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
                      <label className="grid gap-1.5 text-sm font-semibold">{t("quantity")}<Input inputMode="decimal" className="h-12 rounded-xl text-base" value={one.quantity} data-testid={`to-warehouse-quantity-${line.id}`} aria-invalid={wrong === line.id && one.item !== null || undefined} onChange={(event) => change(line.id, { quantity: event.target.value })} /></label>
                      <div className="grid gap-1.5"><span className="text-sm font-semibold">{t("item")}</span>
                        {one.item && picking !== line.id
                          ? <button type="button" className="flex min-h-12 items-center gap-2.5 rounded-xl border px-3 text-left hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`to-warehouse-item-${line.id}`} onClick={() => setPicking(line.id)}><Check className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{one.item.name}</span><span className="shrink-0 text-sm font-semibold text-primary">{t("change")}</span></button>
                          : picking !== line.id && <Button type="button" variant="outline" className="min-h-12 rounded-xl" data-testid={`to-warehouse-pick-${line.id}`} onClick={() => setPicking(line.id)}><Search className="mr-2 h-4 w-4" />{t("pick")}</Button>}
                      </div>
                    </div>
                    {picking === line.id && <ItemPicker line={line} onPick={(item) => { change(line.id, { item }); setPicking(null) }} />}
                    {one.item?.unit && line.unit && one.item.unit !== line.unit && <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t("unit", { order: line.unit, item: one.item.unit })}</p>}
                    {wrong === line.id && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400">{t(one.item ? "needQuantity" : "needItem")}</p>}
                  </>}
                </section>
              )
            })}
            {wrong === "none" && <p role="alert" className="font-semibold text-red-700 dark:text-red-400">{t("needLine")}</p>}
            <p className="text-sm text-muted-foreground">{t("draftText")}</p>
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11 rounded-xl" disabled={busy} onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
        {ready && <Button type="button" className="min-h-11 rounded-xl" disabled={busy} data-testid="to-warehouse-save" onClick={() => void save()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("save")}</Button>}
      </DialogFooter>
    </Dialog>
  )
}

/** The items of the warehouse by a word, or a new one named as the supplier names it. */
function ItemPicker({ line, onPick }: { line: ReceivingLine; onPick: (item: Item) => void }) {
  const t = useTranslations("procurement.toWarehouse")
  const [find, setFind] = useState(line.name.split(/[,(]/)[0].trim().slice(0, 40))
  const [items, setItems] = useState<Item[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      fetch(`/api/v1/warehouse/nomenclature?search=${encodeURIComponent(find.trim())}`).then(async (res) => { if (!res.ok) throw new Error(); return ((await res.json()) as { data: { items: Item[] } }).data.items })
        .then((found) => { if (live) { setItems(found.slice(0, 8)); setFailed(false) } }, () => { if (live) setFailed(true) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [find])
  const make = async () => {
    setBusy(true)
    try {
      const units = await fetch("/api/v1/warehouse/units").then(async (res) => ((await res.json()) as { data: { units: { name: string }[] } }).data.units.map((one) => one.name))
      const same = (one: string) => one.toLocaleLowerCase("az") === (line.unit ?? "").trim().toLocaleLowerCase("az")
      const unit = units.find(same) ?? units.find((one) => one === "ədəd") ?? units[0], name = line.name.slice(0, 100)
      const res = await fetch("/api/v1/warehouse/nomenclature", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ erpKind: "goods", name, fullName: "", sku: "", folderId: "", unit, vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null }) })
      const out = (await res.json()) as { data?: { id: string } }
      if (!res.ok || !out.data) throw new Error()
      onPick({ id: out.data.id, name, unit })
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-2 rounded-2xl bg-muted/60 p-3" data-testid={`item-picker-${line.id}`}>
      <Input autoFocus className="h-12 rounded-xl bg-background text-base" aria-label={t("pick")} value={find} onChange={(event) => setFind(event.target.value)} />
      {items?.map((item) => <button key={item.id} type="button" data-testid={`item-${item.id}`} className="flex min-h-11 items-center gap-3 rounded-xl bg-background px-3 text-left hover:ring-2 hover:ring-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onPick(item)}><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.name}</span>{item.unit && <span className="text-sm text-muted-foreground">{item.unit}</span>}</button>)}
      {items?.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t("nothing")}</p>}
      {failed && <p role="alert" className="px-1 text-sm font-medium text-red-700 dark:text-red-400">{t("refused.other")}</p>}
      <Button type="button" variant="outline" className="h-auto min-h-11 justify-start whitespace-normal rounded-xl text-left" disabled={busy} data-testid={`item-new-${line.id}`} onClick={() => void make()}>{busy ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" /> : <Plus className="mr-2 h-4 w-4 shrink-0" />}{t("newItem", { name: line.name })}</Button>
    </div>
  )
}
