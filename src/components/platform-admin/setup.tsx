"use client"

import { useEffect, useState } from "react"
import { Fingerprint, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { addFinger, callPlatform, platformErrorText } from "@/lib/platform-admin/browser"
import { DeviceCode } from "./device-code"
import { PlatformFrame } from "./frame"

/**
 * The first device: the letter, then the finger. Before them — the password on the sign-in page itself
 * (`byPassword`, no company's CRM involved) or the link from the old administration.
 */
export function PlatformSetup({ byPassword }: { byPassword?: { forgotUrl: string } }) {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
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
  if (step === "start" && byPassword) {
    return (
      <PlatformFrame title="Первый вход в управление" text="Почта и пароль от вашей учётки в компании LeadDrive. Спросим один раз, дальше будет только палец." error={error}>
        <form
          className="space-y-3 text-left"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              setToken((await callPlatform<{ setup: string }>("first-sign-in", "POST", { email, password })).setup)
              setPassword("")
              setStep("letter")
            })
          }}
        >
          <label className="block text-sm font-medium">
            Почта
            <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" autoFocus className="mt-1 h-12 text-base" />
          </label>
          <label className="block text-sm font-medium">
            Пароль
            <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" className="mt-1 h-12 text-base" />
          </label>
          <Button type="submit" className="h-12 w-full text-base" disabled={busy || !email.trim() || !password}>Продолжить</Button>
        </form>
        <p className="text-sm text-muted-foreground">
          <a href={byPassword.forgotUrl} className="font-medium text-foreground underline underline-offset-4">Не помню пароль</a>
          {" "}— придёт письмо на каждую компанию, нужно то, где LeadDrive.
        </p>
      </PlatformFrame>
    )
  }
  if (!token) {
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
