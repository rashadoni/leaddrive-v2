"use client"

import { useState } from "react"
import { ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { callPlatform, platformErrorCode, platformErrorText } from "@/lib/platform-admin/browser"

const REASONS = ["Клиент попросил помочь", "Проверить ошибку", "Настроить модуль"]

/** «Открыть CRM» of a client: one reason, and you are inside for thirty minutes. */
export function OpenCrm({ organizationId, name }: { organizationId: string; name: string }) {
  const [open, setOpen] = useState(false)
  const [other, setOther] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function enter(reason: string) {
    setBusy(true)
    setError(null)
    try {
      const { url } = await callPlatform<{ url: string }>("visits", "POST", { organizationId, reason })
      window.location.assign(url)
    } catch (failure) {
      if (platformErrorCode(failure) === "SIGN_IN") return window.location.assign("/sign-in?closed=1")
      setError(platformErrorText(failure))
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => { setError(null); setOpen(true) }}>
        <ExternalLink aria-hidden /> Открыть CRM
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
        <DialogHeader><DialogTitle>{`Зачем вы заходите в CRM «${name}»?`}</DialogTitle></DialogHeader>
        <DialogContent>
          <div className="grid gap-2">
            {REASONS.map((reason) => (
              <Button key={reason} variant="outline" className="h-11 justify-start text-base" disabled={busy} onClick={() => void enter(reason)}>{reason}</Button>
            ))}
          </div>
          <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void enter(other.trim()) }}>
            <Input value={other} onChange={(event) => setOther(event.target.value)} maxLength={200} aria-label="Другая причина" placeholder="Другая причина" className="h-11 min-w-0 flex-1 basis-48 text-base" />
            <Button type="submit" className="h-11" disabled={busy || other.trim().length < 3}>Войти</Button>
          </form>
          <p className="mt-4 text-sm text-muted-foreground">
            Вы зайдёте как «LeadDrive dəstəyi» на 30 минут, причина останется в журнале. Если в этом браузере открыта ваша CRM, она закроется: потом войдёте в неё снова.
          </p>
          <p role="alert" className="mt-3 text-sm font-medium text-red-700 empty:hidden dark:text-red-300">{error}</p>
        </DialogContent>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Отмена</Button></DialogFooter>
      </Dialog>
    </>
  )
}
