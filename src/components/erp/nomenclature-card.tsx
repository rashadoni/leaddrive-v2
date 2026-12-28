"use client"

/**
 * The card of an item of «Номенклатура» (ERP card 012): the fields in the program's order — «Код НДС» seventh, after
 * «Единица», not required — and «Цены по умолчанию» beside them. «Продажа» is the CRM product's own price.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { History, Loader2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { ItemBarcodes } from "@/components/erp/item-barcodes"
import { SettingsPage } from "@/components/erp/settings-page"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Textarea } from "@/components/ui/textarea"
import { ITEM_KINDS, itemProblems, NEW_ITEM, USED_KINDS, VAT_RATES, type ItemFields, type ItemProblems, type VatRate } from "@/lib/erp/nomenclature"
import type { Folder, Item, NamedRow, Unit, VatRecord } from "@/lib/erp/nomenclature-store"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

const SELECT = "h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-60"
type Form = ItemFields & { vatRate: VatRate; price: string; purchasePrice: string }
interface Lists { units: Unit[]; groups: NamedRow[]; folders: Folder[] }

const empty = (folderId: string): Form => ({
  erpKind: NEW_ITEM.erpKind, name: "", fullName: "", sku: "", folderId, unit: NEW_ITEM.unit, vatCode: "", vatRate: NEW_ITEM.vatRate,
  nomenclatureGroupId: "", comment: "", price: "", purchasePrice: "",
})
const amount = (text: string) => {
  const cleaned = text.replace(/\s/g, "").replace(",", ".")
  return cleaned === "" ? null : Number(cleaned)
}
/** A folder named by its whole way, so two folders of one name are told apart. */
const folderPath = (folders: Folder[], id: string) => {
  const names: string[] = []
  for (let at = folders.find((one) => one.id === id); at; at = folders.find((one) => one.id === at?.parentId)) names.unshift(at.name)
  return names.join(" / ")
}

