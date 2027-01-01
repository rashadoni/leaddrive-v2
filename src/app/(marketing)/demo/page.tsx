"use client"

import { useEffect, useRef, useState } from "react"
import { ModuleScenes } from "@/components/marketing/module-scenes"
import Link from "next/link"
import { Particles } from "@/components/ui/particles"
import { ArrowRight, BadgeCheck, Hourglass, Loader2, Sparkles } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { prepareDemoFormSolution, type DemoFormSolutionPayload } from "@/lib/demo-center/form-challenge-client"
import { useCompanyCheck, type CompanyField } from "@/components/access-gate/use-company-check"
import { COMPANY_REFUSALS } from "@/lib/access-gate/rules"
import { COMPANY_EMAIL } from "@/lib/constants"
import { DEMO_DEFAULT_MODULE_IDS, DEMO_JOURNEY_MODULES } from "@/lib/demo-center/journey/modules"

const CHALLENGE_ENDPOINT = "/api/v1/public/demo-requests/challenge"

const FIELD = "w-full rounded-xl border border-[#001E3C]/15 bg-white px-4 py-3 text-base text-[#001E3C] placeholder:text-[#001E3C]/40 focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/25 transition-colors"
const LABEL = "mb-1.5 block text-sm font-medium text-[#001E3C]/75"

/**
 * The request: the VÖEN first (owner, 2026-12-27: without it nobody asks for a demo), then — once the
 * tax registry has named the company — who asks and how to answer them. Nothing opens from here: the
 * request goes to the owner, and the link comes by email after his «allow» (src/lib/access-gate).
 */
