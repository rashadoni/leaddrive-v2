"use client"

/**
 * «Помощник настройки» — the page (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci` — «Давай»): the steps on
 * the left, the step being done in the middle, what is already set up on the right.
 *
 * A step saves through the settings' own routes — the company's details, the ƏDV rate and the bank account through
 * «Настройки → Счета» (PUT /api/v1/settings/invoice), a channel on «Kanallar» or «Почта компании» — and is done when
 * the thing is there, so nothing here has to be filled in twice. Any step can be put off.
 */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Check, Mail, MessageCircle, Percent, ReceiptText, Search, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ibanValid } from "@/lib/clm/requisites-read"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import {
  SETUP_HOME_PATH, TAX_REGIMES, nextSetupStep, regimeRate, shownRegime, typedAccount,
  type SetupFacts, type SetupHelperData, type SetupStepId, type TaxRegime,
} from "@/lib/setup-helper"
import { SETUP_STEP_ICONS } from "./setup-helper-invite"
import { useSetupHelper } from "./use-setup-helper"

type Words = ReturnType<typeof useTranslations>
interface TaxpayerCard { voen: string; name: string; address: string | null; director: string | null; active: boolean | null; vatPayer: boolean | null }

/** Saves a part of «Настройки → Счета»: the route merges what is sent into what is kept. */
async function saveInvoiceSettings(fields: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch("/api/v1/settings/invoice", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) })
    return res.ok
  } catch {
    return false
  }
}

/** What a step has set up, in a line: the right column and the list of steps say it the same way. */
function stepResult(step: SetupStepId, facts: SetupFacts, t: Words): string {
  if (step === "company") return facts.company.name
  if (step === "tax") {
    const regime = facts.tax.regime
    if (regime) return t(`tax.${regime}`)
    return facts.tax.rate && facts.tax.rate > 0 ? t("tax.rate", { rate: Math.round(facts.tax.rate * 100) }) : t("tax.rateNone")
  }
  if (step === "bank") {
    if (!facts.bank.account) return t("bank.others", { count: facts.bank.others })
    return `${facts.bank.bankName ? `${facts.bank.bankName} · ` : ""}•••• ${facts.bank.account.slice(-4)}`
  }
  if (facts.channels.whatsapp > 0) return t("channels.whatsappOn", { count: facts.channels.whatsapp })
  return t("channels.mailOn", { domain: facts.channels.mailDomain ?? "" })
}

