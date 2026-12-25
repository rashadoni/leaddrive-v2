"use client"

/** «Номенклатурные группы» and «Классификатор единиц измерения» (ERP card 012): short lists, added and removed in place. */
import { useCallback, useEffect, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { NamedRow, Unit } from "@/lib/erp/nomenclature-store"

const back = (label: string) => ({ href: "/warehouse/nomenclature", label })

export function NomenclatureGroups() {
  const t = useTranslations("erpNomenclature")
  const problemText = useErpProblem()
  const [data, setData] = useState<{ groups: NamedRow[]; mayWrite: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id?: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<NamedRow | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    try {
      setData(await warehouseRequest("/nomenclature-groups"))
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [problemText])
  useEffect(() => { void load() }, [load])
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!editing?.name.trim()) return
    try {
      await warehouseRequest(editing.id ? `/nomenclature-groups/${editing.id}` : "/nomenclature-groups", { method: editing.id ? "PATCH" : "POST", body: { name: editing.name.trim() } })
      setEditing(null)
      setFailed("")
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <SettingsPage title={t("groups.title")} description={t("groups.subtitle")} back={back(t("title"))}
      actions={data?.mayWrite && !editing ? <Button onClick={() => setEditing({ name: "" })} data-testid="group-create"><Plus className="size-4" aria-hidden /> {t("create")}</Button> : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {editing && (
        <form onSubmit={save} className="flex max-w-xl flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
          <div className="min-w-0 flex-1">
            <Label htmlFor="group-name">{t("groups.name")}</Label>
            <Input id="group-name" className="mt-1.5" value={editing.name} maxLength={100} autoFocus onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
          </div>
          <Button type="submit" disabled={!editing.name.trim()}>{t("save")}</Button>
          <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t("cancel")}</Button>
        </form>
      )}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <ul className="divide-y rounded-xl border bg-card" data-testid="groups-list">
          {data.groups.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t("groups.empty")}</li>}
          {data.groups.map((group) => (
            <li key={group.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="min-w-0 break-words font-medium">{group.name}</span>
              {data.mayWrite && (
                <span className="flex shrink-0">
                  <Button size="icon" variant="ghost" aria-label={t("rename", { name: group.name })} onClick={() => setEditing({ id: group.id, name: group.name })}><Pencil className="size-4" aria-hidden /></Button>
                  <Button size="icon" variant="ghost" aria-label={t("removeNamed", { name: group.name })} onClick={() => setRemoving(group)}><Trash2 className="size-4" aria-hidden /></Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={removing !== null} onOpenChange={(next) => { if (!next) setRemoving(null) }} title={t("groups.removeTitle")} itemName={removing?.name} confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!removing) return
          try {
            await warehouseRequest(`/nomenclature-groups/${removing.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          setRemoving(null)
          await load()
        }} />
    </SettingsPage>
  )
}

export function UnitsClassifier() {
  const t = useTranslations("erpNomenclature")
  const problemText = useErpProblem()
  const [data, setData] = useState<{ units: Unit[]; mayWrite: boolean } | null>(null)
  const [adding, setAdding] = useState<{ code: string; name: string; fullName: string } | null>(null)
  const [removing, setRemoving] = useState<Unit | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    try {
      setData(await warehouseRequest("/units"))
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [problemText])
  useEffect(() => { void load() }, [load])
  const codeOk = !adding?.code || /^\d{3}$/.test(adding.code)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!adding?.name.trim() || !codeOk) return
    try {
      await warehouseRequest("/units", { method: "POST", body: { code: adding.code.trim(), name: adding.name.trim(), fullName: adding.fullName.trim() } })
      setAdding(null)
      setFailed("")
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <SettingsPage title={t("units.title")} description={t("units.subtitle")} back={back(t("title"))}
      actions={data?.mayWrite && !adding ? <Button onClick={() => setAdding({ code: "", name: "", fullName: "" })} data-testid="unit-create"><Plus className="size-4" aria-hidden /> {t("create")}</Button> : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {adding && (
        <form onSubmit={save} className="grid max-w-3xl gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[7rem_10rem_minmax(0,1fr)_auto] sm:items-end">
          <div>
            <Label htmlFor="unit-code">{t("units.code")}</Label>
            <Input id="unit-code" className="mt-1.5" inputMode="numeric" maxLength={3} value={adding.code} onChange={(event) => setAdding({ ...adding, code: event.target.value })} aria-invalid={!codeOk} />
          </div>
          <div>
            <Label htmlFor="unit-name">{t("units.name")}</Label>
            <Input id="unit-name" className="mt-1.5" maxLength={20} autoFocus value={adding.name} onChange={(event) => setAdding({ ...adding, name: event.target.value })} />
          </div>
          <div>
            <Label htmlFor="unit-full">{t("units.fullName")}</Label>
            <Input id="unit-full" className="mt-1.5" maxLength={100} value={adding.fullName} onChange={(event) => setAdding({ ...adding, fullName: event.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={!adding.name.trim() || !codeOk}>{t("save")}</Button>
            <Button type="button" variant="outline" onClick={() => setAdding(null)}>{t("cancel")}</Button>
          </div>
          {!codeOk && <p className="text-xs text-destructive sm:col-span-4">{t("units.codeHint")}</p>}
        </form>
      )}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[28rem] text-sm" data-testid="units-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5">{t("units.code")}</th>
                <th className="px-4 py-2.5">{t("units.name")}</th>
                <th className="px-4 py-2.5">{t("units.fullName")}</th>
                <th className="w-16 px-4 py-2.5"><span className="sr-only">{t("actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {data.units.map((unit) => (
                <tr key={unit.id} className="border-b last:border-b-0" data-unit={unit.name}>
                  <td className="px-4 py-2.5 tabular-nums">{unit.code}</td>
                  <td className="px-4 py-2.5 font-medium">{unit.name}</td>
                  <td className="px-4 py-2.5">{unit.fullName}</td>
                  <td className="px-4 py-2.5 text-right">
                    {data.mayWrite && !unit.supplied && <Button size="icon" variant="ghost" aria-label={t("removeNamed", { name: unit.name })} onClick={() => setRemoving(unit)}><Trash2 className="size-4" aria-hidden /></Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog open={removing !== null} onOpenChange={(next) => { if (!next) setRemoving(null) }} title={t("units.removeTitle")} itemName={removing?.name} confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!removing) return
          try {
            await warehouseRequest(`/units/${removing.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          setRemoving(null)
          await load()
        }} />
    </SettingsPage>
  )
}
