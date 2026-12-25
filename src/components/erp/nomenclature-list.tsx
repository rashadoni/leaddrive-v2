"use client"

/**
 * «Номенклатура» (ERP card 012): the list with its folders, the search through all of them, and the tab of
 * «Виды номенклатуры». The list is the CRM's catalog of products: an item made here is in the catalog too.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ChevronRight, FileUp, Folder, FolderPlus, Loader2, Package, Pencil, Plus, Search, Trash2 } from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ITEM_KINDS, USED_KINDS } from "@/lib/erp/nomenclature"
import type { Folder as FolderRow, ItemRow } from "@/lib/erp/nomenclature-store"
import { cn } from "@/lib/utils"

interface Level { folders: FolderRow[]; items: ItemRow[]; more: boolean; mayWrite: boolean; mayLoad: boolean }

export function NomenclatureList() {
  const t = useTranslations("erpNomenclature")
  const problemText = useErpProblem()
  const router = useRouter()
  const params = useSearchParams()
  const folderId = params.get("folder") || null
  const tab = params.get("tab") === "kinds" ? "kinds" : "main"
  const [search, setSearch] = useState("")
  const [asked, setAsked] = useState("")
  const [level, setLevel] = useState<Level | null>(null)
  const [path, setPath] = useState<FolderRow[]>([])
  const [failed, setFailed] = useState("")
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<FolderRow | null>(null)

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams()
      if (folderId) query.set("folder", folderId)
      if (asked) query.set("search", asked)
      const [data, all] = await Promise.all([
        warehouseRequest<Level>(`/nomenclature?${query}`),
        warehouseRequest<{ folders: FolderRow[] }>("/nomenclature/folders"),
      ])
      setLevel(data)
      const trail: FolderRow[] = []
      for (let at = all.folders.find((one) => one.id === folderId); at; at = all.folders.find((one) => one.id === at?.parentId)) trail.unshift(at)
      setPath(trail)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [folderId, asked, problemText])
  useEffect(() => { void load() }, [load])

  const open = (next: { folder?: string | null; tab?: string }) => {
    const query = new URLSearchParams()
    const folder = next.folder === undefined ? folderId : next.folder
    if (folder) query.set("folder", folder)
    if ((next.tab ?? tab) === "kinds") query.set("tab", "kinds")
    router.push(`/warehouse/nomenclature${query.size ? `?${query}` : ""}`)
  }
  const find = (event: FormEvent) => {
    event.preventDefault()
    setAsked(search.trim())
  }
  const saveFolder = async (event: FormEvent) => {
    event.preventDefault()
    if (!folderForm?.name.trim()) return
    try {
      await warehouseRequest(folderForm.id ? `/nomenclature/folders/${folderForm.id}` : "/nomenclature/folders", {
        method: folderForm.id ? "PATCH" : "POST",
        // A folder is made and renamed on the level that is open.
        body: { name: folderForm.name.trim(), parentId: folderId },
      })
      setFolderForm(null)
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  const newHref = `/warehouse/nomenclature/new${folderId ? `?folder=${folderId}` : ""}`

  return (
    <SettingsPage
      title={t("title")}
      description={t("subtitle")}
      back={{ href: "/warehouse", label: t("backToPanel") }}
      actions={tab === "main" && level?.mayWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button asChild data-testid="item-create"><Link href={newHref}><Plus className="size-4" aria-hidden /> {t("create")}</Link></Button>
          <Button variant="outline" onClick={() => setFolderForm({ name: "" })} data-testid="folder-create"><FolderPlus className="size-4" aria-hidden /> {t("createFolder")}</Button>
          {level.mayLoad && <Button variant="outline" asChild><Link href="/warehouse/file-load"><FileUp className="size-4" aria-hidden /> {t("loadButton")}</Link></Button>}
        </div>
      ) : undefined}>
      <div className="flex flex-wrap gap-2" role="tablist">
        <Button size="sm" role="tab" aria-selected={tab === "main"} variant={tab === "main" ? "selected" : "outline"} onClick={() => open({ tab: "main" })}>{t("tabMain")}</Button>
        <Button size="sm" role="tab" aria-selected={tab === "kinds"} variant={tab === "kinds" ? "selected" : "outline"} onClick={() => open({ tab: "kinds" })} data-testid="tab-kinds">{t("tabKinds")}</Button>
        <Button size="sm" variant="ghost" asChild><Link href="/warehouse/nomenclature-groups">{t("groupsLink")}</Link></Button>
        <Button size="sm" variant="ghost" asChild><Link href="/warehouse/units">{t("unitsLink")}</Link></Button>
      </div>

      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}

      {tab === "kinds" ? (
        <div className="overflow-hidden rounded-xl border bg-card" data-testid="kinds-list">
          <p className="border-b px-4 py-3 text-sm leading-6 text-muted-foreground">{t("kindsText")}</p>
          {ITEM_KINDS.map((kind) => (
            <div key={kind} className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 last:border-b-0">
              <span className="font-medium">{t(`kinds.${kind}`)}</span>
              <span className={cn("text-sm", USED_KINDS.includes(kind) ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
                {USED_KINDS.includes(kind) ? t("kindUsed") : t("kindNotUsed")}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <>
          <form onSubmit={find} className="flex max-w-xl gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchPlaceholder")} className="pl-8" aria-label={t("searchPlaceholder")} />
            </div>
            <Button type="submit" variant="outline">{t("find")}</Button>
            {asked && <Button type="button" variant="ghost" onClick={() => { setSearch(""); setAsked("") }}>{t("clearSearch")}</Button>}
          </form>

          {!asked && folderId && (
            <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label={t("path")}>
              <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-muted", !folderId && "font-semibold")} onClick={() => open({ folder: null })}>{t("title")}</button>
              {path.map((one) => (
                <span key={one.id} className="flex items-center gap-1">
                  <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                  <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-muted", one.id === folderId && "font-semibold")} onClick={() => open({ folder: one.id })}>{one.name}</button>
                </span>
              ))}
            </nav>
          )}

          {!level && !failed ? (
            <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>
          ) : level && (
            <div className="relative overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm" data-testid="items-table">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5">{t("columns.name")}</th>
                    <th className="px-4 py-2.5 max-sm:hidden">{t("columns.sku")}</th>
                    <th className="px-4 py-2.5 max-sm:hidden">{t("columns.unit")}</th>
                    <th className="px-4 py-2.5 max-sm:hidden">{t("columns.vat")}</th>
                    {level.mayWrite && <th className="px-4 py-2.5"><span className="sr-only">{t("actions")}</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {level.folders.map((folder) => (
                    <tr key={folder.id} className="border-b last:border-b-0 hover:bg-muted/30" data-folder={folder.name}>
                      <td className="px-4 py-2" colSpan={4}>
                        <button type="button" className="flex items-center gap-2 font-medium" onClick={() => open({ folder: folder.id })}>
                          <Folder className="size-4 text-amber-600" aria-hidden /> {folder.name}
                        </button>
                      </td>
                      {level.mayWrite && (
                        <td className="px-2 py-1">
                          <div className="flex justify-end gap-1">
                            <Button size="icon" variant="ghost" aria-label={t("renameFolder", { name: folder.name })} onClick={() => setFolderForm({ id: folder.id, name: folder.name })}><Pencil className="size-4" aria-hidden /></Button>
                            <Button size="icon" variant="ghost" aria-label={t("removeFolder", { name: folder.name })} onClick={() => setRemoving(folder)}><Trash2 className="size-4" aria-hidden /></Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {level.items.map((item) => (
                    <tr key={item.id} className={cn("border-b last:border-b-0 hover:bg-muted/30", !item.active && "text-muted-foreground")} data-item={item.name}>
                      <td className="px-4 py-2.5">
                        <Link href={`/warehouse/nomenclature/${item.id}`} className="flex items-center gap-2 font-medium hover:underline">
                          <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="min-w-0 break-words">{item.name}</span>
                          {!item.active && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal">{t("inactive")}</span>}
                        </Link>
                        {/* On a phone the other three columns stand under the name. */}
                        <p className="mt-0.5 pl-6 text-xs text-muted-foreground sm:hidden">
                          {[item.sku, item.unit, item.vatRate ? t(`rates.${item.vatRate}`) : t("rateNotSaid")].filter(Boolean).join(" · ")}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 max-sm:hidden">{item.sku}</td>
                      <td className="px-4 py-2.5 max-sm:hidden">{item.unit}</td>
                      <td className="px-4 py-2.5 max-sm:hidden">{item.vatRate ? t(`rates.${item.vatRate}`) : <span className="text-muted-foreground">{t("rateNotSaid")}</span>}</td>
                      {level.mayWrite && <td />}
                    </tr>
                  ))}
                </tbody>
              </table>
              {level.folders.length === 0 && level.items.length === 0 && (
                <div className="px-4 py-12 text-center" data-testid="items-empty">
                  <p className="font-medium">{asked ? t("nothingFound") : t("empty")}</p>
                  {!asked && level.mayWrite && <p className="mt-1 text-sm text-muted-foreground">{t("emptyText")}</p>}
                </div>
              )}
              {level.more && <p className="border-t px-4 py-2.5 text-sm text-muted-foreground">{t("more")}</p>}
            </div>
          )}
        </>
      )}

      <Dialog open={folderForm !== null} onOpenChange={(next) => { if (!next) setFolderForm(null) }}>
        <form onSubmit={saveFolder}>
          <DialogHeader><DialogTitle>{folderForm?.id ? t("renameFolderTitle") : t("createFolder")}</DialogTitle></DialogHeader>
          <DialogContent>
            <Label htmlFor="folder-name">{t("folderName")}</Label>
            <Input id="folder-name" className="mt-1.5" value={folderForm?.name ?? ""} maxLength={100} autoFocus onChange={(event) => setFolderForm((now) => now && { ...now, name: event.target.value })} />
            {!folderForm?.id && path.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("folderInside", { name: path[path.length - 1].name })}</p>}
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFolderForm(null)}>{t("cancel")}</Button>
            <Button type="submit" disabled={!folderForm?.name.trim()}>{t("save")}</Button>
          </DialogFooter>
        </form>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => { if (!next) setRemoving(null) }}
        title={t("removeFolderTitle")}
        description={t("removeFolderText")}
        itemName={removing?.name}
        confirmLabel={t("remove")}
        onConfirm={async () => {
          if (!removing) return
          try {
            await warehouseRequest(`/nomenclature/folders/${removing.id}`, { method: "DELETE" })
          } catch (error) {
            throw new Error(problemText(error))
          }
          setRemoving(null)
          await load()
        }} />
    </SettingsPage>
  )
}