export function SetupHelperPage() {
  const t = useTranslations("setupHelper")
  const { load, reload, preference, setPreference } = useSetupHelper()
  /** The step on the screen: the person's choice, or the first that waits. `done` — the closing screen. */
  const [chosen, setChosen] = useState<SetupStepId | "done" | null>(null)
  /** What the tax register said about the company, for the next step's choice. */
  const [registerVat, setRegisterVat] = useState<boolean | null>(null)

  if (load.state === "loading") return <p className="p-8 text-center text-sm text-muted-foreground">{t("page.loading")}</p>
  if (load.state === "failed") return <Calm title={t("page.loadFailed")} text="" testId="setup-helper-failed" />
  if (load.state === "not-allowed") return <Calm title={t("page.adminOnly")} text={t("page.adminOnlyText")} testId="setup-helper-admin-only" />
  if (load.state === "nothing") return <Calm title={t("page.nothing")} text={t("page.nothingText")} testId="setup-helper-nothing" good />

  const { steps, facts, home } = load.data
  const current: SetupStepId | "done" = chosen ?? nextSetupStep(steps, preference.skipped) ?? "done"
  const done = steps.filter((step) => step.done).length
  const skipped = steps.filter((step) => !step.done && preference.skipped.includes(step.id)).length
  const homeName = t(`names.${home}`)

  /** After a step: on to the next that waits, or to the closing screen. */
  const onward = (data: SetupHelperData | null, put: SetupStepId[] = preference.skipped) => {
    setChosen(nextSetupStep(data?.steps ?? steps, put) ?? "done")
  }
  const saved = async () => {
    toast.success(t("page.saved"))
    onward(await reload())
  }
  const skip = (step: SetupStepId) => {
    const put = preference.skipped.includes(step) ? preference.skipped : [...preference.skipped, step]
    setPreference({ ...preference, skipped: put })
    onward(null, put)
  }
  // Leaving with steps still waiting: the home screen shows the narrow line, not the whole invitation again.
  const leave = () => { if (done < steps.length && preference.view === "invite") setPreference({ ...preference, view: "later" }) }

  const summary = (
    <ul className="space-y-2" data-testid="setup-helper-summary">
      {steps.map((step) => {
        const Icon = SETUP_STEP_ICONS[step.id]
        const put = !step.done && preference.skipped.includes(step.id)
        return (
          <li key={step.id} data-step={step.id} data-done={step.done} className="flex items-start gap-2.5 text-sm">
            <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${step.done ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`} aria-hidden>
              {step.done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
            </span>
            <span className="min-w-0">
              <b className="block font-medium leading-snug">{t(`steps.${step.id}.title`)}</b>
              <span className="block break-words text-xs text-muted-foreground">{step.done ? stepResult(step.id, facts, t) : put ? t("page.skipped") : t("page.notYet")}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )

  if (current === "done") {
    return (
      <section data-testid="setup-helper-done" className="mx-auto grid max-w-4xl gap-6 rounded-2xl border border-border bg-card p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" aria-hidden><Check className="h-6 w-6" /></span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">{t("done.title")}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{skipped > 0 ? t("done.textSkipped", { count: steps.length, done, skipped }) : t("done.text", { count: steps.length, done })}</p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Button asChild size="lg" className="w-full px-4 sm:w-auto sm:px-8">
              <Link href={SETUP_HOME_PATH[home]} onClick={leave} data-testid="setup-helper-go">{t("done.go", { name: homeName })}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Link>
            </Button>
            {done < steps.length && <Button size="lg" variant="outline" className="w-full px-4 sm:w-auto sm:px-6" onClick={() => setChosen(steps.find((step) => !step.done)!.id)} data-testid="setup-helper-review">{t("done.review")}</Button>}
          </div>
        </div>
        <aside><h2 className="mb-3 text-sm font-semibold">{t("page.summary")}</h2>{summary}</aside>
      </section>
    )
  }

  const Icon = SETUP_STEP_ICONS[current]
  return (
    <div className="space-y-5" data-testid="setup-helper-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("page.title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("page.subtitle")}</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_17rem]">
        <nav aria-label={t("page.title")} className="rounded-2xl border border-border bg-card p-4">
          <p className="flex items-baseline gap-2"><b className="text-2xl font-semibold tabular-nums">{t("page.progress", { done, count: steps.length })}</b><span className="text-xs text-muted-foreground">{t("page.progressWord")}</span></p>
          <ol className="mt-3 space-y-1" data-testid="setup-helper-steps">
            {steps.map((step) => {
              const StepIcon = SETUP_STEP_ICONS[step.id]
              const now = step.id === current
              const put = !step.done && preference.skipped.includes(step.id)
              return (
                <li key={step.id}>
                  <button
                    type="button" data-testid="setup-helper-step" data-step={step.id} aria-current={now ? "step" : undefined}
                    onClick={() => setChosen(step.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${now ? "bg-muted font-semibold" : ""}`}
                  >
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${now ? "bg-primary/15 text-primary" : step.done ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`} aria-hidden>
                      {step.done && !now ? <Check className="h-4 w-4" /> : <StepIcon className="h-4 w-4" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block leading-snug">{t(`steps.${step.id}.title`)}</span>
                      {!now && (step.done || put) && <small className="block truncate text-xs font-normal text-muted-foreground">{step.done ? stepResult(step.id, facts, t) : t("page.skipped")}</small>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          <Button asChild variant="outline" size="sm" className="mt-4 w-full">
            <Link href={SETUP_HOME_PATH[home]} onClick={leave} data-testid="setup-helper-close">{t("page.close")}</Link>
          </Button>
        </nav>

        <section className="min-w-0 rounded-2xl border border-border bg-card p-5 sm:p-6" data-testid="setup-helper-current" data-step={current}>
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary" aria-hidden><Icon className="h-5 w-5" /></span>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold leading-snug">{t(`steps.${current}.title`)}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{t(`steps.${current}.why`)}</p>
            </div>
          </div>
          <div className="mt-5">
            {current === "company" && <CompanyStep key="company" facts={facts} home={home} onSaved={saved} onSkip={() => skip("company")} onRegister={setRegisterVat} />}
            {current === "tax" && <TaxStep key="tax" facts={facts} registerVat={registerVat} onSaved={saved} onSkip={() => skip("tax")} />}
            {current === "bank" && <BankStep key="bank" facts={facts} home={home} onSaved={saved} onSkip={() => skip("bank")} onNext={() => onward(null)} />}
            {current === "channels" && <ChannelsStep key="channels" facts={facts} onSkip={() => skip("channels")} onNext={() => onward(null)} />}
          </div>
        </section>

        <aside className="rounded-2xl border border-border bg-card p-4 lg:col-span-2 xl:col-span-1">
          <h2 className="mb-3 text-sm font-semibold">{t("page.summary")}</h2>
          {summary}
        </aside>
      </div>
    </div>
  )
}

function Calm({ title, text, testId, good = false }: { title: string; text: string; testId: string; good?: boolean }) {
  return (
    <div data-testid={testId} className="mx-auto flex max-w-2xl items-start gap-4 rounded-2xl border border-border bg-card p-6">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${good ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`} aria-hidden><Check className="h-5 w-5" /></span>
      <div><h1 className="text-lg font-semibold leading-snug">{title}</h1>{text && <p className="mt-1 text-sm text-muted-foreground">{text}</p>}</div>
    </div>
  )
}

/** The two things under every step: do it, or put it off. */
function StepActions({ children, skip, onSkip, busy = false }: { children: React.ReactNode; skip: string; onSkip: () => void; busy?: boolean }) {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      {children}
      <button type="button" disabled={busy} onClick={onSkip} data-testid="setup-helper-skip" className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50">{skip}</button>
    </div>
  )
}

const requisitesPath = (home: SetupHelperData["home"]) => (home === "finance" ? "/settings/invoice-settings" : "/contracts/requisites")

function CompanyStep({ facts, home, onSaved, onSkip, onRegister }: { facts: SetupFacts; home: SetupHelperData["home"]; onSaved: () => void; onSkip: () => void; onRegister: (vat: boolean | null) => void }) {
  const t = useTranslations("setupHelper")
  const [voen, setVoen] = useState(facts.company.voen)
  const [card, setCard] = useState<TaxpayerCard | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<"find" | "save" | null>(null)
  const kept = facts.company.name !== "" && !card

  const find = async () => {
    const digits = voen.replace(/\D/g, "")
    if (digits.length !== 10) { setProblem(t("company.needVoen")); return }
    setBusy("find")
    setProblem(null)
    setCard(null)
    try {
      const res = await fetch("/api/v1/settings/setup-helper/taxpayer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voen: digits }) })
      const body = await res.json().catch(() => null) as { data?: TaxpayerCard; code?: string } | null
      if (res.ok && body?.data) {
        setCard(body.data)
        onRegister(body.data.vatPayer)
      } else setProblem(body?.code === "NOT_FOUND" ? t("company.notFound") : body?.code === "INVALID_VOEN" ? t("company.needVoen") : body?.code === "RATE_LIMITED" ? t("company.busy") : t("company.unavailable"))
    } catch {
      setProblem(t("company.unavailable"))
    } finally {
      setBusy(null)
    }
  }
  const confirm = async () => {
    if (!card) return
    setBusy("save")
    const ok = await saveInvoiceSettings({
      companyName: card.name, companyVoen: card.voen,
      ...(card.address ? { companyAddress: card.address } : {}),
      // Who signs is the company's own word: the register's director is written only where nobody was named.
      ...(card.director && !facts.company.director ? { signerName: card.director } : {}),
    })
    setBusy(null)
    if (ok) onSaved()
    else setProblem(t("page.saveFailed"))
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-56">
          <Label htmlFor="setup-voen">{t("company.voen")}</Label>
          <Input
            id="setup-voen" inputMode="numeric" autoComplete={NO_AUTOFILL} maxLength={14} value={voen} className={problem ? PROBLEM_FIELD : undefined}
            onChange={(e) => { setVoen(e.target.value); setProblem(null) }}
            onKeyDown={(e) => { if (e.key === "Enter") void find() }}
          />
        </div>
        <Button variant={card || kept ? "outline" : "default"} disabled={busy !== null} onClick={() => void find()} data-testid="setup-company-find">
          <Search className="mr-1.5 h-4 w-4" aria-hidden />{busy === "find" ? t("company.finding") : card || kept ? t("company.again") : t("company.find")}
        </Button>
      </div>
      {problem && <FieldProblem text={problem} testId="setup-company-problem" />}

      {(card || kept) && (
        <div data-testid="setup-company-card" className="mt-4 rounded-xl border border-border bg-muted/30 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <b className="text-base font-semibold leading-snug">{card ? card.name : facts.company.name}</b>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              {card ? <><ShieldCheck className="h-3.5 w-3.5" aria-hidden />{t("company.fromRegister")}</> : <><Check className="h-3.5 w-3.5" aria-hidden />{t("company.current")}</>}
            </span>
          </div>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("company.voen")}</dt><dd className="tabular-nums">{card ? card.voen : facts.company.voen}</dd>
            {(card ? card.address : facts.company.address) && <><dt className="text-muted-foreground">{t("company.address")}</dt><dd>{card ? card.address : facts.company.address}</dd></>}
            {(card ? card.director : facts.company.director) && <><dt className="text-muted-foreground">{t("company.director")}</dt><dd>{card ? card.director : facts.company.director}</dd></>}
          </dl>
          {card?.active === false && <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{t("company.inactive")}</p>}
          {card?.vatPayer === true && <p className="mt-2 text-xs text-muted-foreground">{t("company.vatPayer")}</p>}
        </div>
      )}

      {card ? (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <Button size="lg" disabled={busy !== null} onClick={() => void confirm()} data-testid="setup-company-confirm">{t("company.confirm")}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Button>
          {/* Not what the register says: the company's details are typed on their own page, and the step is done there. */}
          <Link href={requisitesPath(home)} data-testid="setup-company-manual" className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">{t("company.manual")}</Link>
        </div>
      ) : (
        <StepActions skip={t("company.noVoen")} onSkip={onSkip} busy={busy !== null}>{null}</StepActions>
      )}
    </div>
  )
}

function TaxStep({ facts, registerVat, onSaved, onSkip }: { facts: SetupFacts; registerVat: boolean | null; onSaved: () => void; onSkip: () => void }) {
  const t = useTranslations("setupHelper")
  const kept = shownRegime(facts.tax)
  // What the register said a step ago chooses for a company that has not chosen yet — and says so.
  const suggested = kept === null && registerVat === true
  const [regime, setRegime] = useState<TaxRegime | null>(kept ?? (suggested ? "vat" : null))
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    if (!regime) { setProblem(t("tax.choose")); return }
    setBusy(true)
    const ok = await saveInvoiceSettings({ taxRegime: regime, defaultTaxRate: regimeRate(regime) })
    setBusy(false)
    if (ok) onSaved()
    else setProblem(t("page.saveFailed"))
  }

  return (
    <div>
      {/* One under another: three across left each too narrow for an invoice's line and its sum. */}
      <div className="grid gap-3" role="radiogroup" aria-label={t("steps.tax.title")}>
        {TAX_REGIMES.map((option) => {
          const on = regime === option
          const vat = option === "vat"
          const Mark = vat ? Percent : ReceiptText
          return (
            <button
              key={option} type="button" role="radio" aria-checked={on} data-testid="setup-tax-option" data-regime={option}
              onClick={() => { setRegime(option); setProblem(null) }}
              className={`flex flex-col gap-3 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-3">
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} aria-hidden>{on && <Check className="h-3 w-3" />}</span>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${on ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`} aria-hidden><Mark className="h-[18px] w-[18px]" /></span>
                <span className="min-w-0">
                  <b className="block text-sm font-semibold leading-snug">{t(`tax.${option}`)}</b>
                  <small className="block text-xs text-muted-foreground">{t(`tax.${option}Text`)}</small>
                </span>
              </span>
              <span className="block w-full shrink-0 space-y-1 rounded-lg border border-dashed border-border bg-background p-2.5 text-xs tabular-nums sm:w-56" aria-hidden>
                <span className="flex justify-between gap-3 whitespace-nowrap"><span>{t("tax.service")}</span><span>1 000,00 ₼</span></span>
                {vat && <span className="flex justify-between gap-3 whitespace-nowrap text-muted-foreground"><span>{t("tax.vatLine")}</span><span>180,00 ₼</span></span>}
                <span className="flex justify-between gap-3 whitespace-nowrap border-t border-border pt-1 font-semibold"><span>{t("tax.total")}</span><span>{vat ? "1 180,00" : "1 000,00"} ₼</span></span>
              </span>
            </button>
          )
        })}
      </div>
      {suggested && regime === "vat" && <p className="mt-3 text-xs text-muted-foreground" data-testid="setup-tax-suggested">{t("tax.registerSays")}</p>}
      {problem && <FieldProblem text={problem} testId="setup-tax-problem" />}
      <StepActions skip={t("tax.skip")} onSkip={onSkip} busy={busy}>
        <Button size="lg" disabled={busy} onClick={() => void confirm()} data-testid="setup-tax-confirm">{t("tax.confirm")}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Button>
      </StepActions>
    </div>
  )
}

function BankStep({ facts, home, onSaved, onSkip, onNext }: { facts: SetupFacts; home: SetupHelperData["home"]; onSaved: () => void; onSkip: () => void; onNext: () => void }) {
  const t = useTranslations("setupHelper")
  const [bank, setBank] = useState(facts.bank.bankName)
  const [account, setAccount] = useState(facts.bank.account)
  const [problems, setProblems] = useState<{ bank?: string; account?: string; save?: string }>({})
  const [busy, setBusy] = useState(false)

  const add = async () => {
    const number = typedAccount(account)
    const found: typeof problems = {}
    if (!bank.trim()) found.bank = t("bank.needBank")
    if (!number) found.account = t("bank.needAccount")
    else if (!ibanValid(number)) found.account = t("bank.badAccount")
    setProblems(found)
    if (found.bank || found.account) return
    setBusy(true)
    const ok = await saveInvoiceSettings({ bankName: bank.trim(), bankAccount: number })
    setBusy(false)
    if (ok) onSaved()
    else setProblems({ save: t("page.saveFailed") })
  }

  return (
    <div>
      {facts.bank.others > 0 && !facts.bank.account && <p className="mb-3 text-sm text-muted-foreground" data-testid="setup-bank-others">{t("bank.others", { count: facts.bank.others })}</p>}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <Label htmlFor="setup-bank">{t("bank.bank")}</Label>
          <Input id="setup-bank" autoComplete={NO_AUTOFILL} maxLength={200} value={bank} placeholder={t("bank.bankPlaceholder")} className={problems.bank ? PROBLEM_FIELD : undefined} onChange={(e) => { setBank(e.target.value); setProblems({}) }} />
          {problems.bank && <FieldProblem text={problems.bank} testId="setup-bank-problem" />}
        </div>
        <div>
          <Label htmlFor="setup-account">{t("bank.account")}</Label>
          <Input id="setup-account" autoComplete={NO_AUTOFILL} maxLength={50} value={account} placeholder="AZ00 XXXX 0000 0000 0000 0000 0000" className={`tabular-nums ${problems.account ? PROBLEM_FIELD : ""}`} onChange={(e) => { setAccount(e.target.value); setProblems({}) }} />
          {problems.account && <FieldProblem text={problems.account} testId="setup-account-problem" />}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        <Link href={requisitesPath(home)} className="underline underline-offset-2">{t("bank.more")}</Link>
      </p>
      {problems.save && <FieldProblem text={problems.save} testId="setup-bank-save-problem" />}
      <StepActions skip={t("bank.skip")} onSkip={onSkip} busy={busy}>
        <Button size="lg" disabled={busy} onClick={() => void add()} data-testid="setup-bank-add">{t("bank.add")}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Button>
        {facts.bank.others > 0 && !facts.bank.account && <Button size="lg" variant="outline" onClick={onNext} data-testid="setup-bank-next">{t("page.next")}</Button>}
      </StepActions>
    </div>
  )
}

function ChannelsStep({ facts, onSkip, onNext }: { facts: SetupFacts; onSkip: () => void; onNext: () => void }) {
  const t = useTranslations("setupHelper")
  const { whatsapp, mail, mailDomain } = facts.channels
  // A channel is connected on its own screen; coming back, the step reads what is there.
  const any = whatsapp > 0 || mail === "live"
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col rounded-xl border border-border p-4" data-testid="setup-channel" data-channel="whatsapp" data-on={whatsapp > 0}>
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" aria-hidden><MessageCircle className="h-[18px] w-[18px]" /></span>
          <h3 className="mt-2.5 text-sm font-semibold">{t("channels.whatsapp")}</h3>
          <p className="mt-0.5 flex-1 text-xs text-muted-foreground">{whatsapp > 0 ? t("channels.whatsappOn", { count: whatsapp }) : t("channels.whatsappText")}</p>
          <Button asChild size="sm" variant="outline" className="mt-3 self-start"><Link href="/settings/channels">{whatsapp > 0 ? t("channels.open") : t("channels.connectWhatsapp")}</Link></Button>
        </div>
        <div className="flex flex-col rounded-xl border border-border p-4" data-testid="setup-channel" data-channel="mail" data-on={mail === "live"}>
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><Mail className="h-[18px] w-[18px]" /></span>
          <h3 className="mt-2.5 text-sm font-semibold">{t("channels.mail")}</h3>
          <p className="mt-0.5 flex-1 text-xs text-muted-foreground">
            {mail === "live" ? t("channels.mailOn", { domain: mailDomain ?? "" }) : mail === "pending" ? t("channels.mailPending", { domain: mailDomain ?? "" }) : mail === "failed" ? t("channels.mailFailed", { domain: mailDomain ?? "" }) : t("channels.mailText")}
          </p>
          <Button asChild size="sm" variant="outline" className="mt-3 self-start"><Link href="/settings/smtp-settings">{mail === "none" ? t("channels.connectMail") : t("channels.openMail")}</Link></Button>
        </div>
      </div>
      {any ? (
        <div className="mt-5"><Button size="lg" onClick={onNext} data-testid="setup-channels-next">{t("page.next")}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Button></div>
      ) : (
        <StepActions skip={t("channels.skip")} onSkip={onSkip}>{null}</StepActions>
      )}
    </div>
  )
}
