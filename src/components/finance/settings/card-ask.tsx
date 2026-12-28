"use client"

/** «Kartla ödəniş»: the bank gives the company a login and a password; they are checked with the bank before they are switched on. */
import { useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Choice, fieldClass, Labelled } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { PAYMENT_BANK } from "@/lib/payments/kapitalbank/name"
import { askSettings, NOTE, TEXT_LINK, useSettingsWords } from "./kit"

export function CardAsk({ card, onDone }: { card: FinanceSettingsData["card"]; onDone: () => Promise<void> }) {
  const { t, refusal } = useSettingsWords()
  const [login, setLogin] = useState(card.login)
  const [password, setPassword] = useState("")
  const [test, setTest] = useState(card.connected && card.test)
  const [open, setOpen] = useState(!card.active)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = async (active: boolean) => {
    if (active && (!login.trim() || (!card.connected && !password.trim()))) {
      setProblem(t("card.need"))
      return void document.getElementById(login.trim() ? "card-password" : "card-login")?.focus()
    }
    setBusy(true); setProblem(null)
    try {
      await askSettings("/api/v1/settings/online-payment", "PUT", { login: active ? login.trim() : card.login, ...(active && password.trim() ? { password } : {}), isTestMode: active ? test : card.test, isActive: active })
      await onDone()
      setOpen(!active); setPassword("")
      toast.success(t(active ? "card.turnedOn" : "card.turnedOff"))
    } catch (error) { setProblem(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <>
      <p>{t("card.what")}</p>
      {card.active && <p className={NOTE}>{t(card.test ? "card.worksTest" : "card.works")}</p>}
      {open && <>
        <div className="grid gap-3 @[380px]:grid-cols-2">
          <Labelled label={t("card.login", { bank: PAYMENT_BANK })} htmlFor="card-login"><input id="card-login" data-testid="card-login" className={fieldClass(false, !!problem)} value={login} autoComplete="off" onChange={(event) => { setProblem(null); setLogin(event.target.value) }} /></Labelled>
          <Labelled label={t("card.password")} htmlFor="card-password"><input id="card-password" data-testid="card-password" type="password" className={fieldClass(false, !!problem)} value={password} placeholder={card.connected ? t("card.passwordKept") : undefined} autoComplete="new-password" onChange={(event) => { setProblem(null); setPassword(event.target.value) }} /></Labelled>
        </div>
        <p className="text-[14px] text-muted-foreground">{t("card.from")}</p>
        <Labelled label={t("card.mode")}><Choice label={t("card.mode")} value={test ? "test" : "real"} onChange={(mode) => setTest(mode === "test")} options={[{ id: "real", label: t("card.real") }, { id: "test", label: t("card.trial") }]} /></Labelled>
      </>}
      {problem && <p role="alert" data-testid="card-problem" className="text-[14.5px] font-medium text-red-700 dark:text-red-400">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {open && <Button data-crm-accent="" className="h-12 !rounded-xl px-5 text-[15px]" disabled={busy} data-testid="card-on" onClick={() => void save(true)}>{busy && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t("card.on")}</Button>}
        {card.active && !open && <button type="button" className={TEXT_LINK} onClick={() => setOpen(true)}>{t("card.changeLogin")}</button>}
        {card.active && <Button variant="outline" className="h-12 !rounded-xl px-5 text-[15px]" disabled={busy} data-testid="card-off" onClick={() => void save(false)}>{t("card.off")}</Button>}
      </div>
    </>
  )
}
