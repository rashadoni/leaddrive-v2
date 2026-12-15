"use client"

import { useState } from "react"
import { Fingerprint } from "lucide-react"
import { Button } from "@/components/ui/button"

/** In the old administration, until the first device is in: the way to the new sign-in. */
export function PlatformSetupOffer() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function start() {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch("/api/v1/admin/platform-sign-in", { method: "POST" })
      const { url } = await response.json()
      if (!response.ok || !url) throw new Error("refused")
      window.location.assign(url)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <div className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-4">
      <Fingerprint className="h-8 w-8 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-semibold">Готов вход отпечатком, на отдельном адресе</p>
        <p className="text-sm text-muted-foreground">Займёт пять минут: код из почты и палец. Прежний вход останется, пока вы сами его не выключите.</p>
        {failed ? <p role="alert" className="mt-1 text-sm font-medium text-red-700 dark:text-red-300">Не получилось начать. Обновите страницу и попробуйте ещё раз.</p> : null}
      </div>
      <Button onClick={start} disabled={busy}>Настроить вход отпечатком</Button>
    </div>
  )
}
