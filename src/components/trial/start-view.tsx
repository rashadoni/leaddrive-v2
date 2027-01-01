"use client"

/**
 * `/start` — a company registers itself for a trial (src/lib/trial; the mockup —
 * docs/mockups/trial-and-pos, «Sınaq: qeydiyyat»): the company's VÖEN, a name and a WhatsApp number →
 * the code sent to that number → the e-mail the answer goes to. No card.
 *
 * There the page stops: since 2026-12-27 the owner allows each registration (src/lib/access-gate;
 * mockup — docs/mockups/demo-gate). His «allow» mails a link back here with an `invite`; the person sets
 * a password and the page signs them in with it, so nobody is sent a temporary password.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import {
  ArrowRight, BadgeCheck, Building2, CalendarCheck, Check, CircleAlert, FileText, Handshake, Hourglass, IdCard, LayoutGrid, ListTodo, LoaderCircle, MailCheck, MessagesSquare, ShieldCheck, Wallet,
} from "lucide-react"
import { signIn } from "@/lib/auth-signin"
import { REMEMBER_ME_FIELD } from "@/lib/auth-session-lifetime"
import { enterSignedInApp } from "@/lib/enter-signed-in-app"
import { prepareDemoFormSolution, type DemoFormSolutionPayload } from "@/lib/demo-center/form-challenge-client"
import { TRIAL_DAYS, TRIAL_KEPT_DAYS, TRIAL_WANTS, onlyPersonnel, trialPasswordProblem, type TrialWant } from "@/lib/trial/trial"
import type { CameFrom } from "@/lib/came-from"
import { useCompanyCheck } from "@/components/access-gate/use-company-check"
import { COMPANY_REFUSALS } from "@/lib/access-gate/rules"
import { COMPANY_EMAIL } from "@/lib/constants"
import "./trial.css"

const CHALLENGE = "/api/v1/public/trial/challenge"
const LOCALES = ["az", "ru", "en"] as const

const WANT_ICON: Record<TrialWant, typeof Handshake> = {
  sales: Handshake, chat: MessagesSquare, docs: FileText, fin: Wallet, hr: IdCard, meet: CalendarCheck, tasks: ListTodo,
}

type Step = "company" | "code" | "email" | "waiting" | "allowed" | "password" | "ready"
type Field = "voen" | "company" | "name" | "phone" | "noCopy" | "code" | "email" | "password"
/** Something the page says instead of the form's next step, with a way out. */
type Said = "full" | "unavailable" | "used" | "signIn" | "refused" | "inviteOver" | "inviteUsed" | null

/** Who opened the page by the link of the «access is open» letter; `state` says whether the link still works. */
export type StartInvite = { token: string; state: "good" | "over" | "used"; company: string; email: string }

type Answer = {
  success?: boolean
  code?: string
  field?: Field
  sentTo?: string
  resendInSeconds?: number
  retryAfterSeconds?: number
  attemptsLeft?: number
  noWhatsApp?: boolean
  ticket?: string
  email?: string
  waiting?: boolean
  allowed?: boolean
}

async function post(path: string, body: unknown): Promise<Answer> {
  try {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    return ((await response.json().catch(() => null)) as Answer | null) ?? { code: "ERROR" }
  } catch {
    return { code: "NETWORK" }
  }
}

