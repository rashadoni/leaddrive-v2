"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { PackageCheck, PanelsTopLeft, Plus, Store } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Panel } from "@/components/mtm/merch/merch-bits"
import { merchRequest, refusalKey, type MerchBoard } from "@/components/mtm/merch/merch-client"
import { MERCH_LEVELS, MERCH_PARTS, MERCH_SETTING, brandsOf, type MerchProduct } from "@/lib/mtm/merch/model"

const ICONS = { stock: PackageCheck, stands: Store, vinyl: PanelsTopLeft }

export function SettingsView({ board, onChanged }: { board: MerchBoard; onChanged: () => Promise<void> }) {
  const t = useTranslations("mtmMerch")
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<MerchProduct | null>(null)
  const act = async (answer: ReturnType<typeof merchRequest>) => {
    const result = await answer
    if (!result.ok) toast.error(t(refusalKey(result)))
    await onChanged()
    return result.ok
  }
  return (
    <div className="space-y-4">
      <Panel title={t("set.levels")} note={t("set.levelsNote")}>
        <ul className="mt-3 divide-y divide-border">
          {MERCH_PARTS.map((part) => {
            const Icon = ICONS[part]
            return (
              <li key={part} className="flex flex-wrap items-center gap-3 py-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1 basis-52"><span className="block font-semibold">{t(`tabs.${part}`)}</span><span className="block text-sm text-muted-foreground">{t(`set.what.${part}`)}</span></span>
                <span role="radiogroup" aria-label={t(`tabs.${part}`)} className="inline-flex gap-0.5 rounded-xl border border-border p-0.5">
                  {MERCH_LEVELS.map((level) => (
                    <button key={level} type="button" role="radio" aria-checked={board.levels[part] === level} data-crm-color-role="toggle" disabled={!board.mayManage}
                      onClick={() => { if (board.levels[part] !== level) void act(merchRequest("/api/v1/mtm/settings", "PUT", { [MERCH_SETTING[part]]: level })) }}
                      className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${board.levels[part] === level ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t(`level.${level}`)}</button>
                  ))}
                </span>
              </li>
            )
          })}
        </ul>
      </Panel>
      <Panel title={t("set.products")} note={t("set.productsNote")} actions={board.mayManage ? <Button onClick={() => setAdding(true)}><Plus aria-hidden="true" />{t("set.add")}</Button> : null}>
        {board.products.length ? brandsOf(board.products).map((brand) => (
          <div key={brand} className="mt-4">
            <h3 className="text-sm font-bold">{brand}</h3>
            <ul className="mt-1 divide-y divide-border">
              {board.products.filter((product) => product.brand === brand).map((product) => (
                <li key={product.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1 basis-52"><span className="block font-medium">{product.name}</span><span className="block text-xs text-muted-foreground">{product.category ?? t("set.noCategory")}</span></span>
                  {board.mayManage ? <><Button variant="outline" size="sm" onClick={() => setEditing(product)}>{t("set.change")}</Button><Button variant="ghost" size="sm" onClick={() => void act(merchRequest(`/products/${product.id}`, "DELETE"))}>{t("remove")}</Button></> : null}
                </li>
              ))}
            </ul>
          </div>
        )) : <p className="mt-6 pb-4 text-center text-sm text-muted-foreground">{t("set.noProducts")}</p>}
      </Panel>
      {adding ? <AddProducts board={board} onClose={() => setAdding(false)} onAdded={async (count) => { setAdding(false); toast.success(t("set.added", { count })); await onChanged() }} /> : null}
      {editing ? <ChangeProduct product={editing} onClose={() => setEditing(null)} onSave={async (input) => { if (await act(merchRequest(`/products/${editing.id}`, "PATCH", input))) setEditing(null) }} /> : null}
    </div>
  )
}

function Fields({ brand, category, brands, categories, onBrand, onCategory }: { brand: string; category: string; brands: string[]; categories: string[]; onBrand: (value: string) => void; onCategory: (value: string) => void }) {
  const t = useTranslations("mtmMerch")
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div><Label htmlFor="merch-brand">{t("col.brand")}</Label><Input id="merch-brand" list="merch-brands" maxLength={60} value={brand} onChange={(event) => onBrand(event.target.value)} className="mt-1.5" /><datalist id="merch-brands">{brands.map((value) => <option key={value} value={value} />)}</datalist></div>
      <div><Label htmlFor="merch-category">{t("col.category")}</Label><Input id="merch-category" list="merch-categories" maxLength={60} value={category} onChange={(event) => onCategory(event.target.value)} placeholder={t("set.categoryExample")} className="mt-1.5" /><datalist id="merch-categories">{categories.map((value) => <option key={value} value={value} />)}</datalist></div>
    </div>
  )
}

