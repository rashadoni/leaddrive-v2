"use client"

import { useEffect, useState } from "react"
import { Fingerprint, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { addFinger, callPlatform, platformErrorText } from "@/lib/platform-admin/browser"
import { DeviceCode } from "./device-code"
import { PlatformFrame } from "./frame"

/** The first device: the link from the old administration, the letter, the finger. */
export function PlatformSetup() {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  const [step, setStep] = useState<"start" | "letter" | "add">("start")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const link = window.location.hash.slice(1) || null
    setToken((known) => (known === undefined ? link : known)) // an effect may run twice; the address has it once
    // The link works once; it has no business staying in the address bar or the history.
    window.history.replaceState(null, "", window.location.pathname)
  }, [])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try { await action() } catch (failure) { setError(platformErrorText(failure)) } finally { setBusy(false) }
  }

  if (token === undefined) return null
  if (token === null) {
    return <PlatformFrame title="Ссылка не полная" text="Откройте прежнее управление и нажмите «Настроить вход отпечатком» ещё раз." />
  }
  if (step === "letter") {
    return (
      <PlatformFrame title="Код из письма" text="Мы отправили его на вашу почту." error={error}>
        <DeviceCode setup={token} onDone={() => { setError(null); setStep("add") }} onError={setError} />
      </PlatformFrame>
    )
  }
  if (step === "add") {
    return (
      <PlatformFrame title="Теперь палец" text="Дальше будете входить с этого устройства одним касанием." error={error}>
        <Button className="h-12 w-full text-base" disabled={busy} onClick={() => run(async () => { await addFinger("this"); window.location.assign("/admin/devices") })}>
          <Fingerprint aria-hidden /> Приложить палец
        </Button>
      </PlatformFrame>
    )
  }
  return (
    <PlatformFrame title="Настроим вход отпечатком" text="Сначала проверим, что почта ваша: отправим на неё код." error={error}>
      <Button className="h-12 w-full text-base" disabled={busy} onClick={() => run(async () => { await callPlatform("device-code", "POST", { setup: token }); setStep("letter") })}>
        <Mail aria-hidden /> Отправить код на почту
      </Button>
    </PlatformFrame>
  )
}