export function StartView({ initialWants = ["sales"], from = null, invite = null, abroad = false }: { initialWants?: TrialWant[]; from?: CameFrom | null; invite?: StartInvite | null; abroad?: boolean }) {
  const t = useTranslations("trial.start")
  const g = useTranslations("accessGate")
  const locale = useLocale()
  const invited = invite?.state === "good" ? invite : null
  const [step, setStep] = useState<Step>(invited ? "password" : "company")
  const company = useCompanyCheck(abroad)
  const [noCopy, setNoCopy] = useState(false)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [wants, setWants] = useState<TrialWant[]>(initialWants)
  const [website, setWebsite] = useState("")
  const [code, setCode] = useState("")
  const [email, setEmail] = useState(invited?.email ?? "")
  const [password, setPassword] = useState("")
  const [shown, setShown] = useState(false)
  const [sentTo, setSentTo] = useState("")
  const [ticket, setTicket] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ field: Field | null; text: string } | null>(null)
  const [said, setSaid] = useState<Said>(invite?.state === "over" ? "inviteOver" : invite?.state === "used" ? "inviteUsed" : null)
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(0)
  const solution = useRef<Promise<DemoFormSolutionPayload | null> | null>(null)
  const first = useRef<HTMLInputElement | null>(null)

  // The bot check is solved while the person types; by the first button it is done.
  useEffect(() => {
    solution.current = prepareDemoFormSolution(CHALLENGE)
  }, [])

  useEffect(() => {
    first.current?.focus()
  }, [step])

  useEffect(() => {
    if (step !== "code") return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [step])

  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000))
  // Sent by staffdrive.app: that site's name, and what it sells — Personnel, with contracts beside it.
  const sd = from === "staffdrive"
  // Personnel alone is not a CRM, and StaffDrive never is: the page does not call it one.
  const staff = sd || onlyPersonnel(wants)
  const offered = sd ? TRIAL_WANTS.filter((want) => want === "hr" || want === "docs" || initialWants.includes(want)) : TRIAL_WANTS
  const steps = useMemo(() => ["company", "code", "password"] as const, [])
  const at = step === "company" ? 0 : step === "code" ? 1 : step === "email" ? 2 : 3
  /** The registration's three steps; the letter's link opens past them. */
  const registering = step === "company" || step === "code" || step === "email"

  function refused(answer: Answer): void {
    const key = answer.code ?? "ERROR"
    if (key === "FULL") return setSaid("full")
    if (key === "CODE_UNAVAILABLE") return setSaid("unavailable")
    if (key === "NUMBER_USED") return setSaid("used")
    if (key === "REFUSED") return setSaid("refused")
    if (key === "INVITE_OVER") return setSaid("inviteOver")
    const ofCompany = COMPANY_REFUSALS.find((code) => code === key)
    if (ofCompany && ofCompany !== "VOEN_REQUIRED") return company.refuse(ofCompany)
    const seconds = answer.retryAfterSeconds ?? 60
    const text = (() => {
      switch (key) {
        case "VOEN_REQUIRED": company.refuse("VOEN_REQUIRED"); return g("required")
        case "BAD_COMPANY": return g("nameRequired")
        case "CONSENT_REQUIRED": return g("noCopyRequired")
        case "BAD_NAME": return t("errors.name")
        case "BAD_PHONE": return t(company.abroad ? "abroad.phoneError" : "errors.phone")
        case "CODE_NOT_SENT": return answer.noWhatsApp ? t("errors.noWhatsApp") : t("errors.notSent")
        case "CODE_TOO_SOON": return t("errors.tooSoon", { seconds })
        case "CODE_TOO_MANY": return t("errors.tooMany", { minutes: Math.max(1, Math.ceil(seconds / 60)) })
        case "SLOW_DOWN": return t("errors.slowDown", { minutes: Math.max(1, Math.ceil(seconds / 60)) })
        case "CHECK_AGAIN": return t("errors.checkAgain")
        case "CODE_WRONG": return answer.attemptsLeft === undefined ? t("errors.codeWrong") : t("errors.codeWrongLeft", { count: answer.attemptsLeft })
        case "CODE_EXPIRED": return t("errors.codeExpired")
        case "CODE_LOCKED": return t("errors.codeLocked")
        case "TICKET_OVER": return t("errors.ticketOver")
        case "BAD_EMAIL": return t("errors.email")
        case "EMAIL_TAKEN": return t("errors.emailTaken")
        case "PASSWORD_SHORT": return t("errors.passwordShort")
        case "PASSWORD_LONG": return t("errors.passwordLong")
        case "PASSWORD_WEAK": return t("errors.passwordWeak")
        case "BUSY": return t("errors.busy")
        case "NETWORK": return t("errors.network")
        default: return t("errors.other")
      }
    })()
    const field: Field | null = answer.field
      ?? (key.startsWith("CODE_") && step === "code" ? "code" : key.startsWith("CODE_") ? "phone" : null)
    setProblem({ field, text })
    if (key === "TICKET_OVER") {
      setStep("company")
      setCode("")
    }
  }

  async function sendCode(): Promise<boolean> {
    setProblem(null)
    setSaid(null)
    if (!company.abroad && company.state === null) { setProblem({ field: "voen", text: company.asking ? g("checking") : g("required") }); return false }
    if (!company.abroad && (company.state === "missing" || company.state === "closed")) return false
    if (!company.ready) { setProblem({ field: "company", text: g("nameRequired") }); return false }
    if (name.trim().length < 2) { setProblem({ field: "name", text: t("errors.name") }); return false }
    if (phone.replace(/\D/g, "").length < 9) { setProblem({ field: "phone", text: t(company.abroad ? "abroad.phoneError" : "errors.phone") }); return false }
    if (!noCopy) { setProblem({ field: "noCopy", text: g("noCopyRequired") }); return false }
    setBusy(true)
    const asked = { voen: company.voen, company: company.name, name, phone, wants, locale, noCopy, website }
    let challenge = await solution.current
    let answer = await post("/api/v1/public/trial/code", { ...asked, challenge })
    if (answer.code === "CHECK_AGAIN") {
      // The check did not load, or the tab sat open for hours: one fresh one, then the person is told.
      solution.current = prepareDemoFormSolution(CHALLENGE)
      challenge = await solution.current
      answer = await post("/api/v1/public/trial/code", { ...asked, challenge })
    }
    setBusy(false)
    if (!answer.success) { refused(answer); return false }
    setSentTo(answer.sentTo || phone)
    setResendAt(Date.now() + (answer.resendInSeconds ?? 60) * 1000)
    setNow(Date.now())
    setCode("")
    setStep("code")
    return true
  }

  async function confirmCode() {
    setProblem(null)
    if (code.length !== 6) return setProblem({ field: "code", text: t("errors.codeWrong") })
    setBusy(true)
    const answer = await post("/api/v1/public/trial/verify", { phone, code })
    setBusy(false)
    if (answer.success && answer.email) setEmail(answer.email)
    // The owner has allowed it already: the letter with the link has just gone again.
    if (answer.success && answer.allowed) return setStep("allowed")
    if (!answer.success || !answer.ticket) return refused(answer)
    setTicket(answer.ticket)
    setStep(answer.waiting ? "waiting" : "email")
  }

  async function send() {
    setProblem(null)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setProblem({ field: "email", text: t("errors.email") })
    setBusy(true)
    const answer = await post("/api/v1/public/trial/ask", { ticket, email: email.trim(), ...(from ? { from } : {}) })
    setBusy(false)
    if (!answer.success) return refused(answer)
    setStep("waiting")
  }

  async function finish() {
    setProblem(null)
    const weak = trialPasswordProblem(password)
    if (weak) return setProblem({ field: "password", text: t(weak === "short" ? "errors.passwordShort" : weak === "long" ? "errors.passwordLong" : "errors.passwordWeak") })
    setBusy(true)
    const answer = await post("/api/v1/public/trial/finish", { invite: invited?.token, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if (!answer.success) { setBusy(false); return refused(answer) }
    setStep("ready")
    // The CRM opens in the language the person registered in.
    document.cookie = `NEXT_LOCALE=${locale};path=/;max-age=${365 * 24 * 60 * 60}`
    const entered = await signIn("credentials", {
      email: answer.email ?? email.trim(),
      password,
      [REMEMBER_ME_FIELD]: "0",
      callbackUrl: `${window.location.origin}/`,
      redirect: false,
    })
    setBusy(false)
    if (!entered?.ok || entered.error) return setSaid("signIn")
    // A full page load, like after any sign-in: the CRM's document is not this page's.
    enterSignedInApp()
  }

  /** A field being corrected is no longer marked wrong: its message goes with the first keystroke. */
  const corrected = (field: Field) => setProblem((current) => (current?.field === field ? null : current))
  const edit = (field: Field, set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(field === "code" ? event.target.value.replace(/\D/g, "").slice(0, 6) : event.target.value)
    corrected(field)
  }

  const fieldError = (field: Field) => (problem?.field === field ? <span className="tr-err" role="alert" data-testid={`start-error-${field}`}>{problem.text}</span> : null)

  return (
    <div className="tr" lang={locale} data-site={sd ? "staffdrive" : "leaddrive"}>
      <header className="tr-top">
        {sd
          ? <a className="tr-brand" href="https://staffdrive.app"><svg viewBox="0 0 34 34" aria-hidden><rect width="34" height="34" rx="10" fill="#d9421f" /><circle cx="17" cy="11.5" r="4.6" fill="#fff" /><path d="M7.5 27c.6-6 4.6-8.8 9.5-8.8s8.9 2.8 9.5 8.8z" fill="#ffc533" /></svg>StaffDrive</a>
          : <a className="tr-brand" href="/start"><i aria-hidden>L</i>LeadDrive</a>}
        <nav className="tr-lang" aria-label={t("language")}>
          {LOCALES.map((item) => (
            <a key={item} href={`/start?lang=${item}${staff ? "&for=hr" : ""}${from ? `&from=${from}` : ""}${invited ? `&go=${encodeURIComponent(invited.token)}` : ""}`} aria-current={item === locale ? "true" : undefined}>{item.toUpperCase()}</a>
          ))}
        </nav>
      </header>

      <main className="tr-wrap">
        <section className="tr-hero tr-join">
          <div className="tr-pitch">
            <h1>{t.rich("headline", { days: TRIAL_DAYS, em: (chunks) => <em>{chunks}</em> })}</h1>
            <p>{t(company.abroad ? (staff ? "abroad.staffLead" : "abroad.lead") : staff ? "staff.lead" : "lead")}</p>
            <ul className="tr-prom">
              <li><span className="tr-it o"><Building2 aria-hidden /></span><b>{t("promises.now")}</b><small>{t(staff ? "staff.nowText" : "promises.nowText")}</small></li>
              <li><span className="tr-it a"><LayoutGrid aria-hidden /></span><b>{t("promises.only")}</b><small>{t("promises.onlyText")}</small></li>
              <li><span className="tr-it g"><ShieldCheck aria-hidden /></span><b>{t("promises.kept", { days: TRIAL_DAYS })}</b><small>{t("promises.keptText", { days: TRIAL_KEPT_DAYS })}</small></li>
            </ul>
          </div>

          <div className="tr-form">
            {(registering || step === "waiting") && (
              <ol className="tr-steps" aria-label={t("stepsLabel")}>
                {steps.map((item, index) => (
                  <FragmentStep key={item} line={index > 0} state={index < at ? "ok" : index === at ? "on" : ""} number={index + 1} label={t(`steps.${item}`)} />
                ))}
              </ol>
            )}

            {said && (
              <div className="tr-said" role="alert" data-testid={`start-said-${said}`}>
                <CircleAlert aria-hidden />
                <div>
                  <b>{t(`said.${said}.title`)}</b>
                  <span>{t(`said.${said}.text`, { email: COMPANY_EMAIL })}</span>
                  {said !== "refused" && said !== "inviteOver" && (
                    <div className="tr-acts">
                      {said === "used" || said === "signIn" || said === "inviteUsed"
                        ? <a className="tr-btn pri" href="/login">{t("said.toSignIn")}</a>
                        : <a className="tr-btn pri" href="/demo">{t("said.toRequest")}</a>}
                    </div>
                  )}
                  {said === "inviteOver" && step === "password" && (
                    <div className="tr-acts"><button type="button" className="tr-btn pri" onClick={() => { setSaid(null); setStep("company") }}>{t("said.again")}</button></div>
                  )}
                </div>
              </div>
            )}

            {step === "company" && said !== "inviteUsed" && (
              <form className="tr-fields" noValidate onSubmit={(event) => { event.preventDefault(); void sendCode() }}>
                <div>
                  <h2>{t("company.title")}</h2>
                  <p>{t(company.abroad ? "abroad.text" : "company.text")}</p>
                </div>
                {!company.abroad && <div className="tr-voen">
                  <label className="tr-f">{g("voen")}
                    <input ref={first} className="voen" value={company.voen} onChange={(event) => { company.type(event.target.value); corrected("voen") }} inputMode="numeric" autoComplete="off" placeholder={g("voenPlaceholder")} aria-invalid={problem?.field === "voen" || company.state === "missing" || company.state === "closed"} aria-describedby="start-voen-said" data-testid="start-voen" />
                    {fieldError("voen")}
                  </label>
                  <div id="start-voen-said" aria-live="polite">
                    {company.asking && <span className="tr-hintline tr-asking"><LoaderCircle aria-hidden />{g("checking")}</span>}
                    {!company.asking && !company.state && !problem && <span className="tr-hintline">{g("voenHint")}</span>}
                    {company.state === "active" && <p className="tr-found" data-testid="start-company-found"><BadgeCheck aria-hidden /><span><b>{company.name}</b><small>{g("active")}</small></span></p>}
                    {(company.state === "missing" || company.state === "closed") && (
                      <p className="tr-refused" role="alert" data-testid="start-company-refused"><b>{g(company.state)}</b>{company.state === "missing" && <span>{g.rich("missingHelp", { email: COMPANY_EMAIL, a: (chunks) => <a href={`mailto:${COMPANY_EMAIL}`}>{chunks}</a> })}</span>}</p>
                    )}
                    {company.state === "unchecked" && <p className="tr-unchecked">{g("unchecked")}</p>}
                  </div>
                </div>}
                {(company.abroad || company.state === "unchecked") && (
                  <label className="tr-f">{g("companyName")}
                    <input ref={company.abroad ? first : undefined} value={company.name} onChange={(event) => { company.typeName(event.target.value); corrected("company") }} maxLength={120} autoComplete="organization" aria-invalid={problem?.field === "company"} data-testid="start-company" />
                    {fieldError("company")}
                  </label>
                )}
                {abroad && (
                  <button type="button" className="tr-link" onClick={() => { company.setAbroad(!company.abroad); setProblem(null) }} data-testid="start-abroad">{g(company.abroad ? "inAzerbaijan" : "notInAzerbaijan")}</button>
                )}
                <div className="tr-pair">
                  <label className="tr-f">{t("company.person")}
                    <input value={name} onChange={edit("name", setName)} maxLength={80} autoComplete="name" placeholder={t("company.personPlaceholder")} aria-invalid={problem?.field === "name"} data-testid="start-name" />
                    {fieldError("name")}
                  </label>
                  <label className="tr-f">{t("company.phone")}
                    <input value={phone} onChange={edit("phone", setPhone)} maxLength={24} inputMode="tel" autoComplete="tel" placeholder={company.abroad ? "+1 555 000 0000" : "+994 50 000 00 00"} aria-invalid={problem?.field === "phone"} data-testid="start-phone" />
                    {fieldError("phone")}
                  </label>
                </div>
                <input className="tr-hp" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(event) => setWebsite(event.target.value)} name="website" />
                <div>
                  <span className="tr-q" id="start-wants">{t("company.wants")}</span>
                  <div className="tr-wants" role="group" aria-labelledby="start-wants">
                    {offered.map((want) => {
                      const Icon = WANT_ICON[want]
                      const on = wants.includes(want)
                      return (
                        <button
                          key={want}
                          type="button"
                          className="tr-chip"
                          aria-pressed={on}
                          // The last one stays: a company with nothing in its menu is no trial.
                          disabled={on && wants.length === 1}
                          onClick={() => setWants((current) => (on ? current.filter((item) => item !== want) : [...current, want]))}
                          data-testid={`start-want-${want}`}
                        >
                          <Icon aria-hidden />{t(`wants.${want}`)}
                        </button>
                      )
                    })}
                  </div>
                </div>
                <label className="tr-check">
                  <input type="checkbox" checked={noCopy} onChange={(event) => { setNoCopy(event.target.checked); corrected("noCopy") }} data-testid="start-no-copy" />
                  <span>{g("noCopy")}{fieldError("noCopy")}</span>
                </label>
                {problem && !problem.field && <span className="tr-err" role="alert" data-testid="start-error">{problem.text}</span>}
                <div className="tr-acts">
                  <button type="submit" className="tr-btn pri big" disabled={busy} data-testid="start-send">
                    {busy ? t("sending") : t("company.send")}<span className="arr" aria-hidden><ArrowRight /></span>
                  </button>
                </div>
                <p className="tr-fine">{t("company.fine", { days: TRIAL_DAYS })}</p>
              </form>
            )}

            {step === "code" && (
              <form className="tr-fields" noValidate onSubmit={(event) => { event.preventDefault(); void confirmCode() }}>
                <div>
                  <h2>{t("code.title")}</h2>
                  <p>{t("code.text", { phone: sentTo })}</p>
                </div>
                <label className="tr-f">{t("code.label")}
                  <input
                    ref={first}
                    className="code"
                    value={code}
                    onChange={edit("code", setCode)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="••••••"
                    aria-invalid={problem?.field === "code"}
                    data-testid="start-code"
                  />
                  {fieldError("code")}
                </label>
                {problem && problem.field !== "code" && <span className="tr-err" role="alert" data-testid="start-error">{problem.text}</span>}
                <div className="tr-acts">
                  <button type="submit" className="tr-btn pri big" disabled={busy} data-testid="start-confirm">
                    {busy ? t("sending") : t("code.confirm")}<span className="arr" aria-hidden><ArrowRight /></span>
                  </button>
                  <button type="button" className="tr-link" disabled={busy} onClick={() => { setStep("company"); setProblem(null); setCode("") }} data-testid="start-change">{t("code.change")}</button>
                </div>
                <button type="button" className="tr-link" disabled={busy || wait > 0} onClick={() => void sendCode()} data-testid="start-resend">
                  {wait > 0 ? t("code.resendIn", { seconds: wait }) : t("code.resend")}
                </button>
              </form>
            )}

            {step === "email" && (
              <form className="tr-fields" noValidate onSubmit={(event) => { event.preventDefault(); void send() }}>
                <div>
                  <h2>{t("ask.title")}</h2>
                  <p>{t("ask.text")}</p>
                </div>
                <label className="tr-f">{t("ask.email")}
                  <input ref={first} type="email" value={email} onChange={edit("email", setEmail)} maxLength={254} autoComplete="email" placeholder="ad@sirket.az" aria-invalid={problem?.field === "email"} data-testid="start-email" />
                  {fieldError("email")}
                </label>
                {problem && !problem.field && <span className="tr-err" role="alert" data-testid="start-error">{problem.text}</span>}
                <div className="tr-acts">
                  <button type="submit" className="tr-btn pri big" disabled={busy} data-testid="start-ask">
                    {busy ? t("sending") : t("ask.send")}<span className="arr" aria-hidden><ArrowRight /></span>
                  </button>
                </div>
              </form>
            )}

            {(step === "waiting" || step === "allowed") && (
              <div className="tr-fields tr-wait" data-testid={`start-${step}`}>
                <span className="tr-it o" aria-hidden>{step === "waiting" ? <Hourglass /> : <MailCheck />}</span>
                <div>
                  <h2>{t(`${step}.title`)}</h2>
                  <p>{t(`${step}.text`, { email })}</p>
                  <p>{t("waiting.spam")}</p>
                </div>
                {step === "waiting" && <button type="button" className="tr-link" onClick={() => { setProblem(null); setStep("email") }} data-testid="start-fix-email">{t("waiting.fix")}</button>}
              </div>
            )}

            {step === "password" && (
              <form className="tr-fields" noValidate onSubmit={(event) => { event.preventDefault(); void finish() }}>
                <div>
                  <h2>{t("invited.title")}</h2>
                  <p>{t("invited.text", { company: invited?.company ?? "" })}</p>
                </div>
                <label className="tr-f">{t("password.email")}
                  <input type="email" value={email} readOnly autoComplete="username" data-testid="start-login" />
                  <span className="tr-hintline">{t("password.emailHint")}</span>
                </label>
                <label className="tr-f">{t("password.password")}
                  <span className="tr-pw">
                    <input ref={first} type={shown ? "text" : "password"} value={password} onChange={edit("password", setPassword)} maxLength={72} autoComplete="new-password" aria-invalid={problem?.field === "password"} data-testid="start-password" />
                    <button type="button" onClick={() => setShown((value) => !value)}>{shown ? t("password.hide") : t("password.show")}</button>
                  </span>
                  {fieldError("password") ?? <span className="tr-hintline">{t("password.rule")}</span>}
                </label>
                {problem && !problem.field && <span className="tr-err" role="alert" data-testid="start-error">{problem.text}</span>}
                <div className="tr-acts">
                  <button type="submit" className="tr-btn pri big" disabled={busy} data-testid="start-finish">
                    {busy ? t("making") : t(staff ? "staff.finish" : "password.finish")}<span className="arr" aria-hidden><ArrowRight /></span>
                  </button>
                </div>
              </form>
            )}

            {step === "ready" && (
              <div className="tr-fields" data-testid="start-ready">
                <div>
                  <h2>{t(staff ? "staff.readyTitle" : "ready.title")}</h2>
                  <p>{t("ready.text")}</p>
                </div>
                <ul className="tr-ready">
                  <li><Check aria-hidden />{t("ready.company")}</li>
                  <li><Check aria-hidden />{t("ready.menu")}</li>
                  {!staff && <li><Check aria-hidden />{t("ready.examples")}</li>}
                </ul>
              </div>
            )}
          </div>
        </section>
        <p className="tr-fine"><span>{t.rich("haveAccount", { a: (chunks) => <a href="/login">{chunks}</a> })}</span>{sd && <span>{t("staff.by")}</span>}</p>
      </main>
    </div>
  )
}

function FragmentStep({ line, state, number, label }: { line: boolean; state: "ok" | "on" | ""; number: number; label: string }) {
  return (
    <>
      {line && <li className="line" aria-hidden />}
      <li className={state} aria-current={state === "on" ? "step" : undefined}>
        <i>{state === "ok" ? <Check aria-hidden /> : number}</i>
        <b>{label}</b>
      </li>
    </>
  )
}
