"use client"

/**
 * A password through a WhatsApp code — Time's own flow (src/app/api/v1/mtm/mobile/auth/code*): the code to the
 * number, the six digits, the new password. Used for the first password, a forgotten one and «Parolu dəyiş».
 * Ends signed in: the kabinet keeps the new session itself.
 */
import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { PasswordRules, passwordIsAcceptable } from "@/components/settings/password-field"
import { kabinetCall, KabinetError } from "@/components/kabinet/kabinet-api"
import { useRefusal } from "@/components/kabinet/use-refusal"

type Step = { kind: "send" } | { kind: "code"; challengeId: string | null; waitUntil: number } | { kind: "password"; setupToken: string; name: string | null }

export function KabinetCodeFlow({ company, phone, onDone, onBack, lead }: {
  company: string
  phone: string
  onDone: () => void
  onBack?: () => void
  lead?: string
}) {
  const t = useTranslations("kabinet"), locale = useLocale()
  const [step, setStep] = useState<Step>({ kind: "send" })
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (step.kind !== "code") return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [step.kind])

  const refusal = useRefusal()
  const say = (error: unknown) => setProblem(refusal(error))

  async function send() {
    setBusy(true); setProblem(null)
    try {
      const sent = await kabinetCall<{ resendAfterSeconds: number; challengeId: string | null }>("/code", { method: "POST", body: { company, phone, language: locale === "ru" || locale === "en" ? locale : "az" } })
      setStep({ kind: "code", challengeId: sent.challengeId, waitUntil: Date.now() + sent.resendAfterSeconds * 1000 })
      setCode("")
    } catch (error) { say(error) } finally { setBusy(false) }
  }

  async function check() {
    if (step.kind !== "code") return
    setBusy(true); setProblem(null)
    try {
      const checked = await kabinetCall<{ setupToken: string; name: string | null }>("/code/verify", { method: "POST", body: { company, phone, code, challengeId: step.challengeId } })
      setStep({ kind: "password", setupToken: checked.setupToken, name: checked.name })
    } catch (error) { say(error) } finally { setBusy(false) }
  }

  async function setNewPassword() {
    if (step.kind !== "password") return
    setBusy(true); setProblem(null)
    try {
      await kabinetCall("/password", { method: "POST", body: { company, setupToken: step.setupToken, password } })
      onDone()
    } catch (error) {
      // The permission the code gave has run out: the number is confirmed again from the start.
      if (error instanceof KabinetError && error.code === "MTM_PASSWORD_SETUP_EXPIRED") setStep({ kind: "send" })
      say(error)
    } finally { setBusy(false) }
  }

  const wait = step.kind === "code" ? Math.max(0, Math.ceil((step.waitUntil - now) / 1000)) : 0

  return (
    <div className="kb-flow" data-testid="kabinet-code-flow">
      {step.kind === "send" && <>
        <p className="kb-lead">{lead ?? t("signIn.codeLead")}</p>
        <button type="button" className="mw-btn mw-btn-main kb-wide" disabled={busy} onClick={send} data-testid="kabinet-send-code">
          {busy ? t("signIn.sending") : t("signIn.sendCode")}
        </button>
      </>}
      {step.kind === "code" && <form className="kb-form" onSubmit={(event) => { event.preventDefault(); void check() }}>
        <p className="kb-lead" role="status">{t("signIn.codeSent", { phone })}</p>
        <label className="kb-field">
          <span className="kb-label">{t("signIn.code")}</span>
          <input className="kb-input kb-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="kabinet-code" autoFocus />
        </label>
        <button type="submit" className="mw-btn mw-btn-main kb-wide" disabled={busy || code.length !== 6}>{t("signIn.checkCode")}</button>
        {wait > 0
          ? <p className="kb-hint">{t("signIn.resendIn", { seconds: wait })}</p>
          : <button type="button" className="kb-link" onClick={send} disabled={busy}>{t("signIn.resend")}</button>}
      </form>}
      {step.kind === "password" && <form className="kb-form" onSubmit={(event) => { event.preventDefault(); if (passwordIsAcceptable(password)) void setNewPassword() }}>
        <p className="kb-lead">{step.name ? t("signIn.newPasswordTitle", { name: step.name }) : t("signIn.newPasswordTitleNoName")}</p>
        <label className="kb-field">
          <span className="kb-label">{t("signIn.newPassword")}</span>
          <input className="kb-input" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} data-testid="kabinet-new-password" autoFocus />
        </label>
        <PasswordRules password={password} />
        <p className="kb-hint">{t("signIn.sameInTime")}</p>
        <button type="submit" className="mw-btn mw-btn-main kb-wide" disabled={busy || !passwordIsAcceptable(password)} data-testid="kabinet-set-password">{t("signIn.setPassword")}</button>
      </form>}
      {problem && <p className="kb-error" role="alert">{problem}</p>}
      {onBack && <button type="button" className="kb-link" onClick={onBack}>{t("signIn.back")}</button>}
    </div>
  )
}
