"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { callPlatform, platformErrorCode, platformErrorText } from "@/lib/platform-admin/browser"

/** Six digits from the letter. The same step for the first device, a new one and the phone. */
export function DeviceCode({ setup, onDone, onError }: { setup?: string; onDone: () => void; onError: (text: string | null) => void }) {
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [sentAgain, setSentAgain] = useState(false)

  async function check(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    onError(null)
    try {
      await callPlatform("device-code/check", "POST", { code })
      onDone()
    } catch (error) {
      onError(platformErrorText(error))
      if (platformErrorCode(error) !== "OFFLINE") setCode("")
    } finally {
      setBusy(false)
    }
  }

  async function again() {
    setBusy(true)
    onError(null)
    try {
      await callPlatform("device-code", "POST", setup ? { setup } : {})
      setSentAgain(true)
      setCode("")
    } catch (error) {
      onError(platformErrorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={check} className="space-y-3">
      <Input
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label="Код из письма"
        placeholder="000000"
        autoFocus
        className="h-14 text-center text-2xl font-semibold tracking-[0.4em]"
      />
      <Button type="submit" className="h-12 w-full text-base" disabled={busy || code.length !== 6}>Продолжить</Button>
      <Button type="button" variant="ghost" className="w-full" onClick={again} disabled={busy}>
        {sentAgain ? "Новый код отправлен. Отправить ещё раз" : "Письмо не пришло. Отправить ещё раз"}
      </Button>
    </form>
  )
}
