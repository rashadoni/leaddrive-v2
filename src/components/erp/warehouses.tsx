"use client"

/**
 * «Склады» (ERP card 013, rules B-208, B-209, B-210): the list in the program's columns with «Əsas olaraq istifadə et»,
 * and the card — the name, the kind, the person in charge with «Dəyişikliklərin tarixçəsi», the comment. The group, the
 * kind of prices and the other kinds of a warehouse are not in the first version.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { History, Loader2, Plus, Star, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { WAREHOUSE_LIMITS } from "@/lib/erp/warehouses"
import type { Warehouse, WarehouseRow } from "@/lib/erp/warehouses-store"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

const PANEL = { href: "/warehouse", label: "" }

export function WarehousesList() {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const [data, setData] = useState<{ warehouses: WarehouseRow[]; mainId: string | null; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    try {
      setData(await warehouseRequest("/warehouses"))
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [problemText])
  useEffect(() => { void load() }, [load])
  const makeMain = async (row: WarehouseRow) => {
    try {
      await warehouseRequest(`/warehouses/${row.id}/main`, { method: "POST" })
      toast.success(t("mainChosen", { name: row.name }))
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <SettingsPage title={t("warehouses.title")} description={t("warehouses.subtitle")} back={{ ...PANEL, label: t("panel") }}
      actions={data?.mayWrite ? <Button asChild data-testid="warehouse-create"><Link href="/warehouse/warehouses/new"><Plus className="size-4" aria-hidden /> {t("create")}</Link></Button> : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="warehouses-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5">{t("warehouses.columns.name")}</th>
                <th className="px-4 py-2.5 max-md:hidden">{t("warehouses.columns.code")}</th>
                <th className="px-4 py-2.5 max-md:hidden">{t("warehouses.columns.kind")}</th>
                <th className="px-4 py-2.5 max-lg:hidden">{t("warehouses.columns.retailPrices")}</th>
                <th className="px-4 py-2.5 max-lg:hidden">{t("warehouses.columns.comment")}</th>
                <th className="w-12 px-4 py-2.5"><span className="sr-only">{t("actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {data.warehouses.map((row) => {
                const main = row.id === data.mainId
                return (
                  <tr key={row.id} className="border-b last:border-b-0" data-warehouse={row.code}>
                    <td className="px-4 py-2.5">
                      <Link href={`/warehouse/warehouses/${row.id}`} className={cn("break-words hover:underline", main ? "font-semibold" : "font-medium")}>{row.name}</Link>
                      {main && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary" data-testid="main-mark">{t("main")}</span>}
                      <p className="mt-0.5 text-xs text-muted-foreground md:hidden">{row.code} · {t("kinds.wholesale")}</p>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums max-md:hidden">{row.code}</td>
                    <td className="px-4 py-2.5 max-md:hidden">{t(`kinds.${row.kind}`)}</td>
                    <td className="px-4 py-2.5 text-muted-foreground max-lg:hidden" />
                    <td className="px-4 py-2.5 text-muted-foreground max-lg:hidden"><span className="line-clamp-2">{row.comment}</span></td>
                    <td className="px-2 py-1.5 text-right">
                      {!main && (
                        <Button size="sm" variant="ghost" onClick={() => void makeMain(row)} data-testid={`make-main-${row.code}`} title={t("useAsMain")}>
                          <Star className="size-4" aria-hidden /><span className="max-sm:sr-only">{t("useAsMain")}</span>
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("warehouses.mainHint")}</p>
    </SettingsPage>
  )
}

interface Form { name: string; responsible: string; comment: string }

export function WarehouseCard({ id }: { id: string | null }) {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const router = useRouter()
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null)
  const [mayWrite, setMayWrite] = useState<boolean | null>(id ? null : true)
  const [form, setForm] = useState<Form>({ name: "", responsible: "", comment: "" })
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState("")
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState(false)
  const [removing, setRemoving] = useState(false)

  const take = useCallback((next: Warehouse) => {
    setWarehouse(next)
    setForm({ name: next.name, responsible: next.responsible ?? "", comment: next.comment })
  }, [])
  const load = useCallback(async () => {
    if (!id) {
      try {
        setMayWrite((await warehouseRequest<{ mayWrite: boolean }>("/warehouses")).mayWrite)
      } catch (error) {
        setFailed(problemText(error))
      }
      return
    }
    try {
      const answer = await warehouseRequest<{ warehouse: Warehouse; mayWrite: boolean }>(`/warehouses/${id}`)
      take(answer.warehouse)
      setMayWrite(answer.mayWrite)
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [id, problemText, take])
  useEffect(() => { void load() }, [load])

  const nameMissing = !form.name.trim()
  const save = async (close: boolean) => {
    setTried(true)
    if (nameMissing) return
    setSaving(true)
    try {
      if (!warehouse) {
        const made = await warehouseRequest<{ warehouse: Warehouse }>("/warehouses", { method: "POST", body: { name: form.name.trim(), comment: form.comment, responsible: form.responsible.trim() } })
        toast.success(t("saved"))
        router.push(close ? "/warehouse/warehouses" : `/warehouse/warehouses/${made.warehouse.id}`)
        return
      }
      const answer = await warehouseRequest<{ warehouse: Warehouse }>(`/warehouses/${warehouse.id}`, {
        method: "PATCH", body: { name: form.name.trim(), comment: form.comment, responsible: form.responsible.trim(), updatedAt: warehouse.updatedAt },
      })
      take(answer.warehouse)
      setFailed("")
      toast.success(t("saved"))
      if (close) router.push("/warehouse/warehouses")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setSaving(false)
    }
  }

  if (failed && mayWrite === null) return <SettingsPage title={t("warehouses.title")} back={{ href: "/warehouse/warehouses", label: t("warehouses.title") }}><p className="text-sm text-destructive" role="alert">{failed}</p></SettingsPage>
  if (mayWrite === null || (id && !warehouse)) return <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>
  const disabled = !mayWrite || saving
  const row = (name: string, label: ReactNode, control: ReactNode, extra?: ReactNode) => (
    <div className="grid gap-1.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-start sm:gap-4" data-field={name}>
      <Label htmlFor={`warehouse-${name}`} className="sm:pt-2">{label}</Label>
      <div className="min-w-0">{control}{extra}</div>
    </div>
  )

  return (
    <SettingsPage title={warehouse ? warehouse.name : t("warehouses.newTitle")} description={warehouse ? `${t("warehouses.columns.code")}: ${warehouse.code}` : t("warehouses.cardSubtitle")}
      back={{ href: "/warehouse/warehouses", label: t("warehouses.title") }}
      actions={mayWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void save(true)} disabled={saving} data-testid="warehouse-save-close">{saving && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("saveAndClose")}</Button>
          <Button variant="outline" onClick={() => void save(false)} disabled={saving} data-testid="warehouse-save">{t("saveOnly")}</Button>
          {warehouse && <Button variant="ghost" onClick={() => setRemoving(true)} aria-label={t("remove")}><Trash2 className="size-4" aria-hidden /></Button>}
        </div>
      ) : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      <form className="max-w-3xl space-y-4 rounded-xl border bg-card p-4 md:p-6" onSubmit={(event: FormEvent) => { event.preventDefault(); void save(false) }} data-testid="warehouse-form">
        {row("name", <>{t("warehouses.fields.name")} <span className="text-destructive">*</span></>, (
          <Input id="warehouse-name" value={form.name} maxLength={WAREHOUSE_LIMITS.name} disabled={disabled} className={tried && nameMissing ? PROBLEM_FIELD : ""} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        ), tried && nameMissing ? <FieldProblem text={t("nameRequired")} testId="problem-name" /> : null)}
        {row("kind", t("warehouses.fields.kind"), (
          <select id="warehouse-kind" className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm disabled:opacity-60" value="wholesale" disabled>
            <option value="wholesale">{t("kinds.wholesale")}</option>
          </select>
        ), <p className="mt-1 text-xs text-muted-foreground">{t("warehouses.kindHint")}</p>)}
        {row("responsible", t("warehouses.fields.responsible"), (
          <Input id="warehouse-responsible" value={form.responsible} maxLength={WAREHOUSE_LIMITS.responsible} disabled={disabled} onChange={(event) => setForm({ ...form, responsible: event.target.value })} />
        ), (
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{t("warehouses.responsibleHint")}</span>
            {warehouse && <button type="button" className="inline-flex items-center gap-1 font-medium text-primary hover:underline" onClick={() => setHistory(true)} data-testid="responsible-history"><History className="size-3.5" aria-hidden />{t("warehouses.history")}</button>}
          </p>
        ))}
        {row("comment", t("warehouses.fields.comment"), (
          <Textarea id="warehouse-comment" rows={3} value={form.comment} maxLength={WAREHOUSE_LIMITS.comment} disabled={disabled} onChange={(event) => setForm({ ...form, comment: event.target.value })} />
        ))}
      </form>
      {warehouse && <ResponsibleHistory open={history} onOpenChange={setHistory} warehouse={warehouse} mayWrite={Boolean(mayWrite)} onChanged={take} />}
      <ConfirmDialog open={removing} onOpenChange={setRemoving} title={t("warehouses.removeTitle")} itemName={warehouse?.name} confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!warehouse) return
          try {
            await warehouseRequest(`/warehouses/${warehouse.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          router.push("/warehouse/warehouses")
        }} />
    </SettingsPage>
  )
}

/** «Dəyişikliklərin tarixçəsi»: who was in charge from which day; a record without a day is from the beginning. */
function ResponsibleHistory({ open, onOpenChange, warehouse, mayWrite, onChanged }: { open: boolean; onOpenChange: (open: boolean) => void; warehouse: Warehouse; mayWrite: boolean; onChanged: (next: Warehouse) => void }) {
  const t = useTranslations("erpWarehouse")
  const locale = useLocale()
  const problemText = useErpProblem()
  const [adding, setAdding] = useState<{ validFrom: string; fullName: string } | null>(null)
  const [failed, setFailed] = useState("")
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!adding?.fullName.trim()) return
    try {
      const answer = await warehouseRequest<{ warehouse: Warehouse }>(`/warehouses/${warehouse.id}/responsibles`, { method: "POST", body: { validFrom: adding.validFrom || null, fullName: adding.fullName.trim() } })
      onChanged(answer.warehouse)
      setAdding(null)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  const remove = async (recordId: string) => {
    try {
      onChanged((await warehouseRequest<{ warehouse: Warehouse }>(`/warehouses/${warehouse.id}/responsibles/${recordId}`, { method: "DELETE" })).warehouse)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-lg">
      <DialogHeader><DialogTitle>{t("warehouses.historyTitle", { name: warehouse.name })}</DialogTitle></DialogHeader>
      <DialogContent>
        {failed && <p className="mb-3 text-sm text-destructive" role="alert">{failed}</p>}
        <ul className="divide-y rounded-lg border" data-testid="responsible-records">
          {warehouse.history.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t("warehouses.historyEmpty")}</li>}
          {warehouse.history.map((record) => (
            <li key={record.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0"><span className="text-muted-foreground">{record.validFrom ? t("warehouses.from", { date: formatDate(record.validFrom, locale) }) : t("warehouses.fromStart")}</span> — <span className="font-medium">{record.fullName}</span></span>
              {mayWrite && <Button size="icon" variant="ghost" aria-label={t("remove")} onClick={() => void remove(record.id)}><Trash2 className="size-4" aria-hidden /></Button>}
            </li>
          ))}
        </ul>
        {mayWrite && (adding ? (
          <form onSubmit={add} className="mt-3 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-end">
            <div><Label htmlFor="record-from">{t("warehouses.recordFrom")}</Label><Input id="record-from" type="date" className="mt-1" value={adding.validFrom} onChange={(event) => setAdding({ ...adding, validFrom: event.target.value })} /></div>
            <div><Label htmlFor="record-name">{t("warehouses.fields.responsible")}</Label><Input id="record-name" className="mt-1" maxLength={WAREHOUSE_LIMITS.responsible} value={adding.fullName} autoFocus onChange={(event) => setAdding({ ...adding, fullName: event.target.value })} /></div>
            <Button type="submit" disabled={!adding.fullName.trim()}>{t("save")}</Button>
          </form>
        ) : <Button variant="outline" className="mt-3" onClick={() => setAdding({ validFrom: "", fullName: "" })} data-testid="record-create"><Plus className="size-4" aria-hidden /> {t("warehouses.recordCreate")}</Button>)}
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{t("close")}</Button></DialogFooter>
    </Dialog>
  )
}