function DemoRequestForm({ locale }: { locale: string }) {
  const t = useTranslations("demo")
  const g = useTranslations("accessGate")
  const company = useCompanyCheck()
  const [submitted, setSubmitted] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The bot check is solved while the visitor types (form-challenge.ts).
  const solution = useRef<Promise<DemoFormSolutionPayload | null> | null>(null)
  useEffect(() => { solution.current = prepareDemoFormSolution(CHALLENGE_ENDPOINT) }, [])

  if (submitted) {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-8 text-center" data-testid="demo-waiting">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10">
          <Hourglass className="h-6 w-6 text-emerald-600" />
        </div>
        <h3 className="text-xl font-semibold text-[#001E3C]">{t("formSubmitted")}</h3>
        <p className="mt-2 text-base text-[#001E3C]/70">{t("formSubmittedDesc")}</p>
      </div>
    )
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (!company.ready) return
        setLoading(true)
        setError(null)
        const form = e.currentTarget
        const data = new FormData(form)
        try {
          const challenge = await (solution.current ?? prepareDemoFormSolution(CHALLENGE_ENDPOINT))
          // Spent by this attempt either way; a retry needs a fresh one.
          solution.current = prepareDemoFormSolution(CHALLENGE_ENDPOINT)
          const response = await fetch("/api/v1/public/demo-requests", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              voen: company.voen,
              company: company.name,
              name: data.get("name"),
              jobTitle: data.get("jobTitle"),
              email: data.get("email"),
              phone: data.get("phone"),
              message: data.get("message"),
              requestedModules: data.getAll("modules").map(String),
              locale: ["az", "ru", "en"].includes(locale) ? locale : "az",
              consent: data.has("consent"),
              noCopy: data.has("noCopy"),
              website: data.get("website"),
              challenge,
            }),
          })
          const result = await response.json().catch(() => ({})) as { code?: string }
          if (!response.ok) {
            const refusal = COMPANY_REFUSALS.find((code) => code === result.code)
            if (refusal) return company.refuse(refusal)
            throw new Error("refused")
          }
          setSubmitted(true)
        } catch {
          setError(t("formError"))
        } finally {
          setLoading(false)
        }
      }}
      className="space-y-5"
    >
      <div className="absolute -left-[9999px]" aria-hidden="true">
        <label htmlFor="demo-website">Website</label>
        <input id="demo-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      {!company.abroad && <div>
        <label htmlFor="demo-voen" className={LABEL}>{g("voen")}</label>
        <input
          id="demo-voen"
          value={company.voen}
          onChange={(event) => company.type(event.target.value)}
          inputMode="numeric"
          autoComplete="off"
          required
          placeholder={g("voenPlaceholder")}
          aria-describedby="demo-voen-said"
          className={`${FIELD} text-lg font-semibold tracking-[0.12em] placeholder:text-base placeholder:font-normal placeholder:tracking-normal`}
          data-testid="demo-voen"
        />
        <div id="demo-voen-said" aria-live="polite"><CompanySaid company={company} /></div>
      </div>}
      {(company.abroad || company.state === "unchecked") && (
        <div>
          <label htmlFor="demo-company" className={LABEL}>{g("companyName")}</label>
          <input id="demo-company" required maxLength={160} autoComplete="organization" value={company.name} onChange={(event) => company.typeName(event.target.value)} className={FIELD} data-testid="demo-company" />
          {company.abroad && <button type="button" onClick={() => company.setAbroad(false)} className="mt-1 min-h-11 text-sm text-[#001E3C]/70 underline underline-offset-4 hover:text-[#001E3C]" data-testid="demo-in-azerbaijan">{g("inAzerbaijan")}</button>}
        </div>
      )}
      {(company.abroad || company.state === "active" || company.state === "unchecked") && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="demo-name" className={LABEL}>{t("labelName")}</label>
              <input required id="demo-name" name="name" type="text" maxLength={120} autoComplete="name" placeholder={t("placeholderName")} className={FIELD} />
            </div>
            <div>
              <label htmlFor="demo-job-title" className={LABEL}>{t("labelJobTitle")}</label>
              <input id="demo-job-title" name="jobTitle" type="text" maxLength={120} autoComplete="organization-title" placeholder={t("placeholderJobTitle")} className={FIELD} />
            </div>
            <div>
              <label htmlFor="demo-email" className={LABEL}>{t("labelEmail")}</label>
              <input required id="demo-email" name="email" type="email" maxLength={254} autoComplete="email" placeholder="email@company.com" className={FIELD} />
            </div>
            <div>
              <label htmlFor="demo-phone" className={LABEL}>{t("labelPhone")}</label>
              <input required id="demo-phone" name="phone" type="tel" minLength={5} maxLength={40} autoComplete="tel" placeholder={company.abroad ? "+1 555 000 0000" : "+994 XX XXX XX XX"} className={FIELD} />
            </div>
          </div>
          {/* The demo opens with these modules first (owner, 2026-10-18: «клиент
              заранее смог выбрать, какие модули ему интересны, по умолчанию —
              ИИ-звонки, омни-канал и сделки»). */}
          <fieldset>
            <legend className={LABEL}>{t("modulesLabel")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {DEMO_JOURNEY_MODULES.map((module) => (
                <label key={module.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-[#001E3C]/12 bg-white px-3 py-2 text-sm text-[#001E3C] has-[:checked]:border-[#EA580C]/60 has-[:checked]:bg-[#EA580C]/5">
                  <input
                    type="checkbox"
                    name="modules"
                    value={module.id}
                    defaultChecked={DEMO_DEFAULT_MODULE_IDS.includes(module.id)}
                    className="h-4 w-4 rounded border-[#001E3C]/20 accent-[#EA580C]"
                  />
                  <span>{t(`modules.${module.id}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="demo-message" className={LABEL}>{t("labelMessage")}</label>
            <textarea id="demo-message" name="message" rows={2} maxLength={2000} placeholder={t("placeholderMessage")} className={`${FIELD} resize-none`} />
          </div>
          <div className="space-y-3">
            {(["noCopy", "consent"] as const).map((name) => (
              <label key={name} className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#001E3C]/75">
                <input required name={name} type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#001E3C]/20 accent-[#EA580C]" />
                <span>{name === "noCopy" ? g("noCopy") : t("consent")}</span>
              </label>
            ))}
          </div>
          {error ? <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> : null}
          <button
            type="submit"
            disabled={loading}
            className="group inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-[#EA580C] px-6 py-3 text-base font-semibold text-white shadow-lg shadow-[#EA580C]/20 transition-all hover:bg-[#EA580C]/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? t("sending") : t("requestDemo")}
            {!loading && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />}
          </button>
        </>
      )}
    </form>
  )
}

/** Under the VÖEN: what the registry said, in words and with what to do about it. */
function CompanySaid({ company }: { company: CompanyField }) {
  const g = useTranslations("accessGate")
  if (company.asking) return <p className="mt-2 flex items-center gap-2 text-sm text-[#001E3C]/60"><Loader2 className="h-4 w-4 animate-spin" />{g("checking")}</p>
  if (!company.state) return <p className="mt-2 text-sm text-[#001E3C]/60">{g("voenHint")}</p>
  if (company.state === "active") {
    return (
      <div className="mt-3 flex items-start gap-3 rounded-xl border border-emerald-600/25 bg-emerald-500/10 p-4" data-testid="demo-company-found">
        <BadgeCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
        <div className="min-w-0"><p className="break-words text-base font-semibold text-[#001E3C]">{company.name}</p><p className="text-sm text-emerald-800">{g("active")}</p></div>
      </div>
    )
  }
  if (company.state === "unchecked") return <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{g("unchecked")}</p>
  return (
    <div role="alert" className="mt-3 space-y-1 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" data-testid="demo-company-refused">
      <p className="font-medium">{g(company.state)}</p>
      {company.state === "missing" && <p>{g.rich("missingHelp", { email: COMPANY_EMAIL, a: (chunks) => <a className="font-medium underline underline-offset-2" href={`mailto:${COMPANY_EMAIL}`}>{chunks}</a> })}</p>}
    </div>
  )
}

export default function DemoPage() {
  const t = useTranslations("demo")
  const locale = useLocale()

  return (
    <div>
      {/* Hero with form */}
      <section className="relative bg-gradient-to-b from-white via-[#F3F4F7] to-white pt-24 pb-20 overflow-hidden">
        <Particles className="absolute inset-0" quantity={50} color="#EA580C" size={0.4} staticity={40} ease={80} />
        <div className="absolute top-1/4 -left-32 w-96 h-96 bg-[#EA580C]/10 rounded-full blur-[128px]" />
        <div className="absolute bottom-1/4 -right-32 w-96 h-96 bg-[#EA580C]/5 rounded-full blur-[128px]" />

        <div className="relative mx-auto max-w-7xl px-4 lg:px-8">
          <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
            {/* Left: Text */}
            <div className="stagger-children">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-[#EA580C]/30 bg-[#EA580C]/5 px-4 py-1.5 text-sm text-[#EA580C]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {t("badge")}
                </span>
              </div>
              <h1 className="mt-6 text-4xl lg:text-5xl font-bold tracking-tight text-[#001E3C] leading-tight">
                {t("heroTitle1")}{" "}
                <span className="text-[#EA580C]">
                  {t("heroTitle2")}
                </span>
              </h1>
              <p className="mt-4 text-lg text-[#001E3C]/60 leading-relaxed">
                {t("heroDescription")}
              </p>

              <div className="mt-8 space-y-3">
                {[
                  t("bullet1"),
                  t("bullet2"),
                  t("bullet3"),
                ].map((item) => (
                  <div key={item} className="flex items-center gap-2.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#EA580C]" />
                    <span className="text-sm text-[#001E3C]/80">{item}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: the request. The demo opens from the link that is mailed
                after the owner has allowed it (2026-12-27) — there is no way
                into it from this page without one. */}
            <div className="rounded-2xl border border-[#001E3C]/10 bg-white p-6 shadow-lg lg:p-8">
              <h2 className="text-lg font-semibold text-[#001E3C]">{t("requestDemo")}</h2>
              <p className="mt-1 text-sm text-[#001E3C]/60">{t("formDescription")}</p>
              <div className="mt-5">
                <DemoRequestForm locale={locale} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Product story — the same scenario vignettes the landing uses.
          The old gallery rendered public/marketing/*.png, which were captured
          on the live tenant and leaked client names, phone
          numbers and the company's own P&L to anonymous visitors
          (docs/isms/evidence/2026-08-31-marketing-screenshots-data-exposure.md).
          Scenes carry the same story with nothing real in them; real captures
          can return once a seeded demo tenant exists. */}
      <ModuleScenes />

      {/* CTA */}
      <section className="relative bg-gradient-to-br from-[#EA580C] to-[#9A3412] py-16 overflow-hidden">
        <Particles className="absolute inset-0" quantity={30} color="#ffffff" size={0.3} staticity={50} ease={80} />
        <div className="relative mx-auto max-w-4xl px-4 lg:px-8 text-center">
          <h2 className="text-3xl font-bold text-white">
            {t("ctaTitle1")}{" "}
            <span className="text-white/90">{t("ctaTitle2")}</span>
          </h2>
          <p className="mt-3 text-white/70">{t("ctaDescription")}</p>
          {/* The block promises the trial, so its first button starts one (owner, 2026-12-22):
              /start is where a company registers itself (src/lib/trial). Until that day the only
              button here led to the prices. */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={locale === "ru" || locale === "en" ? `/start?lang=${locale}` : "/start"}
              data-testid="demo-start-trial"
              className="group inline-flex items-center gap-2 rounded-full border-2 border-white bg-white px-6 py-3.5 text-base font-semibold text-[#9A3412] shadow-lg shadow-black/10 hover:bg-white/90 transition-all"
            >
              {t("startTrial")}
              <ArrowRight className="h-4 w-4 group-hover:translate-x-0.5 transition-transform" />
            </Link>
            <Link
              href="/plans"
              className="inline-flex items-center gap-2 rounded-full border-2 border-white/30 bg-white/10 px-6 py-3.5 text-base font-semibold text-white hover:bg-white/20 transition-all"
            >
              {t("viewPricing")}
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
