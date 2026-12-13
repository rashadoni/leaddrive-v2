"use client"

/** «Şablon kimi saxla»: this PDF, its places and its colleagues, to send again. A taken name is said there and then. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { FileStack, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Hint } from "@/components/hint"
import { Problem } from "@/components/signatures/shared"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

export function SaveTemplate({ documentId, title, before, disabled = false }: {
  documentId: string
  title: string
  /** The draft is saved first: a template is made from what the server has. */
  before?: () => Promise<boolean>
  disabled?: boolean
}) {
  const t = useTranslations("signatures")
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<"name" | "taken" | "takenOther" | "failed" | null>(null)

  const save = async (replace: boolean) => {
    if (!name.trim()) return setProblem("name")
    setBusy(true)
    setProblem(null)
    try {
      if (before && !(await before())) {
        setOpen(false) // the page itself says why the draft was not saved
        return setBusy(false)
      }
      const res = await fetch("/api/v1/signatures/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documentId, title: name.trim(), ...(replace ? { replace: true } : {}) }) })
      const body = await res.json().catch(() => null)
      if (res.ok) {
        toast.success(t("templateSaved"))
        setOpen(false)
      } else setProblem(body?.code === "NAME_TAKEN" ? (body.mayReplace ? "taken" : "takenOther") : "failed")
    } catch {
      setProblem("failed")
    }
    setBusy(false)
  }

  return (
    <>
      <Hint text={t("templateSaveHint")}>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => { setName(title); setProblem(null); setOpen(true) }} data-testid="template-save"><FileStack /> {t("templateSave")}</Button>
      </Hint>
      <Dialog open={open} onOpenChange={setOpen}>
        <form onSubmit={(e) => { e.preventDefault(); void save(false) }}>
          <DialogHeader><DialogTitle>{t("templateSave")}</DialogTitle></DialogHeader>
          <DialogContent>
            <Label htmlFor="template-name">{t("templateName")}</Label>
            <Input id="template-name" value={name} onChange={(e) => { setName(e.target.value); setProblem(null) }} maxLength={200} autoComplete={NO_AUTOFILL} className="mt-1" />
            {problem && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Problem text={t(`templateProblem_${problem}`)} testId="template-problem" />
                {problem === "taken" && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void save(true)} data-testid="template-replace">{t("templateReplace")}</Button>}
              </div>
            )}
            <p className="mt-3 text-sm text-muted-foreground">{t("templateKeeps")}</p>
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
            <Button type="submit" disabled={busy} data-testid="template-save-yes">{busy && <Loader2 className="animate-spin" />} {t("templateSaveYes")}</Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  )
}
