"use client"

/**
 * «Прочие доходы и расходы» and «Статьи затрат» (ERP card 013, rule B-212): short lists, added, renamed and removed
 * in place. The documents that name them («Оприходование», «Требование-накладная») come with their own cards.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { StatementItemKind } from "@/lib/erp/warehouses"
import type { NamedRow } from "@/lib/erp/nomenclature-store"

const PATH: Record<StatementItemKind, string> = { otherIncomeExpenses: "/other-income-expenses", costItems: "/cost-items" }

export function StatementItems({ kind }: { kind: StatementItemKind }) {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const path = PATH[kind]
  const [data, setData] = useState<{ items: NamedRow[]; mayWrite: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id?: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<NamedRow | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    try {
      setData(await warehouseRequest(path))
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [path, problemText])
  useEffect(() => { void load() }, [load])
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!editing?.name.trim()) return
    try {
      await warehouseRequest(editing.id ? `${path}/${editing.id}` : path, { method: editing.id ? "PATCH" : "POST", body: { name: editing.name.trim() } })
      setEditing(null)
      setFailed("")
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <SettingsPage title={t(`${kind}.title`)} description={t(`${kind}.subtitle`)} back={{ href: "/warehouse", label: t("panel") }}
      actions={data?.mayWrite && !editing ? <Button onClick={() => setEditing({ name: "" })} data-testid="statement-item-create"><Plus className="size-4" aria-hidden /> {t("create")}</Button> : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {editing && (
        <form onSubmit={save} className="flex max-w-xl flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
          <div className="min-w-0 flex-1">
            <Label htmlFor="statement-item-name">{t("itemName")}</Label>
            <Input id="statement-item-name" className="mt-1.5" value={editing.name} maxLength={100} autoFocus onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
          </div>
          <Button type="submit" disabled={!editing.name.trim()}>{t("save")}</Button>
          <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t("cancel")}</Button>
        </form>
      )}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <ul className="divide-y rounded-xl border bg-card" data-testid="statement-items">
          {data.items.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{t(`${kind}.empty`)}</li>}
          {data.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="min-w-0 break-words font-medium">{item.name}</span>
              {data.mayWrite && (
                <span className="flex shrink-0">
                  <Button size="icon" variant="ghost" aria-label={t("renameNamed", { name: item.name })} onClick={() => setEditing({ id: item.id, name: item.name })}><Pencil className="size-4" aria-hidden /></Button>
                  <Button size="icon" variant="ghost" aria-label={t("removeNamed", { name: item.name })} onClick={() => setRemoving(item)}><Trash2 className="size-4" aria-hidden /></Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="max-w-3xl text-xs text-muted-foreground">{t(`${kind}.where`)}</p>
      <ConfirmDialog open={removing !== null} onOpenChange={(next) => { if (!next) setRemoving(null) }} title={t(`${kind}.removeTitle`)} itemName={removing?.name} confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!removing) return
          try {
            await warehouseRequest(`${path}/${removing.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          setRemoving(null)
          await load()
        }} />
    </SettingsPage>
  )
}
