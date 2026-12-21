"use client"

/**
 * «Kabinetim» sign-in: the company, the number and the password of Time. The company comes from the link HR sent
 * (`/kabinet/<code>`), the company's own address, or what this browser remembers; only when none is there is it
 * asked. A first password or a forgotten one is set with a WhatsApp code, as in Time.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { PhoneInput } from "@/components/ui/phone-input"
import { COMPANY_KEY, kabinetCall, store } from "@/components/kabinet/kabinet-api"
import { KabinetCodeFlow } from "@/components/kabinet/kabinet-code-flow"
import { useRefusal } from "@/components/kabinet/use-refusal"

type Company = { slug: string; name: string | null; known: boolean | null }

export function KabinetSignIn({ initialCompany, onSignedIn }: { initialCompany: string | null; onSignedIn: () => void }) {
  const t = useTranslations("kabinet")
  const refusal = useRefusal()
  const [company, setCompany] = useState<Company | null>(initialCompany ? { slug: initialCompany, name: null, known: null } : null)
  const [typedCompany, setTypedCompany] = useState("")
  const [phone, setPhone] = useState("")
  const [password, setPassword] = useState("")
  const [mode, setMode] = useState<"password" | "code">("password")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  // The company's name, so the person sees where they sign in. An unknown code is asked again.
  useEffect(() => {
    if (!company || company.known !== null) return
    let gone = false
    fetch(`/api/v1/public/tenant-branding?slug=${encodeURIComponent(company.slug)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((json: { data?: { name?: string; suspended?: boolean } | null }) => {
        if (gone) return
        const name = json?.data && !json.data.suspended ? json.data.name ?? null : null
        setCompany((current) => current && current.slug === company.slug ? { ...current, name, known: Boolean(name) } : current)
        if (!name) setProblem(t("errors.MTM_COMPANY_NOT_FOUND"))
      })
      .catch(() => { if (!gone) setCompany((current) => current ? { ...current, known: true } : current) })
    return () => { gone = true }
  }, [company, t])

  function chooseCompany(event: React.FormEvent) {
    event.preventDefault()
    const slug = typedCompany.trim().toLowerCase()
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) { setProblem(t("errors.MTM_COMPANY_NOT_FOUND")); return }
    setProblem(null)
    setCompany({ slug, name: null, known: null })
  }

  async function signIn(event: React.FormEvent) {
    event.preventDefault()
    if (!company) return
    setBusy(true); setProblem(null)
    try {
      await kabinetCall("/session", { method: "POST", body: { company: company.slug, phone, password } })
      store(COMPANY_KEY, company.slug)
      onSignedIn()
    } catch (error) {
      setProblem(refusal(error))
      setPassword("")
    } finally { setBusy(false) }
  }

  const done = () => { if (company) store(COMPANY_KEY, company.slug); onSignedIn() }

  return (
    <div className="kb-signin" data-testid="kabinet-sign-in">
      <div className="mw-block kb-signin-card">
        <div className="kb-signin-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="mw-ico"><img src="/icons/kabinet/account.svg" alt="" width={36} height={36} /></span>
          <div>
            <h1 className="kb-title">{t("signIn.title")}</h1>
            {company?.name && <p className="kb-company" data-testid="kabinet-company-name">{company.name}</p>}
          </div>
        </div>
        <p className="kb-lead">{t("signIn.lead")}</p>

        {!company || company.known === false ? (
          <form className="kb-form" onSubmit={chooseCompany}>
            <label className="kb-field">
              <span className="kb-label">{t("signIn.companyCode")}</span>
              <input className="kb-input" value={typedCompany} onChange={(event) => setTypedCompany(event.target.value)} autoCapitalize="none" autoComplete="organization" data-testid="kabinet-company" autoFocus />
              <span className="kb-hint">{t("signIn.companyHint")}</span>
            </label>
            <button type="submit" className="mw-btn mw-btn-main kb-wide">{t("signIn.submit")}</button>
          </form>
        ) : mode === "password" ? (
          <form className="kb-form" onSubmit={signIn}>
            <label className="kb-field">
              <span className="kb-label">{t("signIn.phone")}</span>
              <PhoneInput value={phone} onValueChange={setPhone} data-testid="kabinet-phone" />
            </label>
            <label className="kb-field">
              <span className="kb-label">{t("signIn.password")}</span>
              <input className="kb-input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} data-testid="kabinet-password" />
            </label>
            <button type="submit" className="mw-btn mw-btn-main kb-wide" disabled={busy || !phone || !password} data-testid="kabinet-sign-in-submit">
              {busy ? t("signIn.checking") : t("signIn.submit")}
            </button>
            <button type="button" className="kb-link" onClick={() => { setProblem(null); setMode("code") }} data-testid="kabinet-forgot">{t("signIn.forgot")}</button>
          </form>
        ) : (
          <div className="kb-form">
            <p className="kb-sub">{t("signIn.codeTitle")}</p>
            <label className="kb-field">
              <span className="kb-label">{t("signIn.phone")}</span>
              <PhoneInput value={phone} onValueChange={setPhone} />
            </label>
            {phone.length >= 9
              ? <KabinetCodeFlow key={phone} company={company.slug} phone={phone} onDone={done} onBack={() => setMode("password")} />
              : <button type="button" className="kb-link" onClick={() => setMode("password")}>{t("signIn.back")}</button>}
          </div>
        )}
        {problem && <p className="kb-error" role="alert" data-testid="kabinet-sign-in-problem">{problem}</p>}
        {company && <button type="button" className="kb-link kb-quiet" onClick={() => { setCompany(null); setTypedCompany(""); setProblem(null) }}>{t("signIn.companyChange")}</button>}
        <p className="kb-hint kb-center">{t("signIn.timeHint")}</p>
      </div>
    </div>
  )
}
