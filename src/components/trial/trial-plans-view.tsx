"use client"

/**
 * `/trial` — a trial company chooses a plan (src/lib/trial; the mockup — docs/mockups/trial-and-pos,
 * «Sınaq: CRM-in içində»). While the trial runs it is a page one may open any day; once it is over
 * it is the only page the company reaches: what was kept and until when, the plans, taking the data
 * out. «I want this plan» is a request to LeadDrive — no card is asked here.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { signOut } from "next-auth/react"
import { ArrowRight, Check, CircleCheck, Download, Handshake, IdCard, Hourglass, Lock, Mail, MessageCircle, ShieldCheck, UserRound, Users } from "lucide-react"
import { TENANT_PLANS } from "@/lib/tenant-plans"
import { signOutCallbackUrl } from "@/lib/tenant-domain"
import { TRIAL_DAYS, TRIAL_GRACE_DAYS, TRIAL_WARN_DAYS } from "@/lib/trial/trial"
import "./trial.css"

type Plan = "starter" | "professional" | "enterprise"
const PLANS: Plan[] = ["starter", "professional", "enterprise"]
const PLAN_NAME: Record<Plan, string> = { starter: "Starter", professional: "Professional", enterprise: "Enterprise" }

type Trial = {
  company: string
  endsAt: string
  ended: boolean
  daysLeft: number
  day: number
  of: number
  keptUntil: string
  asked: { plan: string; at: string } | null
  counts: { contacts: number; companies: number; leads: number; deals: number; people: number; employees: number }
}
type Loaded = { trial: Trial | null; mayAsk: boolean; contact: { whatsapp: string | null; email: string } }

/** A day as it is written here: 21.01.2027. */
function dayText(iso: string): string {
  const date = new Date(iso)
  const two = (value: number) => String(value).padStart(2, "0")
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`
}

export function TrialPlansView() {
  const t = useTranslations("trial.plans")
  const locale = useLocale()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [asking, setAsking] = useState<Plan | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [extended, setExtended] = useState(false)
  const plansRef = useRef<HTMLElement | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/trial", { cache: "no-store" })
      const answer = (await response.json()) as { success?: boolean; data?: Loaded }
      if (!response.ok || !answer.data) throw new Error("not read")
      setLoaded(answer.data)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function ask(plan: Plan) {
    setProblem(null)
    setAsking(plan)
    try {
      const response = await fetch("/api/v1/trial/plan-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan }) })
      const answer = (await response.json().catch(() => null)) as { success?: boolean; code?: string; data?: { extended?: boolean } } | null
      if (!response.ok || !answer?.success) {
        setProblem(answer?.code === "ADMIN_ONLY" ? t("adminOnly") : t("notSent"))
        return
      }
      setExtended(answer.data?.extended === true)
      await load()
    } catch {
      setProblem(t("notSent"))
    } finally {
      setAsking(null)
    }
  }

  const trial = loaded?.trial ?? null
  const warn = trial ? trial.daysLeft <= TRIAL_WARN_DAYS : false
  const share = trial ? Math.min(100, Math.max(4, Math.round((trial.day / Math.max(1, trial.of)) * 100))) : 0
  const askedPlan = trial?.asked && (PLANS as string[]).includes(trial.asked.plan) ? (trial.asked.plan as Plan) : null
  const contactHref = loaded?.contact.whatsapp
    ? `https://wa.me/${loaded.contact.whatsapp}?text=${encodeURIComponent(t("whatsappText", { company: trial?.company ?? "" }))}`
    : loaded ? `mailto:${loaded.contact.email}` : null

  return (
    <div className="tr" lang={locale}>
      <header className="tr-top">
        <span className="tr-brand"><i aria-hidden>L</i>LeadDrive</span>
        {trial && !trial.ended
          ? <Link className="tr-btn" href="/" data-testid="trial-back">{t("back")}</Link>
          : <button type="button" className="tr-btn" onClick={() => void signOut({ callbackUrl: signOutCallbackUrl() })} data-testid="trial-sign-out">{t("signOut")}</button>}
      </header>

      <main className="tr-wrap">
        {failed && (
          <div className="tr-said" role="alert" data-testid="trial-failed">
            <Hourglass aria-hidden />
            <div><b>{t("failed")}</b><div className="tr-acts"><button type="button" className="tr-btn" onClick={() => void load()}>{t("again")}</button></div></div>
          </div>
        )}

        {loaded && !trial && (
          <div className="tr-panel" data-testid="trial-none">
            <p>{t("none")}</p>
            <div className="tr-foot"><Link className="tr-btn pri" href="/">{t("back")}</Link></div>
          </div>
        )}

        {trial && (
          <>
            <div className="tr-bar">
              <h1><small>{trial.company}</small>{t("title")}</h1>
              <span className={`tr-count${trial.ended ? " end" : warn ? " warn" : ""}`} data-testid="trial-count">
                {trial.ended ? <Lock aria-hidden /> : <Hourglass aria-hidden />}
                {trial.ended ? t("ended") : t("left", { count: trial.daysLeft })}
                {!trial.ended && <span className="bar" aria-hidden><i style={{ width: `${share}%` }} /></span>}
              </span>
            </div>

            {trial.ended && (
              <section className="tr-hero tr-lock" data-testid="trial-ended">
                <div>
                  <h2>{t("over.title")}</h2>
                  <p>{t("over.text")}</p>
                  <div className="tr-acts">
                    <button type="button" className="tr-btn pri big" onClick={() => plansRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} data-testid="trial-choose">
                      {t("over.choose")}<span className="arr" aria-hidden><ArrowRight /></span>
                    </button>
                    {contactHref && (
                      <a className="tr-btn big" href={contactHref} target="_blank" rel="noopener noreferrer" data-testid="trial-contact">
                        {loaded?.contact.whatsapp ? <MessageCircle aria-hidden /> : <Mail aria-hidden />}
                        {loaded?.contact.whatsapp ? t("over.whatsapp") : t("over.mail")}
                      </a>
                    )}
                  </div>
                </div>
                <ul className="tr-kept">
                  {trial.counts.employees > 0 && <li><span><IdCard aria-hidden />{t("kept.employees")}</span><b>{trial.counts.employees}</b></li>}
                  {!(trial.counts.employees > 0 && trial.counts.contacts + trial.counts.deals + trial.counts.leads === 0) && <>
                  <li><span><Users aria-hidden />{t("kept.contacts")}</span><b>{trial.counts.contacts}</b></li>
                  <li><span><Handshake aria-hidden />{t("kept.deals")}</span><b>{trial.counts.deals}</b></li>
                  <li><span><UserRound aria-hidden />{t("kept.leads")}</span><b>{trial.counts.leads}</b></li>
                  </>}
                  <li className="until"><span><ShieldCheck aria-hidden />{t("kept.until")}</span><b>{t("kept.untilDay", { day: dayText(trial.keptUntil) })}</b></li>
                </ul>
              </section>
            )}

            {askedPlan && (
              <div className="tr-sent" role="status" data-testid="trial-asked">
                <span className="tr-it g"><CircleCheck aria-hidden /></span>
                <b>{t("asked.title", { plan: PLAN_NAME[askedPlan] })}</b>
                <span>{extended ? t("asked.extended", { days: TRIAL_GRACE_DAYS }) : t("asked.text")}</span>
              </div>
            )}

            <section className="tr-panel" ref={plansRef} data-testid="trial-plans">
              <p>{t("intro")}</p>
              <div className="tr-plans">
                {PLANS.map((plan) => {
                  const limits = TENANT_PLANS[plan]
                  const recommended = plan === "professional"
                  return (
                    <article key={plan} className={`tr-plan${recommended ? " rec" : ""}`} data-testid={`trial-plan-${plan}`}>
                      {recommended ? <span className="tr-pill o">{t("yours")}</span> : <span aria-hidden />}
                      <h3>{PLAN_NAME[plan]}</h3>
                      <p className="lim">
                        {limits.maxUsers < 0 ? t("unlimited") : t("limits", { users: limits.maxUsers, contacts: limits.maxContacts.toLocaleString(locale === "en" ? "en-US" : "ru-RU") })}
                      </p>
                      <ul>
                        {[1, 2, 3].map((line) => <li key={line}><Check aria-hidden />{t(`features.${plan}.${line}`)}</li>)}
                      </ul>
                      {loaded?.mayAsk ? (
                        <button
                          type="button"
                          className={`tr-btn wide${recommended ? " pri" : ""}`}
                          disabled={asking !== null}
                          onClick={() => void ask(plan)}
                          data-testid={`trial-ask-${plan}`}
                        >
                          {asking === plan ? t("asking") : askedPlan === plan ? t("askedThis") : t("want")}
                        </button>
                      ) : (
                        <span className="tr-fine">{t("adminOnly")}</span>
                      )}
                    </article>
                  )
                })}
              </div>
              {problem && <span className="tr-err" role="alert" data-testid="trial-problem">{problem}</span>}
              <div className="tr-foot">
                {loaded?.mayAsk && (
                  <a className="tr-btn" href={`/api/v1/trial/export?lang=${locale}`} data-testid="trial-export"><Download aria-hidden />{t("export")}</a>
                )}
                <span className="tr-fine">{trial.ended ? t("keptNote", { day: dayText(trial.keptUntil) }) : t("runningNote", { days: TRIAL_DAYS })}</span>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  )
}
