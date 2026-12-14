"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Check, FileText, Laptop, Send, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { addFinger, callPlatform, callWithFinger, giveFinger, platformErrorCode, platformErrorText } from "@/lib/platform-admin/browser"
import type { readDevicesPage } from "@/lib/platform-admin/overview"
import { DeviceCode } from "./device-code"

type Page = Awaited<ReturnType<typeof readDevicesPage>>
type Device = Page["devices"][number]

const day = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Baku", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
const isPhone = (label: string) => /Телефон|Android|iPhone/.test(label)

/** The devices that may sign in, the paper codes, where the messages go and the old password. */
export function PlatformDevices({ page, here }: { page: Page; here: string | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [losing, setLosing] = useState<Device | null>(null)
  const [adding, setAdding] = useState<"letter" | "finger" | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [copied, setCopied] = useState(false)
  const { needs } = page
  const devices: Device[] = page.devices

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      router.refresh()
    } catch (failure) {
      if (platformErrorCode(failure) === "SIGN_IN") return window.location.assign("/sign-in?closed=1")
      setError(platformErrorText(failure))
    } finally {
      setBusy(false)
    }
  }

  const todo = [
    { done: devices.length >= 2, text: "Добавить второе устройство, телефон" },
    { done: needs.paper > 0, text: "Сделать запасные коды и убрать бумагу отдельно" },
    { done: needs.proven >= 2, text: "Войти отпечатком с каждого устройства" },
    { done: page.passwordOff, text: "Выключить прежний вход по паролю" },
  ]
  const leftToDo = todo.filter((item) => !item.done).length

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Устройства</h1>
        <p className="mt-1 text-muted-foreground">Войти в управление можно только с них. Потеряли или продаёте устройство? Отключите его здесь, с любого другого.</p>
      </div>

      {leftToDo > 0 ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">Осталось сделать: {leftToDo}</h2>
          <ul className="mt-2 space-y-1.5">
            {todo.map((item) => (
              <li key={item.text} className={`flex items-center gap-2 ${item.done ? "text-muted-foreground" : ""}`}>
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${item.done ? "border-green-700 bg-green-700 text-white" : "border-input"}`}>
                  {item.done ? <Check className="h-3.5 w-3.5" aria-label="Сделано" /> : null}
                </span>
                {item.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p role="alert" className="text-sm font-medium text-red-700 empty:hidden dark:text-red-300">{error}</p>

      <ul className="space-y-2">
        {devices.map((device) => {
          const Icon = isPhone(device.label) ? Smartphone : Laptop
          return (
            <li key={device.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-4">
              <Icon className="h-6 w-6 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-semibold">{device.label}{device.id === here ? " · вы сейчас здесь" : ""}</p>
                <p className="text-sm text-muted-foreground">
                  {device.used ? `Последний вход ${day.format(new Date(device.used))}` : `Добавлено ${day.format(new Date(device.added))}, входа ещё не было`}
                  {device.open && device.id !== here ? " · сейчас открыто" : ""}
                </p>
              </div>
              <Button variant="destructive-outline" disabled={busy} onClick={() => { setError(null); setLosing(device) }}>Отключить</Button>
            </li>
          )
        })}
      </ul>
      <Button disabled={busy} onClick={() => run(async () => { await callPlatform("device-code", "POST", {}); setAdding("letter") })}>
        <Smartphone aria-hidden /> Добавить телефон
      </Button>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card p-4">
        <FileText className="h-6 w-6 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">Запасные коды на бумаге</p>
          <p className="text-sm text-muted-foreground">
            {needs.paper > 0 ? `Осталось ${needs.paper} из 8. Нужны, если пропадут все устройства сразу.` : "Ещё не сделаны. Нужны, если пропадут все устройства сразу."}
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => run(async () => { setCodes((await callWithFinger<{ codes: string[] }>("paper-codes", "POST", {})).codes); setCopied(false) })}>
          {needs.paper > 0 ? "Сделать новые" : "Сделать коды"}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card p-4">
        <Send className="h-6 w-6 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">Сообщать о каждом входе</p>
          <p className="text-sm text-muted-foreground">
            {page.alertUserId ? `В Telegram, бот «${page.choices.find((choice) => choice.userId === page.alertUserId)?.company ?? "отключён"}»` : "Письмом на вашу почту"}
          </p>
        </div>
        {page.choices.filter((choice) => choice.userId !== page.alertUserId).map((choice) => (
          <Button key={choice.userId} variant="outline" disabled={busy} onClick={() => run(async () => { await callWithFinger("alerts", "PUT", { userId: choice.userId }) })}>
            {`В Telegram, бот «${choice.company}»`}
          </Button>
        ))}
        {page.alertUserId ? <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await callWithFinger("alerts", "PUT", { userId: null }) })}>Лучше письмом</Button> : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card p-4">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">Прежний вход по паролю: {page.passwordOff ? "выключен" : "ещё работает"}</p>
          <p className="text-sm text-muted-foreground">
            {page.passwordOff
              ? "С паролем открывается только CRM вашей компании. Управление клиентами — только отпечатком."
              : needs.ready ? "Всё готово, его можно выключить." : "Выключить можно, когда вы войдёте с двух устройств и сделаете запасные коды."}
          </p>
        </div>
        {page.passwordOff
          ? <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await callWithFinger("password-sign-in", "PUT", { open: true }) })}>Включить обратно</Button>
          : <Button variant="outline" disabled={busy || !needs.ready} onClick={() => run(async () => { await callWithFinger("password-sign-in", "PUT", { open: false }) })}>Выключить прежний вход</Button>}
      </div>

      <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await callPlatform("sign-out", "POST", { everywhere: true }); window.location.assign("/sign-in") })}>Выйти на всех устройствах</Button>

      <Dialog open={!!losing} onOpenChange={(open) => { if (!open) setLosing(null) }}>
        <DialogHeader><DialogTitle>{`Отключить «${losing?.label ?? ""}»?`}</DialogTitle></DialogHeader>
        <DialogContent>
          <p>С него больше нельзя будет войти, а открытые на нём страницы управления закроются сразу.</p>
          {losing?.id === here ? <p className="mt-2 font-semibold">Это устройство, на котором вы сейчас. Вы выйдете.</p> : null}
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setLosing(null)}>Отмена</Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              const device = losing!
              setLosing(null)
              void run(async () => {
                const { self } = await callWithFinger<{ self: boolean }>(`devices/${device.id}`, "DELETE")
                if (self) window.location.assign("/sign-in")
              })
            }}
          >
            Да, отключить
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={adding !== null} onOpenChange={(open) => { if (!open) setAdding(null) }}>
        <DialogHeader><DialogTitle>Добавить телефон</DialogTitle></DialogHeader>
        <DialogContent>
          {adding === "letter" ? (
            <div className="space-y-4">
              <p>Мы отправили код на вашу почту. Введите его сюда.</p>
              <DeviceCode onDone={() => { setError(null); setAdding("finger") }} onError={setError} />
            </div>
          ) : (
            <div className="space-y-4">
              <p>Нажмите кнопку: на экране появится квадратный код. Наведите на него камеру телефона и приложите к телефону палец. На телефоне должен быть включён Bluetooth.</p>
              <Button
                className="h-12 w-full text-base"
                disabled={busy}
                onClick={() => run(async () => {
                  try {
                    await addFinger("phone")
                  } catch (failure) {
                    if (platformErrorCode(failure) !== "FINGER_AGAIN") throw failure
                    await giveFinger()
                    await addFinger("phone")
                  }
                  setAdding(null)
                })}
              >
                <Smartphone aria-hidden /> Показать код для телефона
              </Button>
            </div>
          )}
          <p role="alert" className="mt-3 text-sm font-medium text-red-700 empty:hidden dark:text-red-300">{error}</p>
        </DialogContent>
      </Dialog>

      <Dialog open={codes !== null} onOpenChange={(open) => { if (!open) setCodes(null) }}>
        <DialogHeader><DialogTitle>Запишите эти коды на бумагу</DialogTitle></DialogHeader>
        <DialogContent>
          <p>Больше мы их не покажем. Каждый срабатывает один раз. Храните бумагу отдельно от Мака и телефона.</p>
          <ol className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
            {codes?.map((code) => <li key={code} className="font-mono text-lg font-semibold tracking-wider">{code}</li>)}
          </ol>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => navigator.clipboard.writeText((codes ?? []).join("\n")).then(() => setCopied(true)).catch(() => setError("Скопировать не получилось, перепишите коды."))}>
            {copied ? "Скопировано" : "Скопировать для печати"}
          </Button>
          <Button onClick={() => setCodes(null)}>Я записал коды</Button>
        </DialogFooter>
      </Dialog>
    </section>
  )
}
