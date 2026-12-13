"use client"

/**
 * The recipe of one piece: materials and stages in one sheet. The same sheet writes a new product and
 * the next version of one — the latter asks why, because in a year somebody will.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowUp, Loader2, Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { typedNumber } from "@/lib/clm/contract-documents"
import { costOf, materialLineCost, type Recipe } from "@/lib/manufacturing/recipe"
import { useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"
import { useOrgDefaultCurrency } from "@/lib/use-org-default-currency"
import type { WorkshopPerson } from "@/components/manufacturing/types"
import { cn } from "@/lib/utils"

interface MaterialRow { key: number; name: string; productId: string | null; quantity: string; unit: string; waste: string; price: string }
interface StageRow { key: number; name: string; minutes: string; assigneeId: string }
interface Suggestion { name: string; unit: string | null; unitCost: number | null; currency: string; productId: string | null }

let nextKey = 1
const typed = (value: number | null) => (value === null ? "" : String(value).replace(".", ","))
const emptyMaterial = (): MaterialRow => ({ key: nextKey++, name: "", productId: null, quantity: "", unit: "", waste: "", price: "" })
const emptyStage = (): StageRow => ({ key: nextKey++, name: "", minutes: "", assigneeId: "" })

export function SpecEditor({ spec, costs, hourlyRate, onSaved, onCancel, onDirty }: {
  /** Without it — a new product. */
  spec?: { id: string; name: string; version: number; unit: string | null; currency: string; recipe: Recipe; assignees: Record<string, string | null> }
  costs: boolean
  hourlyRate: number | null
  onSaved: (id: string) => void
  onCancel: () => void
  onDirty: (dirty: boolean) => void
}) {
  const t = useTranslations("manufacturing.specs")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [name, setName] = useState(spec?.name ?? "")
  const [unit, setUnit] = useState(spec?.unit ?? "")
  const [productId, setProductId] = useState("")
  const [products, setProducts] = useState<{ id: string; name: string; unit: string | null }[]>([])
  const [reason, setReason] = useState("")
  const [materials, setMaterials] = useState<MaterialRow[]>(() => spec
    ? spec.recipe.materials.map((row) => ({ key: nextKey++, name: row.name, productId: row.productId, quantity: typed(row.quantity), unit: row.unit ?? "", waste: row.wastePct ? typed(row.wastePct) : "", price: typed(row.unitCost) }))
    : [emptyMaterial()])
  const [stages, setStages] = useState<StageRow[]>(() => spec
    ? spec.recipe.stages.map((row) => ({ key: nextKey++, name: row.name, minutes: row.minutes ? String(row.minutes) : "", assigneeId: row.assigneeId ?? "" }))
    : [emptyStage()])
  const [people, setPeople] = useState<WorkshopPerson[]>([])
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [checked, setChecked] = useState(false)
  const [saving, setSaving] = useState(false)
  // A new recipe is priced in the organization's own currency; a version keeps its recipe's.
  const orgCurrency = useOrgDefaultCurrency()
  const currency = spec?.currency ?? orgCurrency ?? "AZN"

  useEffect(() => {
    let alive = true
    const read = <T,>(path: string, put: (data: T) => void) => workshopRequest<T>(path).then((data) => { if (alive) put(data) }).catch(() => undefined)
    void read<{ people: WorkshopPerson[] }>("/people", (data) => setPeople(data.people))
    void read<{ materials: Suggestion[] }>("/materials", (data) => setSuggestions(data.materials))
    return () => { alive = false }
  }, [])
  const isNew = !spec
  useEffect(() => {
    if (!isNew) return
    let alive = true
    fetch("/api/v1/products?active=1").then(async (res) => (res.ok ? res.json() : null)).then((body) => {
      const list = body?.data
      if (alive && Array.isArray(list)) setProducts(list.map((product: { id: string; name: string; unit?: string | null }) => ({ id: product.id, name: product.name, unit: product.unit ?? null })))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [isNew])

  const started = useRef(JSON.stringify([name, unit, reason, materials, stages]))
  const dirty = JSON.stringify([name, unit, reason, materials, stages]) !== started.current
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])

  const setMaterial = (key: number, patch: Partial<MaterialRow>) => setMaterials((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  const setStage = (key: number, patch: Partial<StageRow>) => setStages((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))

  /** A material named before brings its unit and, in the same currency, its price — into empty cells only. */
  const nameMaterial = (row: MaterialRow, value: string) => {
    const known = suggestions.find((item) => item.name === value)
    setMaterial(row.key, {
      name: value,
      ...(known ? {
        productId: known.productId,
        unit: row.unit || known.unit || "",
        price: row.price || (costs && known.currency === currency ? typed(known.unitCost) : ""),
      } : { productId: null }),
    })
  }

  // A row nobody wrote in is not a row.
  const usedMaterials = materials.filter((row) => row.name.trim() || row.quantity.trim() || row.price.trim())
  const usedStages = stages.filter((row) => row.name.trim() || row.minutes.trim())
  const wrong = useMemo(() => {
    const cells = new Map<string, string>()
    const bad = (id: string, text: string) => cells.set(id, text)
    if (isNew && !name.trim()) bad("spec-name", t("nameNeeded"))
    for (const row of usedMaterials) {
      if (!row.name.trim()) bad(`m-name-${row.key}`, t("fillName"))
      const quantity = typedNumber(row.quantity)
      if (quantity === null || !(quantity >= 0.0001)) bad(`m-quantity-${row.key}`, t("fillNumber"))
      const waste = typedNumber(row.waste)
      if (waste !== null && !(waste >= 0 && waste <= 100)) bad(`m-waste-${row.key}`, t("fillNumber"))
      const price = typedNumber(row.price)
      if (price !== null && !(price >= 0)) bad(`m-price-${row.key}`, t("fillNumber"))
    }
    if (usedStages.length === 0) bad(`s-name-${stages[0]?.key ?? 0}`, t("stageNeeded"))
    for (const row of usedStages) {
      if (!row.name.trim()) bad(`s-name-${row.key}`, t("fillName"))
      const minutes = typedNumber(row.minutes)
      if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 0 && minutes <= 10_080)) bad(`s-minutes-${row.key}`, t("fillNumber"))
    }
    if (!isNew && !reason.trim()) bad("spec-reason", t("whyNeeded"))
    return cells
  }, [isNew, name, reason, stages, t, usedMaterials, usedStages])

  const recipe: Recipe = {
    materials: usedMaterials.map((row) => ({ name: row.name.trim(), productId: row.productId, quantity: typedNumber(row.quantity) ?? 0, unit: row.unit.trim() || null, wastePct: typedNumber(row.waste) ?? 0, unitCost: typedNumber(row.price) })),
    stages: usedStages.map((row) => ({ name: row.name.trim(), minutes: typedNumber(row.minutes) ?? 0, assigneeId: row.assigneeId || null })),
  }
  const numbersFine = ![...wrong.keys()].some((id) => /quantity|waste|price|minutes/.test(id))
  const minutes = recipe.stages.reduce((sum, stage) => sum + stage.minutes, 0)
  const cost = numbersFine ? costOf({ materials: recipe.materials, minutes, hourlyRate }) : null

  async function save() {
    setChecked(true)
    const first = wrong.keys().next().value as string | undefined
    if (first) {
      const cell = document.getElementById(first)
      cell?.focus()
      cell?.scrollIntoView?.({ block: "center", behavior: "smooth" })
      return
    }
    setSaving(true)
    try {
      if (spec) {
        const data = await workshopRequest<{ version: number }>(`/specs/${spec.id}/versions`, { method: "POST", body: { basedOn: spec.version, reason: reason.trim(), recipe } })
        toast.success(t("applied", { version: data.version }))
        onSaved(spec.id)
      } else {
        const data = await workshopRequest<{ id: string }>("/specs", { method: "POST", body: { name: name.trim(), unit: unit.trim() || null, productId: productId || null, ...(orgCurrency ? { currency } : {}), recipe } })
        toast.success(t("created"))
        onSaved(data.id)
      }
    } catch (error) {
      toast.error(say.problem(error))
      setSaving(false)
    }
  }

  const cell = (id: string) => {
    const text = checked ? wrong.get(id) : undefined
    return { id, "aria-invalid": !!text, "aria-describedby": text ? `${id}-problem` : undefined, className: cn(text && "border-red-600") }
  }
  const under = (id: string) => checked && wrong.has(id) && <p id={`${id}-problem`} className="mt-1 text-[13px] font-medium text-red-700 dark:text-red-300">{wrong.get(id)}</p>
  /** The column's name above the cell on a phone, in the head row on a wide screen. */
  const small = (text: string) => <span className="mb-1 block text-[13px] text-muted-foreground lg:hidden" aria-hidden>{text}</span>
  const materialColumns = costs ? "lg:grid-cols-[minmax(0,1fr)_92px_84px_84px_96px_104px_36px]" : "lg:grid-cols-[minmax(0,1fr)_110px_100px_100px_36px]"

  return (
    <div className="space-y-4" data-testid="spec-editor">
      {isNew && (
        <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_110px]">
          <div><Label htmlFor="spec-name" className="mb-1.5 block">{t("name")}</Label><Input {...cell("spec-name")} maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />{under("spec-name")}</div>
          <div><Label htmlFor="spec-unit" className="mb-1.5 block">{t("unit")}</Label><Input id="spec-unit" maxLength={20} placeholder={tc("piece")} value={unit} onChange={(event) => setUnit(event.target.value)} /></div>
          {products.length > 0 && (
            <div className="sm:col-span-2">
              <Label htmlFor="spec-product" className="mb-1.5 block">{t("product")}</Label>
              <Select id="spec-product" value={productId} onChange={(event) => {
                const product = products.find((item) => item.id === event.target.value)
                setProductId(event.target.value)
                if (product) { setName((now) => now || product.name); setUnit((now) => now || product.unit || "") }
              }}>
                <option value="">{t("noProduct")}</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </Select>
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border bg-card">
        <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4"><h3 className="text-[17px] font-bold">{t("materials")}</h3><span className="text-[13px] text-muted-foreground">{t("perPiece")}</span></header>
        <datalist id="known-materials">{suggestions.map((item) => <option key={item.name} value={item.name} />)}</datalist>
        <div className="space-y-4 p-4 lg:space-y-2">
          <div className={cn("hidden gap-2 text-[13px] text-muted-foreground lg:grid", materialColumns)} aria-hidden>
            <span>{t("material")}</span><span>{t("quantity")}</span><span>{t("unit")}</span><span>{t("waste")}</span>{costs && <><span>{t("price")}, {currency}</span><span className="text-right">{t("sum")}</span></>}<span />
          </div>
          {materials.map((row) => {
            const used = usedMaterials.includes(row)
            const readable = !["quantity", "waste", "price"].some((name) => wrong.has(`m-${name}-${row.key}`))
            const sum = used && readable ? materialLineCost({ quantity: typedNumber(row.quantity) ?? 0, wastePct: typedNumber(row.waste) ?? 0, unitCost: typedNumber(row.price) }) : null
            return (
              <div key={row.key} data-testid="material-edit" className={cn("relative grid grid-cols-3 items-start gap-2 border-b pb-4 last:border-0 last:pb-0 lg:border-0 lg:pb-0", materialColumns)}>
                <div className="col-span-3 pr-11 lg:col-span-1 lg:pr-0">{small(t("material"))}<Input {...cell(`m-name-${row.key}`)} aria-label={t("material")} list="known-materials" maxLength={200} value={row.name} onChange={(event) => nameMaterial(row, event.target.value)} />{under(`m-name-${row.key}`)}</div>
                <div>{small(t("quantity"))}<Input {...cell(`m-quantity-${row.key}`)} aria-label={t("quantity")} inputMode="decimal" value={row.quantity} onChange={(event) => setMaterial(row.key, { quantity: event.target.value })} />{under(`m-quantity-${row.key}`)}</div>
                <div>{small(t("unit"))}<Input aria-label={t("unit")} maxLength={20} value={row.unit} onChange={(event) => setMaterial(row.key, { unit: event.target.value })} /></div>
                <div>{small(t("waste"))}<Input {...cell(`m-waste-${row.key}`)} aria-label={t("waste")} inputMode="decimal" placeholder="0" value={row.waste} onChange={(event) => setMaterial(row.key, { waste: event.target.value })} />{under(`m-waste-${row.key}`)}</div>
                {costs && (
                  <>
                    <div className="col-span-2 lg:col-span-1">{small(`${t("price")}, ${currency}`)}<Input {...cell(`m-price-${row.key}`)} aria-label={t("price")} inputMode="decimal" value={row.price} onChange={(event) => setMaterial(row.key, { price: event.target.value })} />{under(`m-price-${row.key}`)}</div>
                    <span className="self-end pb-2.5 text-right font-semibold tabular-nums lg:self-auto lg:pt-2.5">{say.money(sum)}</span>
                  </>
                )}
                <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-6 lg:static lg:top-auto" aria-label={t("removeMaterial", { name: row.name || t("material") })} onClick={() => setMaterials((rows) => rows.filter((item) => item.key !== row.key))}><X /></Button>
              </div>
            )
          })}
          {materials.length === 0 && <p className="text-sm text-muted-foreground">{t("noMaterials")}</p>}
          <Button type="button" variant="outline" size="sm" onClick={() => setMaterials((rows) => [...rows, emptyMaterial()])}><Plus />{t("addMaterial")}</Button>
        </div>
      </section>

      <section className="rounded-xl border bg-card">
        <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4"><h3 className="text-[17px] font-bold">{t("stages")}</h3><span className="text-[13px] text-muted-foreground">{t("perPiece")}</span></header>
        <div className="space-y-4 p-4 lg:space-y-2">
          <div className="hidden grid-cols-[30px_minmax(0,1fr)_100px_200px_76px] gap-2 text-[13px] text-muted-foreground lg:grid" aria-hidden><span /><span>{t("stage")}</span><span>{t("stageMinutes")}</span><span>{t("who")}</span><span /></div>
          {stages.map((row, index) => (
            <div key={row.key} data-testid="stage-edit" className="grid grid-cols-[30px_minmax(0,1fr)_76px] items-start gap-2 border-b pb-4 last:border-0 last:pb-0 lg:grid-cols-[30px_minmax(0,1fr)_100px_200px_76px] lg:border-0 lg:pb-0">
              <span className="grid size-[30px] place-items-center self-center rounded-full bg-muted text-sm font-bold text-muted-foreground lg:mt-1 lg:self-auto">{index + 1}</span>
              <div><Input {...cell(`s-name-${row.key}`)} aria-label={t("stage")} maxLength={120} value={row.name} onChange={(event) => setStage(row.key, { name: event.target.value })} />{under(`s-name-${row.key}`)}</div>
              <div className="col-span-2 col-start-2 row-start-2 grid grid-cols-[84px_minmax(0,1fr)] gap-2 lg:contents">
                <div>{small(t("stageMinutes"))}<Input {...cell(`s-minutes-${row.key}`)} aria-label={t("stageMinutes")} inputMode="numeric" value={row.minutes} onChange={(event) => setStage(row.key, { minutes: event.target.value })} />{under(`s-minutes-${row.key}`)}</div>
                <div>{small(t("who"))}
                  <Select aria-label={t("who")} value={row.assigneeId} onChange={(event) => setStage(row.key, { assigneeId: event.target.value })}>
                    <option value="">{tc("nobody")}</option>
                    {row.assigneeId && !people.some((person) => person.id === row.assigneeId) && <option value={row.assigneeId}>{spec?.assignees[row.assigneeId] ?? "—"}</option>}
                    {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                  </Select>
                </div>
              </div>
              <div className="col-start-3 row-start-1 flex justify-end lg:col-start-auto lg:row-start-auto">
                <Button type="button" variant="ghost" size="icon" disabled={index === 0} aria-label={t("moveUp", { name: row.name || t("stage") })} onClick={() => setStages((rows) => { const next = [...rows]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next })}><ArrowUp /></Button>
                <Button type="button" variant="ghost" size="icon" aria-label={t("removeStage", { name: row.name || t("stage") })} onClick={() => setStages((rows) => (rows.length === 1 ? [emptyStage()] : rows.filter((item) => item.key !== row.key)))}><X /></Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setStages((rows) => [...rows, emptyStage()])}><Plus />{t("addStage")}</Button>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-4">
        {!isNew && <div className="mb-4"><Label htmlFor="spec-reason" className="mb-1.5 block">{t("why")}</Label><Input {...cell("spec-reason")} maxLength={300} placeholder={t("whyExample")} value={reason} onChange={(event) => setReason(event.target.value)} />{under("spec-reason")}</div>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{costs ? t("totals", { materials: say.money(cost?.materials, currency), time: say.time(Number.isFinite(minutes) ? minutes : 0) }) : t("totalsPlain", { time: say.time(Number.isFinite(minutes) ? minutes : 0) })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>{tc("cancel")}</Button>
            <Button type="button" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="animate-spin" />}{isNew ? t("create") : t("apply")}</Button>
          </div>
        </div>
      </section>
    </div>
  )
}