function ChangeProduct({ product, onClose, onSave }: { product: MerchProduct; onClose: () => void; onSave: (input: { name: string; brand: string; category: string | null }) => Promise<void> }) {
  const t = useTranslations("mtmMerch")
  const [name, setName] = useState(product.name)
  const [brand, setBrand] = useState(product.brand)
  const [category, setCategory] = useState(product.category ?? "")
  const lacks = !name.trim() || !brand.trim()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("set.changeTitle")}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-4">
        <div><Label htmlFor="merch-name">{t("col.product")}</Label><Input id="merch-name" maxLength={200} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5" /></div>
        <Fields brand={brand} category={category} brands={[]} categories={[]} onBrand={setBrand} onCategory={setCategory} />
        {lacks ? <p className="text-sm text-red-700 dark:text-red-400">{t("set.needNameBrand")}</p> : null}
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("cancel")}</Button><Button disabled={lacks} onClick={() => void onSave({ name: name.trim(), brand: brand.trim(), category: category.trim() || null })}>{t("save")}</Button></DialogFooter>
    </Dialog>
  )
}

type Found = { externalId: string; name: string; itemCode: string; added: boolean }

/** Tick products of one brand in the catalog; one that is not there is typed. */
function AddProducts({ board, onClose, onAdded }: { board: MerchBoard; onClose: () => void; onAdded: (count: number) => Promise<void> }) {
  const t = useTranslations("mtmMerch")
  const last = board.products.at(-1)
  const [brand, setBrand] = useState("")
  const [category, setCategory] = useState("")
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<{ from1c: boolean; available: boolean; items: Found[] } | null>(null)
  const [chosen, setChosen] = useState<Found[]>([])
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState("")
  useEffect(() => {
    let live = true
    const timer = setTimeout(async () => {
      const answer = await merchRequest<{ from1c: boolean; available: boolean; items: Found[] }>(`/catalog?q=${encodeURIComponent(query.trim())}`)
      if (live) setFound(answer.ok ? answer.data : { from1c: true, available: false, items: [] })
    }, 300)
    return () => { live = false; clearTimeout(timer) }
  }, [query])
  const toggle = (item: Found) => setChosen((before) => (before.some((row) => row.externalId === item.externalId) ? before.filter((row) => row.externalId !== item.externalId) : [...before, item]))
  const byHand = !chosen.length && query.trim().length > 1 && found !== null && !found.items.length
  async function save() {
    if (!chosen.length && !byHand) { setRefused(t("set.needProduct")); return }
    if (!brand.trim()) { setRefused(t("set.needBrand")); return }
    setBusy(true)
    const answer = await merchRequest<{ added: number }>("/products", "POST", { brand: brand.trim(), category: category.trim() || null, ...(byHand ? { name: query.trim() } : { externalIds: chosen.map((item) => item.externalId) }) })
    setBusy(false)
    if (answer.ok) await onAdded(answer.data.added)
    else setRefused(t(refusalKey(answer)))
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-2xl">
      <DialogHeader><DialogTitle>{t("set.add")}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-4">
        <div>
          <Label htmlFor="merch-search">{found?.from1c === false ? t("set.searchProducts") : t("set.search1c")}</Label>
          <Input id="merch-search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("set.searchExample")} className="mt-1.5" />
          {chosen.length ? <div className="mt-2 flex flex-wrap gap-1.5">{chosen.map((item) => <button key={item.externalId} type="button" onClick={() => toggle(item)} className="min-h-9 rounded-full border border-foreground px-3 text-left text-sm font-semibold">{item.name} <span aria-hidden="true">×</span><span className="sr-only">{t("remove")}</span></button>)}</div> : null}
          {found && !found.available ? <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{t("refusals.MTM_MERCH_CATALOG_UNAVAILABLE")}</p> : null}
          {found?.items.length ? (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
              {found.items.map((item) => (
                <li key={item.externalId}><label className={`flex min-h-11 items-center gap-3 px-3 py-2 text-sm ${item.added ? "text-muted-foreground" : "cursor-pointer"}`}><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={item.added} checked={item.added || chosen.some((row) => row.externalId === item.externalId)} onChange={() => toggle(item)} /><span className="min-w-0 flex-1">{item.name}</span>{item.added ? <span className="text-xs">{t("set.already")}</span> : null}</label></li>
              ))}
            </ul>
          ) : null}
          {byHand ? <p className="mt-2 text-sm text-muted-foreground">{t("set.byHand", { name: query.trim() })}</p> : null}
        </div>
        <Fields brand={brand} category={category} brands={brandsOf(board.products)} categories={[...new Set(board.products.flatMap((product) => (product.category ? [product.category] : [])))]} onBrand={(value) => {
          setBrand(value)
          const same = board.products.find((product) => product.brand === value.trim())
          if (same?.category && !category) setCategory(same.category)
        }} onCategory={setCategory} />
        {last && !brand ? <p className="text-sm text-muted-foreground">{t("set.brandHint")}</p> : null}
        {refused ? <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{refused}</p> : null}
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("cancel")}</Button><Button disabled={busy} onClick={() => void save()}>{t("set.addCount", { count: byHand ? 1 : chosen.length })}</Button></DialogFooter>
    </Dialog>
  )
}
