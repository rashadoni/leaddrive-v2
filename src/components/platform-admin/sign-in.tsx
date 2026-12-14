"use client"

import { useState } from "react"
import { Fingerprint, FileText, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { addFinger, callPlatform, giveFinger, platformErrorText } from "@/lib/platform-admin/browser"
import { DeviceCode } from "./device-code"
import { PlatformFrame } from "./frame"

type Step = "start" | "letter" | "how" | "paper" | "add"
interface Device { id: string; label: string }

/**
 * The way in (owner's mock-up, 2026-12-14): one finger. A new device goes letter → another device's
 * finger or a paper code → its own finger.
 */
export function PlatformSignIn({ closedByItself, thisDevice }: { closedByItself: boolean; thisDevice: string }) {
  const [step, setStep] = useState<Step>("start")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paper, setPaper] = useState("")
  const [byPaper, setByPaper] = useState(false)
  const [devices, setDevices] = useState<Device[]>([])
  const [replaces, setReplaces] = useState("")

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError(platformErrorText(failure))
    } finally {
      setBusy(false)
    }
  }
  const enter = (path = "/admin") => window.location.assign(path)

  if (step === "letter") {
    return (
      <PlatformFrame title="Это новое устройство" text="Мы отправили код на вашу почту. Введите его сюда." error={error}>
        <DeviceCode onDone={() => { setError(null); setStep("how") }} onError={setError} />
        <Button variant="ghost" className="w-full" onClick={() => { setError(null); setStep("start") }}>Назад</Button>
      </PlatformFrame>
    )
  }

  if (step === "how") {
    return (
      <PlatformFrame title="Подтвердите, что это вы" text="Телефоном, который уже добавлен, или кодом с бумаги." error={error}>
        <Button
          className="h-12 w-full text-base"
          disabled={busy}
          onClick={() => run(async () => {
            await giveFinger()
            setDevices((await callPlatform<{ devices: Device[] }>("devices", "GET")).devices)
            setStep("add")
          })}
        >
          <Smartphone aria-hidden /> Подтвердить телефоном
        </Button>
        <p className="text-sm text-muted-foreground">На экране появится квадратный код. Наведите на него камеру телефона и приложите палец.</p>
        <Button variant="outline" className="h-12 w-full text-base" disabled={busy} onClick={() => { setError(null); setStep("paper") }}>
          <FileText aria-hidden /> Ввести запасной код
        </Button>
      </PlatformFrame>
    )
  }

  if (step === "paper") {
    return (
      <PlatformFrame title="Запасной код" text="Один из восьми с вашей бумаги. Каждый срабатывает один раз." error={error}>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              await callPlatform("paper", "POST", { code: paper })
              setByPaper(true)
              setStep("add")
            })
          }}
        >
          <Input
            value={paper}
            onChange={(event) => setPaper(event.target.value.toUpperCase())}
            aria-label="Запасной код"
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            className="h-14 text-center text-xl font-semibold tracking-widest"
          />
          <Button type="submit" className="h-12 w-full text-base" disabled={busy || paper.replace(/[^A-Z0-9]/g, "").length < 12}>Войти по коду</Button>
        </form>
        <Button variant="ghost" className="w-full" onClick={() => { setError(null); setStep("how") }}>Назад</Button>
      </PlatformFrame>
    )
  }

  if (step === "add") {
    return (
      <PlatformFrame
        title="Добавить это устройство?"
        text={byPaper
          ? "Дальше будете входить с него одним пальцем. Все прежние устройства отключатся."
          : "Дальше будете входить с него одним пальцем."}
        error={error}
      >
        {devices.length > 0 ? (
          <label className="block text-left text-sm font-medium">
            Вместо какого-то прежнего?
            <select
              value={replaces}
              onChange={(event) => setReplaces(event.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-input bg-card px-3 text-base"
            >
              <option value="">Нет, оставить все</option>
              {devices.map((device) => <option key={device.id} value={device.id}>{`Вместо «${device.label}», его отключить`}</option>)}
            </select>
          </label>
        ) : null}
        <Button className="h-12 w-full text-base" disabled={busy} onClick={() => run(async () => { await addFinger("this", replaces || null); enter("/admin/devices") })}>
          <Fingerprint aria-hidden /> Приложить палец
        </Button>
        {byPaper ? null : <Button variant="ghost" className="w-full" onClick={() => enter()}>Не добавлять, просто войти</Button>}
      </PlatformFrame>
    )
  }

  return (
    <PlatformFrame
      title="Вход в управление"
      text={closedByItself ? "Вход закрылся сам: 30 минут без работы. Приложите палец, чтобы вернуться." : "Пароля нет. Нужен ваш палец."}
      error={error}
    >
      <Button className="h-12 w-full text-base" disabled={busy} onClick={() => run(async () => { await giveFinger(); enter() })}>
        <Fingerprint aria-hidden /> Войти отпечатком
      </Button>
      <Button variant="ghost" className="w-full" disabled={busy} onClick={() => run(async () => { await callPlatform("device-code", "POST", {}); setStep("letter") })}>
        Это новое устройство
      </Button>
      <p className="text-sm text-muted-foreground">Сейчас вы на: {thisDevice}</p>
    </PlatformFrame>
  )
}
