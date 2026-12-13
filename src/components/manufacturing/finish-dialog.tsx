"use client"

/**
 * «How long did it take?» — asked only when the stage was started so long ago that a night is in it
 * (CLOCK_TRUSTED_MINUTES): the clock would write the night down as work.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function FinishDialog({ stage, onClose, onFinish }: {
  stage: { id: string; name: string } | null
  onClose: () => void
  onFinish: (minutes: number) => Promise<void>
}) {
  const t = useTranslations("manufacturing.stages")
  const tc = useTranslations("manufacturing.common")
  const [hours, setHours] = useState("")
  const [minutes, setMinutes] = useState("")
  const [empty, setEmpty] = useState(false)
  const [saving, setSaving] = useState(false)
  const close = () => { setHours(""); setMinutes(""); setEmpty(false); onClose() }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const total = Math.round((Number(hours || 0) || 0) * 60 + (Number(minutes || 0) || 0))
    if (!(total >= 1)) { setEmpty(true); document.getElementById("mfg-hours")?.focus(); return }
    setSaving(true)
    try {
      await onFinish(total)
      close()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={stage !== null} onOpenChange={(open) => { if (!open && !saving) close() }} widthClassName="max-w-md">
      <form onSubmit={submit} noValidate>
        <DialogHeader>
          <DialogTitle>{t("howLong")}</DialogTitle>
          <DialogDescription>{t("howLongText", { stage: stage?.name ?? "" })}</DialogDescription>
        </DialogHeader>
        <DialogContent>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="mfg-hours">{t("hours")}</Label><Input id="mfg-hours" data-dialog-initial-focus inputMode="numeric" value={hours} onChange={(event) => { setHours(event.target.value.replace(/\D/g, "").slice(0, 3)); setEmpty(false) }} className="h-12 text-lg" aria-invalid={empty} /></div>
            <div className="space-y-1.5"><Label htmlFor="mfg-minutes">{t("minutes")}</Label><Input id="mfg-minutes" inputMode="numeric" value={minutes} onChange={(event) => { setMinutes(event.target.value.replace(/\D/g, "").slice(0, 2)); setEmpty(false) }} className="h-12 text-lg" aria-invalid={empty} /></div>
          </div>
          {empty && <p role="alert" className="mt-2 text-[13px] font-medium text-red-700 dark:text-red-300">{t("howLongNeeded")}</p>}
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>{tc("cancel")}</Button>
          <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{t("finish")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
