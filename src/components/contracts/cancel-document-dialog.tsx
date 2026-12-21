"use client"

/**
 * «Отменить документ?» — asked before a draft protocol, act or amendment is cancelled. The dialog has its
 * own two buttons: with the common one the choice read «Отмена / Отменить документ», and nobody could
 * tell which of the two cancels what (audit 2026-12-05).
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function CancelDocumentDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Cancels the document; throws when the server did not. */
  onConfirm: () => Promise<void>
}) {
  const t = useTranslations("contractDocuments")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const confirm = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        setFailed(false)
        onOpenChange(next)
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("cancelDocTitle")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("cancelDocDescription")}</p>
          {failed && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" data-testid="cancel-document-error">
              {t("errSave")}
            </p>
          )}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)} disabled={busy} data-testid="cancel-document-keep">
          {t("cancelDocKeep")}
        </Button>
        <Button variant="destructive" className="min-h-11" onClick={confirm} disabled={busy} data-testid="cancel-document-confirm">
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />}
          {t("cancelDocConfirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
