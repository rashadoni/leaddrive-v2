"use client"

/**
 * «Tax risks» of the e-qaimə tab: what the tax registry says of everybody the company has invoices with. Nobody is asked
 * by itself — the registry is a public site: a person presses, and at most ten are asked, one after another.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, ChevronDown, CircleDashed, HelpCircle, Loader2, ShieldCheck, XCircle } from "lucide-react"
import { TaxCheckPanel, type TaxCheckState } from "@/components/contracts/tax-check-panel"
import { Button } from "@/components/ui/button"
import type { RiskParty, RiskState } from "@/lib/finance/e-qaime-risks"
import { FinanceApiError, useCheckEQaimeParty, useEQaimeRisks, useFinanceAccess } from "@/lib/finance/hooks"
import { formatDate } from "@/lib/format-date"

const CARD = "rounded-xl border border-border bg-card shadow-sm"
const LOOK: Record<RiskState, { icon: typeof XCircle; tone: string }> = {
  bad: { icon: XCircle, tone: "text-red-700 dark:text-red-400" },
  warn: { icon: AlertTriangle, tone: "text-amber-700 dark:text-amber-400" },
  unchecked: { icon: CircleDashed, tone: "text-muted-foreground" },
  partly: { icon: HelpCircle, tone: "text-muted-foreground" },
  good: { icon: CheckCircle2, tone: "text-emerald-700 dark:text-emerald-400" },
}
const STATES: RiskState[] = ["bad", "warn", "unchecked", "partly", "good"]
const PAGE = 30
type Asked = "busy" | "notfound" | "unavailable"

export function EQaimeRisksView({ own, money }: { own: string; money: (value: string | number) => string }) {
  const t = useTranslations("finance.eqaime.risks")
  const te = useTranslations("finance.eqaime")
  const locale = useLocale()
  const { canWrite } = useFinanceAccess()
  const { data, isError, refetch } = useEQaimeRisks(own)
  const ask = useCheckEQaimeParty()
  const [only, setOnly] = useState<RiskState | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)
  const [asked, setAsked] = useState<Record<string, Asked>>({})
  const [run, setRun] = useState<{ done: number; all: number } | null>(null)
  const [stopped, setStopped] = useState(false)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])

  if (isError) return <div className={`${CARD} py-12 text-center text-sm text-red-600`}>{te("loadError")}</div>
  if (!data) return <div className={`${CARD} flex justify-center py-12`}><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>

  const check = async (voens: string[]) => {
    if (run) return
    setStopped(false)
    for (const [index, voen] of voens.entries()) {
      if (!here.current) return
      setRun({ done: index, all: voens.length })
      setAsked((now) => ({ ...now, [voen]: "busy" }))
      let answer: Asked | null = null
      try {
        await ask(voen)
      } catch (error) {
        answer = error instanceof FinanceApiError && error.code === "NOT_IN_REGISTRY" ? "notfound" : "unavailable"
      }
      if (!here.current) return
      setAsked((now) => {
        const rest = { ...now }
        delete rest[voen]
        return answer ? { ...rest, [voen]: answer } : rest
      })
      // The registry is silent: the rest would only wait for the same silence.
      if (answer === "unavailable") { setStopped(true); break }
    }
    await refetch()
    if (here.current) setRun(null)
  }

  const list = data.parties.filter((party) => !only || party.state === only)
  const next = data.next.filter((voen) => asked[voen] !== "notfound")
  const panelState = (party: RiskParty): TaxCheckState => {
    const state = asked[party.voen]
    if (state) return { state }
    return party.check ? { state: "done", check: party.check } : { state: "idle" }
  }
  const row = (party: RiskParty, isOwn = false) => {
    const busy = asked[party.voen] === "busy"
    const { icon: Icon, tone } = LOOK[party.state]
    const opened = open === party.voen
    return (
      <li key={party.voen} data-testid={`risk-${party.voen}`} data-state={party.state}>
        <button type="button" aria-expanded={opened} onClick={() => setOpen(opened ? null : party.voen)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-muted/50 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden /> : <Icon className={`h-5 w-5 ${tone}`} aria-hidden />}
          <span className="min-w-0">
            <span className="block break-words font-medium">{party.name}</span>
            <span className="block text-xs text-muted-foreground">VÖEN {party.voen}{party.check && ` · ${t("checkedOn", { day: formatDate(party.check.checkedAt, locale, { day: "2-digit", month: "2-digit", year: "numeric" }) })}`}{party.old && ` · ${t("old")}`}</span>
            <span className={`block text-xs font-medium ${tone}`}>{t(`state.${party.state}`)}{party.reasons.length > 0 && party.state !== "partly" && `: ${party.reasons.map((reason) => t(`reason.${reason}`)).join(", ")}`}</span>
          </span>
          {!isOwn && <span className="text-right text-xs tabular-nums max-sm:col-start-2 max-sm:text-left">
            {party.bought !== 0 && <span className="block">{t("boughtFor", { sum: `${money(party.bought)} ₼` })}</span>}
            {party.sold !== 0 && <span className="block">{t("soldFor", { sum: `${money(party.sold)} ₼` })}</span>}
          </span>}
          <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform max-sm:col-start-3 max-sm:row-start-1 ${opened ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {opened && <div className="px-4 pb-4"><TaxCheckPanel value={panelState(party)} layout="wide" where="card" onRecheck={canWrite && !run ? () => void check([party.voen]) : undefined} /></div>}
      </li>
    )
  }

  return (
    <div className="space-y-4" data-testid="eqaime-risks">
      <div className="grid gap-4 sm:grid-cols-3">
        <Figure label={t("badBought")} value={`${money(data.badBought)} ₼`} note={t("badBoughtNote", { count: data.counts.bad, vat: `${money(data.badVat)} ₼` })} tone={data.badBought > 0 ? LOOK.bad.tone : ""} />
        <Figure label={t("waiting")} value={String(data.waiting.count)} note={data.waiting.oldest ? t("waitingNote", { sum: `${money(data.waiting.sum)} ₼`, day: formatDate(data.waiting.oldest, locale, { day: "2-digit", month: "2-digit", year: "numeric" }) }) : t("waitingNone")} tone={data.waiting.count > 0 ? LOOK.warn.tone : ""} />
        <Figure label={t("checked")} value={`${data.parties.length - data.counts.unchecked} / ${data.parties.length}`} note={t("checkedNote")} />
      </div>

      {canWrite && data.parties.length > 0 && (
        <div className={`${CARD} flex flex-wrap items-center gap-3 px-4 py-3`}>
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground" role="status">
            {run ? t("running", { done: run.done + 1, all: run.all }) : stopped ? <span className={LOOK.warn.tone}>{t("silent")}</span> : next.length > 0 ? t("howItAsks") : t("allChecked")}
          </p>
          {next.length > 0 && <Button type="button" disabled={run !== null} onClick={() => void check(next)} className="gap-2" data-testid="check-next">
            {run ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{t("checkNext", { count: next.length })}
          </Button>}
        </div>
      )}

      {data.own.length > 0 && <section className={CARD}><h3 className="px-4 pb-1 pt-3 text-sm font-semibold">{t("own")}</h3><ul className="divide-y">{data.own.map((company) => row(company, true))}</ul></section>}

      <section className={CARD}>
        <header className="flex flex-wrap items-center gap-2 px-4 pb-2 pt-3">
          <h3 className="mr-2 text-sm font-semibold">{t("parties")}</h3>
          {STATES.filter((state) => data.counts[state] > 0).map((state) => (
            <Button key={state} type="button" size="sm" aria-pressed={only === state} variant={only === state ? "selected" : "outline"} onClick={() => { setOnly(only === state ? null : state); setShown(PAGE) }}>{t(`state.${state}`)} · {data.counts[state]}</Button>
          ))}
        </header>
        {list.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{t("none")}</p> : <ul className="divide-y">{list.slice(0, shown).map((party) => row(party))}</ul>}
        {list.length > shown && <div className="border-t p-3 text-center"><Button type="button" size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>{t("more", { count: list.length - shown })}</Button></div>}
      </section>
      <p className="text-xs text-muted-foreground">{t("basis")}{data.withoutVoen > 0 && ` ${t("withoutVoen", { count: data.withoutVoen })}`}{data.capped && ` ${t("capped")}`}</p>
    </div>
  )
}

function Figure({ label, value, note, tone = "" }: { label: string; value: string; note: string; tone?: string }) {
  return <div className={`${CARD} p-4`}><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className={`mt-1 text-2xl font-bold tabular-nums tracking-tight ${tone}`}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></div>
}