export function NomenclatureCard({ id }: { id: string | null }) {
  const t = useTranslations("erpNomenclature")
  const problemText = useErpProblem()
  const router = useRouter()
  const params = useSearchParams()
  /** A box was scanned that no item had the code of: the new one gets it (card 047e, rule B-613). */
  const barcode = id ? "" : params.get("barcode") ?? ""
  const [item, setItem] = useState<Item | null>(null)
  const [form, setForm] = useState<Form>(() => empty(params.get("folder") ?? ""))
  const [fullNameTouched, setFullNameTouched] = useState(false)
  const [lists, setLists] = useState<Lists | null>(null)
  const [may, setMay] = useState<{ mayWrite: boolean; seesCost: boolean; seesPrice: boolean } | null>(null)
  const [problems, setProblems] = useState<ItemProblems>({})
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState("")
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState(false)

  const take = useCallback((next: Item) => {
    setItem(next)
    setForm({
      erpKind: next.erpKind, name: next.name, fullName: next.fullName, sku: next.sku, folderId: next.folderId, unit: next.unit, vatCode: next.vatCode,
      vatRate: next.vatRate ?? NEW_ITEM.vatRate, nomenclatureGroupId: next.nomenclatureGroupId, comment: next.comment,
      price: String(next.price), purchasePrice: next.purchasePrice == null ? "" : String(next.purchasePrice),
    })
    setFullNameTouched(true)
  }, [])

  const load = useCallback(async () => {
    try {
      const [units, groups, folders, card] = await Promise.all([
        warehouseRequest<{ units: Unit[]; mayWrite: boolean; seesCost: boolean; seesPrice?: boolean }>("/units"),
        warehouseRequest<{ groups: NamedRow[] }>("/nomenclature-groups"),
        warehouseRequest<{ folders: Folder[] }>("/nomenclature/folders"),
        id ? warehouseRequest<{ item: Item }>(`/nomenclature/${id}`) : Promise.resolve(null),
      ])
      setLists({ units: units.units, groups: groups.groups, folders: folders.folders })
      setMay({ mayWrite: units.mayWrite, seesCost: units.seesCost, seesPrice: units.seesPrice !== false })
      if (card) take(card.item)
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [id, problemText, take])
  useEffect(() => { void load() }, [load])

  const set = (patch: Partial<Form>) => {
    setForm((now) => {
      const next = { ...now, ...patch }
      // «Полное наименование» follows «Наименование» until it is written by hand, as in the program.
      if (patch.name !== undefined && !fullNameTouched) next.fullName = patch.name
      return next
    })
  }
  const unitNames = useMemo(() => lists?.units.map((unit) => unit.name) ?? [], [lists])
  const shownProblems = tried ? { ...itemProblems(form, unitNames), ...problems } : problems
  const disabled = !may?.mayWrite || saving

  const save = async (close: boolean) => {
    setTried(true)
    const local = itemProblems(form, unitNames)
    const price = amount(form.price)
    const purchase = amount(form.purchasePrice)
    const money: ItemProblems = {}
    if (price !== null && (!Number.isFinite(price) || price < 0)) money.price = "required"
    if (purchase !== null && (!Number.isFinite(purchase) || purchase < 0)) money.purchasePrice = "required"
    if (Object.keys(local).length + Object.keys(money).length > 0) {
      setProblems(money)
      return
    }
    setSaving(true)
    setProblems({})
    const fields: ItemFields = {
      erpKind: form.erpKind, name: form.name, fullName: form.fullName, sku: form.sku, folderId: form.folderId, unit: form.unit,
      vatCode: form.vatCode, nomenclatureGroupId: form.nomenclatureGroupId, comment: form.comment,
    }
    try {
      if (!item) {
        const made = await warehouseRequest<{ id: string }>("/nomenclature", {
          method: "POST",
          body: { ...fields, vatRate: form.vatRate, price: price ?? 0, purchasePrice: may?.seesCost ? purchase : null },
        })
        if (barcode) await warehouseRequest("/barcodes", { method: "POST", body: { itemId: made.id, code: barcode } }).catch((error) => toast.error(problemText(error)))
        toast.success(t("saved"))
        router.push(close ? `/warehouse/nomenclature${form.folderId ? `?folder=${form.folderId}` : ""}` : `/warehouse/nomenclature/${made.id}`)
        return
      }
      const answer = await warehouseRequest<{ item: Item }>(`/nomenclature/${item.id}`, {
        method: "PATCH",
        body: {
          ...fields, updatedAt: item.updatedAt,
          ...(item.priceFromOffer || !may?.seesPrice ? {} : { price: price ?? 0 }),
          ...(may?.seesCost ? { purchasePrice: purchase } : {}),
        },
      })
      take(answer.item)
      toast.success(t("saved"))
      if (close) router.push(`/warehouse/nomenclature${form.folderId ? `?folder=${form.folderId}` : ""}`)
    } catch (error) {
      if (error instanceof ErpError && error.code === "ITEM_INVALID") setProblems(error.problems as ItemProblems)
      else setFailed(problemText(error))
    } finally {
      setSaving(false)
    }
  }

  const problem = (field: keyof ItemProblems) => {
    const code = shownProblems[field]
    return code ? <FieldProblem text={t(`problems.${code}`)} testId={`problem-${field}`} /> : null
  }
  const field = (name: keyof ItemProblems, label: ReactNode, control: ReactNode, hint?: ReactNode) => (
    <div className="grid gap-1.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-start sm:gap-4" data-field={name}>
      <Label htmlFor={`item-${name}`} className="sm:pt-2">{label}</Label>
      <div className="min-w-0">
        {control}
        {problem(name)}
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  )
  const outline = (name: keyof ItemProblems) => (shownProblems[name] ? PROBLEM_FIELD : "")

  if (failed && !lists) return <SettingsPage title={t("title")} back={{ href: "/warehouse/nomenclature", label: t("title") }}><p className="text-sm text-destructive" role="alert">{failed}</p></SettingsPage>
  if (!lists || !may || (id && !item)) return <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>

  const folderOptions = [{ value: "", label: t("noFolder") }, ...lists.folders.map((folder) => ({ value: folder.id, label: folderPath(lists.folders, folder.id) }))]
  const unitOptions = lists.units.map((unit) => ({ value: unit.name, label: unit.fullName && unit.fullName.toLocaleLowerCase("az") !== unit.name.toLocaleLowerCase("az") ? `${unit.name} — ${unit.fullName}` : unit.name }))
  const groupOptions = [{ value: "", label: t("noGroup") }, ...lists.groups.map((group) => ({ value: group.id, label: group.name }))]
  const unitKnown = !form.unit || unitNames.some((name) => name.toLocaleLowerCase("az") === form.unit.trim().toLocaleLowerCase("az"))

  return (
    <SettingsPage
      title={item ? item.name : t("newTitle")}
      description={t("cardSubtitle")}
      back={{ href: `/warehouse/nomenclature${form.folderId ? `?folder=${form.folderId}` : ""}`, label: t("title") }}
      actions={may.mayWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void save(true)} disabled={saving} data-testid="item-save-close">{saving && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("saveAndClose")}</Button>
          <Button variant="outline" onClick={() => void save(false)} disabled={saving} data-testid="item-save">{t("saveOnly")}</Button>
        </div>
      ) : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {barcode && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm" data-testid="item-with-code">{t("withCode", { code: barcode })}</p>}
      {item && !item.kindSaid && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{t("fromCrm")}</p>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <form className="space-y-4 rounded-xl border bg-card p-4 md:p-6" onSubmit={(event: FormEvent) => { event.preventDefault(); void save(false) }} data-testid="item-form">
          {field("erpKind", t("fields.erpKind"), (
            <select id="item-erpKind" className={cn(SELECT, outline("erpKind"))} value={form.erpKind} disabled={disabled} onChange={(event) => set({ erpKind: event.target.value as Form["erpKind"] })}>
              {ITEM_KINDS.map((kind) => <option key={kind} value={kind} disabled={!USED_KINDS.includes(kind)}>{t(`kinds.${kind}`)}{USED_KINDS.includes(kind) ? "" : ` — ${t("kindNotUsed")}`}</option>)}
            </select>
          ))}
          {field("name", <>{t("fields.name")} <span className="text-destructive">*</span></>, (
            <Input id="item-name" value={form.name} maxLength={200} disabled={disabled} className={outline("name")} onChange={(event) => set({ name: event.target.value })} />
          ))}
          {field("fullName", t("fields.fullName"), (
            <Textarea id="item-fullName" value={form.fullName} rows={2} disabled={disabled} className={outline("fullName")} onChange={(event) => { setFullNameTouched(true); set({ fullName: event.target.value }) }} />
          ))}
          {field("sku", t("fields.sku"), (
            <Input id="item-sku" value={form.sku} maxLength={80} disabled={disabled} className={outline("sku")} onChange={(event) => set({ sku: event.target.value })} />
          ))}
          {field("folderId", t("fields.folder"), (
            <SearchableSelect id="item-folderId" value={form.folderId} options={folderOptions} disabled={disabled} onValueChange={(folderId) => set({ folderId })} searchPlaceholder={t("searchPlaceholder")} noResultsLabel={t("nothingFound")} />
          ))}
          {field("unit", <>{t("fields.unit")} <span className="text-destructive">*</span></>, (
            <SearchableSelect id="item-unit" value={form.unit} options={unitKnown ? unitOptions : [{ value: form.unit, label: form.unit }, ...unitOptions]} disabled={disabled} onValueChange={(unit) => set({ unit })} searchPlaceholder={t("searchPlaceholder")} noResultsLabel={t("nothingFound")} />
          ), <Link href="/warehouse/units" className="underline">{t("unitsLink")}</Link>)}
          {field("vatCode", t("fields.vatCode"), (
            <Input id="item-vatCode" value={form.vatCode} maxLength={40} disabled={disabled} className={outline("vatCode")} onChange={(event) => set({ vatCode: event.target.value })} />
          ), t("vatCodeHint"))}
          {field("vatRate", t("fields.vatRate"), item ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium" data-testid="item-vat-now">{item.vatRate ? t(`rates.${item.vatRate}`) : t("rateNotSaid")}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => setHistory(true)} data-testid="vat-history"><History className="size-4" aria-hidden /> {t("history")}</Button>
            </div>
          ) : (
            <select id="item-vatRate" className={SELECT} value={form.vatRate} disabled={disabled} onChange={(event) => set({ vatRate: event.target.value as VatRate })}>
              {VAT_RATES.map((rate) => <option key={rate} value={rate}>{t(`rates.${rate}`)}</option>)}
            </select>
          ))}
          {field("nomenclatureGroupId", t("fields.group"), (
            <SearchableSelect id="item-nomenclatureGroupId" value={form.nomenclatureGroupId} options={groupOptions} disabled={disabled} onValueChange={(nomenclatureGroupId) => set({ nomenclatureGroupId })} searchPlaceholder={t("searchPlaceholder")} noResultsLabel={t("nothingFound")} />
          ), <Link href="/warehouse/nomenclature-groups" className="underline">{t("groupsLink")}</Link>)}
          {field("comment", t("fields.comment"), (
            <Textarea id="item-comment" value={form.comment} rows={2} disabled={disabled} className={outline("comment")} onChange={(event) => set({ comment: event.target.value })} />
          ))}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>

        {(may.seesPrice || may.seesCost) && <aside className="h-fit space-y-4 rounded-xl border bg-card p-4" data-testid="default-prices">
          <h2 className="font-semibold">{t("prices.title")}</h2>
          <div>
            <Label htmlFor="item-purchasePrice">{t("prices.purchase")}</Label>
            {may.seesCost ? (
              <>
                <div className="mt-1.5 flex items-center gap-2">
                  <Input id="item-purchasePrice" inputMode="decimal" value={form.purchasePrice} disabled={disabled} className={cn("min-w-0", problems.purchasePrice ? PROBLEM_FIELD : "")} onChange={(event) => set({ purchasePrice: event.target.value })} />
                  <span className="text-sm text-muted-foreground">{item?.currency}</span>
                </div>
                {problems.purchasePrice && <FieldProblem text={t("problems.money")} />}
              </>
            ) : <p className="mt-1 text-sm text-muted-foreground">{t("prices.purchaseHidden")}</p>}
          </div>
          <div>
            <Label htmlFor="item-price">{t("prices.sale")}</Label>
            <div className="mt-1.5 flex items-center gap-2">
              <Input id="item-price" inputMode="decimal" value={form.price} disabled={disabled || Boolean(item?.priceFromOffer)} className={cn("min-w-0", problems.price ? PROBLEM_FIELD : "")} onChange={(event) => set({ price: event.target.value })} />
              <span className="text-sm text-muted-foreground">{item?.currency}</span>
            </div>
            {problems.price && <FieldProblem text={t("problems.money")} />}
            <p className="mt-1 text-xs text-muted-foreground">{item?.priceFromOffer ? t("prices.byOffer") : t("prices.saleIsCatalog")}</p>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{t("prices.intoDocuments")}</p>
        </aside>}
      </div>
      {item && item.erpKind !== "services" && <ItemBarcodes itemId={item.id} />}
      {item && <VatHistory open={history} onOpenChange={setHistory} item={item} mayWrite={may.mayWrite} onChange={(vatHistory) => setItem({ ...item, vatHistory, vatRate: currentRate(vatHistory) })} />}
    </SettingsPage>
  )
}

/** The rate today in the reader's own day: the newest record not later than today, the one without a day the earliest. */
function currentRate(history: VatRecord[]): VatRate | null {
  const today = new Date().toISOString().slice(0, 10)
  return history.filter((record) => record.validFrom === null || record.validFrom <= today).sort((a, b) => ((a.validFrom ?? "") < (b.validFrom ?? "") ? 1 : -1))[0]?.rate ?? null
}

function VatHistory({ open, onOpenChange, item, mayWrite, onChange }: { open: boolean; onOpenChange: (open: boolean) => void; item: Item; mayWrite: boolean; onChange: (history: VatRecord[]) => void }) {
  const t = useTranslations("erpNomenclature")
  const locale = useLocale()
  const problemText = useErpProblem()
  const [adding, setAdding] = useState<{ rate: VatRate; validFrom: string } | null>(null)
  const [failed, setFailed] = useState("")
  const run = async (work: () => Promise<{ vatHistory: VatRecord[] }>) => {
    try {
      onChange((await work()).vatHistory)
      setAdding(null)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  const dateText = (day: string | null) => (day ? formatDate(day, locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : t("fromStart"))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader><DialogTitle>{t("historyTitle", { name: item.name })}</DialogTitle></DialogHeader>
      <DialogContent>
        {failed && <p className="mb-3 text-sm text-destructive" role="alert">{failed}</p>}
        <ul className="divide-y rounded-lg border" data-testid="vat-history-list">
          {item.vatHistory.length === 0 && <li className="px-3 py-2.5 text-sm text-muted-foreground">{t("historyEmpty")}</li>}
          {item.vatHistory.map((record) => (
            <li key={record.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
              <span>{dateText(record.validFrom)}</span>
              <span className="font-medium">{t(`rates.${record.rate}`)}</span>
              {mayWrite && record.validFrom !== null
                ? <Button size="icon" variant="ghost" aria-label={t("remove")} onClick={() => void run(() => warehouseRequest<{ vatHistory: VatRecord[] }>(`/nomenclature/${item.id}/vat/${record.id}`, { method: "DELETE" }))}><Trash2 className="size-4" aria-hidden /></Button>
                : <span className="w-9" />}
            </li>
          ))}
        </ul>
        {mayWrite && adding && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="rate-from">{t("rateFrom")}</Label>
              <Input id="rate-from" type="date" className="mt-1.5" value={adding.validFrom} onChange={(event) => setAdding({ ...adding, validFrom: event.target.value })} />
            </div>
            <div>
              <Label htmlFor="rate-value">{t("fields.vatRate")}</Label>
              <select id="rate-value" className={cn(SELECT, "mt-1.5")} value={adding.rate} onChange={(event) => setAdding({ ...adding, rate: event.target.value as VatRate })}>
                {VAT_RATES.map((rate) => <option key={rate} value={rate}>{t(`rates.${rate}`)}</option>)}
              </select>
            </div>
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        {mayWrite && !adding && <Button variant="outline" onClick={() => setAdding({ rate: NEW_ITEM.vatRate, validFrom: new Date().toISOString().slice(0, 10) })} data-testid="vat-add">{t("historyCreate")}</Button>}
        {mayWrite && adding && (
          <Button disabled={!adding.validFrom} onClick={() => void run(() => warehouseRequest<{ vatHistory: VatRecord[] }>(`/nomenclature/${item.id}/vat`, { method: "POST", body: { rate: adding.rate, validFrom: adding.validFrom } }))}>{t("save")}</Button>
        )}
        <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("close")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
