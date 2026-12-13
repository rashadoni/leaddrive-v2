"use client"

/** What an hour of the workshop costs: the one setting of the module, changed where it is used. */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Clock, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { typedNumber } from "@/lib/clm/contract-documents"
import { useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"

interface Setting { hourlyRate: number | null; currency: string | null; mayEdit: boolean }

export function HourlyRate({ onSaved }: {
  /** The page counts the cost of a piece by this price: it reads its product again. */
  onSaved?: () => void
}) {
  const t = useTranslations("manufacturing.specs")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [setting, setSetting] = useState<Setting | null>(null)
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [wrong, setWrong] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    workshopRequest<Setting>("/settings").then(setSetting).catch(() => undefined)
  }, [])
  if (!setting) return null
  const label = `${t("rate")}: ${setting.hourlyRate === null ? t("rateNotSet") : say.money(setting.hourlyRate, setting.currency)}`
  if (!setting.mayEdit) return <span className="text-sm text-muted-foreground">{label}</span>

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const rate = typedNumber(value)
    if (rate !== null && !(rate >= 0)) { setWrong(true); return }
    setSaving(true)
    try {
      setSetting(await workshopRequest<Setting>("/settings", { method: "PUT", body: { hourlyRate: rate } }))
      toast.success(t("rateSaved"))
      setOpen(false)
      onSaved?.()
    } catch (error) {
      toast.error(say.problem(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <Button variant="outline" onClick={() => { setValue(setting.hourlyRate === null ? "" : String(setting.hourlyRate).replace(".", ",")); setWrong(false); setOpen(true) }}><Clock />{label}</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next) }} widthClassName="max-w-md">
        <form onSubmit={submit} noValidate>
          <DialogHeader><DialogTitle>{t("rate")}</DialogTitle><DialogDescription>{t("rateHint")}</DialogDescription></DialogHeader>
          <DialogContent>
            <Input data-dialog-initial-focus aria-label={t("rate")} inputMode="decimal" value={value} aria-invalid={wrong} onChange={(event) => { setValue(event.target.value); setWrong(false) }} />
            {wrong && <p role="alert" className="mt-1.5 text-[13px] font-medium text-red-700 dark:text-red-300">{t("fillNumber")}</p>}
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{tc("save")}</Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  )
}
