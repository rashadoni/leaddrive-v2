"use client"

/**
 * «Сохранить настройки…» and «Выбрать настройки…» of the accountant's reports (ERP card 028, rule D-7.9): kept under a name, a
 * person's own first, the colleagues' after them. The simple look calls them «Мои отчёты».
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { FolderOpen, Loader2, Save, Trash2 } from "lucide-react"
import { toast } from "sonner"
import type { LedgerWork } from "@/components/erp/ledger-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { SETTINGS_NAME, type SavedSettings } from "@/lib/erp/ledger-reports"

export function useSavedSettings(work: LedgerWork) {
  const t = useTranslations("erpReports.saved")
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false)
  const saved = work.start?.saved ?? []
  const save = async (name: string): Promise<boolean> => {
    if (!work.draft) return false
    setBusy(true)
    try {
      const { saved: one } = await erpRequest<{ saved: SavedSettings }>("/reports/settings", { method: "POST", body: { report: work.report, name, settings: work.draft.settings } })
      work.setSaved([one, ...saved.filter((other) => other.id !== one.id)])
      toast.success(t("kept", { name: one.name }))
      return true
    } catch (error) {
      toast.error(problemText(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  const remove = async (one: SavedSettings) => {
    setBusy(true)
    try {
      await erpRequest(`/reports/settings/${encodeURIComponent(one.id)}`, { method: "DELETE" })
      work.setSaved(saved.filter((other) => other.id !== one.id))
    } catch (error) {
      toast.error(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return { saved: saved.filter((one) => one.report === work.report), busy, save, remove, may: Boolean(work.start?.maySave) }
}

type Kept = ReturnType<typeof useSavedSettings>
export type SavedOpen = "choose" | "save" | null
/** The two commands of the program's form. Their windows are drawn beside that form, not inside it: a form within a form loses what is typed. */
export function SavedActions({ kept, onOpen }: { kept: Kept; onOpen: (open: SavedOpen) => void }) {
  const t = useTranslations("erpReports.saved")
  return (
    <>
      <Button type="button" variant="outline" onClick={() => onOpen("choose")} data-testid="settings-choose"><FolderOpen className="size-4" aria-hidden /> {t("choose")}</Button>
      {kept.may && <Button type="button" variant="outline" onClick={() => onOpen("save")} data-testid="settings-save"><Save className="size-4" aria-hidden /> {t("save")}</Button>}
    </>
  )
}
export function SavedDialogs({ work, kept, open, onClose }: { work: LedgerWork; kept: Kept; open: SavedOpen; onClose: () => void }) {
  const t = useTranslations("erpReports.saved")
  return (
    <>
      {open === "save" && <SaveSettings work={work} kept={kept} onClose={onClose} />}
      {open === "choose" && (
        <Dialog open onOpenChange={onClose} widthClassName="max-w-lg">
          <DialogHeader><DialogTitle>{t("chooseTitle")}</DialogTitle></DialogHeader>
          <DialogContent>
            {kept.saved.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="settings-none">{t("none")}</p> : (
              <ul className="divide-y rounded-lg border" data-testid="settings-list">
                {kept.saved.map((one) => (
                  <li key={one.id} className="flex items-center gap-2 px-2 py-1">
                    <button type="button" className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left hover:bg-accent" onClick={() => { onClose(); work.form({ settings: one.settings }) }} data-testid={`settings-${one.id}`}><b className="block break-words font-medium">{one.name}</b><span className="block text-xs text-muted-foreground">{one.mine ? t("mine") : one.authorName}</span></button>
                    {one.mine && kept.may && <Button type="button" variant="ghost" size="icon" className="size-9" disabled={kept.busy} onClick={() => void kept.remove(one)} title={t("remove")} data-testid={`settings-${one.id}-remove`}><Trash2 className="size-4" aria-hidden /><span className="sr-only">{t("remove")}</span></Button>}
                  </li>
                ))}
              </ul>
            )}
          </DialogContent>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("close")}</Button></DialogFooter>
        </Dialog>
      )}
    </>
  )
}
/** The name the settings are kept under; the one they were taken from is offered first. */
export function SaveSettings({ work, kept, onClose }: { work: LedgerWork; kept: Kept; onClose: () => void }) {
  const t = useTranslations("erpReports.saved")
  const [name, setName] = useState(() => kept.saved.find((one) => one.mine && JSON.stringify(one.settings) === JSON.stringify(work.formed?.asked.settings))?.name ?? "")
  const taken = kept.saved.some((one) => one.mine && one.name === name.trim())
  return (
    <Dialog open onOpenChange={onClose} widthClassName="max-w-md">
      <form onSubmit={async (event) => { event.preventDefault(); if (name.trim() && await kept.save(name.trim())) onClose() }}>
        <DialogHeader><DialogTitle>{t("saveTitle")}</DialogTitle></DialogHeader>
        <DialogContent>
          <label htmlFor="settings-name" className="mb-1.5 block text-sm font-medium">{t("name")}</label>
          <Input id="settings-name" autoFocus value={name} maxLength={SETTINGS_NAME} onChange={(event) => setName(event.target.value)} data-testid="settings-name" />
          <p className="mt-2 text-sm text-muted-foreground">{t(taken ? "replaces" : "seen")}</p>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button type="submit" disabled={!name.trim() || kept.busy} data-testid="settings-keep">{kept.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("keep")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
