"use client"

/**
 * «Yoxlama»: what the tax registry says of everybody the company has invoices with. Nobody is asked by itself — the
 * registry is a public site: a person presses, and at most ten are asked, one after another.
 */
import { Fragment, useEffect, useRef, useState } from "react"
import { Loader2, Search } from "lucide-react"
import { TaxCheckPanel, type TaxCheckState } from "@/components/contracts/tax-check-panel"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { Face, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { RiskParty, RiskState } from "@/lib/finance/e-qaime-risks"
import { FinanceApiError, useCheckEQaimeParty, useEQaimeRisks } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { LINK, TONE, useEQaimeWords, type Tone } from "./kit"

const STATES: readonly RiskState[] = ["bad", "warn", "unchecked", "partly", "good"]
export const RISK_TONE: Record<RiskState, Tone> = { bad: "bad", warn: "wait", unchecked: "off", partly: "off", good: "good" }
const BAR: Record<RiskState, string> = { bad: "bg-[#c93a2f]", warn: "bg-[#d9972b]", unchecked: "bg-muted-foreground/30", partly: "bg-muted-foreground/50", good: "bg-[#2b8a57]" }
const PAGE = 15
type Asked = "busy" | "notfound" | "unavailable"

/** What the registry has against a company, in words; nothing — that it works and owes nothing. */
export function useRiskWords() {
  const { t } = useEQaimeWords()
  return (party: Pick<RiskParty, "state" | "reasons">) => (party.state === "good" || party.state === "unchecked" || party.state === "partly" ? t(`risk.${party.state}Text`) : party.reasons.map((reason) => t(`risk.reason.${reason}`)).join(", "))
}

export function ChecksView({ own, canWrite, at }: { own: string | null; canWrite: boolean; at: string | null }) {
  const { t, money, day, locale } = useEQaimeWords()
  const said = useRiskWords()
  const { data, isError, refetch } = useEQaimeRisks(own ?? "")
  const ask = useCheckEQaimeParty()
  const [open, setOpen] = useState<string | null>(at)
  const [limit, setLimit] = useState<Partial<Record<RiskState, number>>>({})
  const [asked, setAsked] = useState<Record<string, Asked>>({})
  const [run, setRun] = useState<{ done: number; all: number } | null>(null)
  const [silent, setSilent] = useState(false)
  const here = useRef(true)
  const lower = (text: string) => text.slice(0, 1).toLocaleLowerCase(locale) + text.slice(1)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])

  if (isError && !data) return <p role="alert" className={cn(PANEL, "py-12 text-center text-red-700 dark:text-red-400")}>{t("failed")}</p>
  if (!data) return <div role="status" aria-label={t("loading")} className="h-96 animate-pulse rounded-[22px] bg-muted" />

  const check = async (voens: readonly string[]) => {
    if (run) return
    setSilent(false)
    for (const [index, voen] of voens.entries()) {
      if (!here.current) return
      setRun({ done: index, all: voens.length })
      setAsked((now) => ({ ...now, [voen]: "busy" }))
      let answer: Asked | null = null
      try { await ask(voen) } catch (error) { answer = error instanceof FinanceApiError && error.code === "NOT_IN_REGISTRY" ? "notfound" : "unavailable" }
      if (!here.current) return
      setAsked((now) => { const rest = { ...now }; delete rest[voen]; return answer ? { ...rest, [voen]: answer } : rest })
      // The registry is silent: the rest would only wait for the same silence.
      if (answer === "unavailable") { setSilent(true); break }
    }
    await refetch()
    if (here.current) setRun(null)
  }

  const next = data.next.filter((voen) => asked[voen] !== "notfound")
  const bad = data.parties.filter((party) => party.state === "bad")
  const known = data.parties.length - data.counts.unchecked
  const panel = (party: RiskParty): TaxCheckState => (asked[party.voen] ? { state: asked[party.voen] } : party.check ? { state: "done", check: party.check } : { state: "idle" })
  const sums = (party: RiskParty) => {
    const [main, label] = Math.abs(party.bought) >= Math.abs(party.sold) ? [party.bought, "risk.bought"] : [party.sold, "risk.sold"]
    return <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(main)}</b><span className="block text-[13px] text-muted-foreground">{t(label)}</span></div>
  }
  const row = (party: RiskParty, first: boolean) => {
    const opened = open === party.voen
    const busy = asked[party.voen] === "busy"
    const fresh = party.state === "unchecked"
    return (
      <Fragment key={party.voen}>
        <div className={rowClass(first)} data-testid={`risk-${party.voen}`} data-state={party.state}>
          <Face name={party.name} />
          <div className="min-w-[33%] flex-1 basis-0"><b className="block truncate text-[15.5px] font-semibold">{party.name}</b><span className="block text-[13.5px] leading-snug tabular-nums text-muted-foreground">VÖEN {party.voen}</span></div>
          <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold leading-snug", TONE[RISK_TONE[party.state]])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{busy ? t("risk.asking") : asked[party.voen] === "notfound" ? t("risk.notFound") : said(party)}</b>{party.check && <span className="block text-[13.5px] leading-snug text-muted-foreground">{t(party.old ? "risk.checkedOld" : "risk.checkedOn", { day: day(party.check.checkedAt) })}</span>}</div>
          {sums(party)}
          {fresh && canWrite
            ? <Button variant="outline" className={ROW_BUTTON} disabled={!!run} data-testid="risk-ask" onClick={() => void check([party.voen])}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}{t("risk.ask")}</Button>
            : <Button variant="outline" className={ROW_BUTTON} aria-expanded={opened} disabled={fresh} data-testid="risk-open" onClick={() => setOpen(opened ? null : party.voen)}>{t(opened ? "close" : "risk.look")}</Button>}
        </div>
        {opened && !fresh && <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 p-3 @[760px]:mx-2"><TaxCheckPanel value={panel(party)} layout="wide" where="card" onRecheck={canWrite && !run ? () => void check([party.voen]) : undefined} /></div>}
      </Fragment>
    )
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="eqaime-checks">
      <section className={cn(PANEL, "grid gap-3.5 p-4 @[760px]:p-5")}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="min-w-0 flex-[1_1_320px]">
            <h2 className="text-balance text-[21px] font-bold leading-tight tracking-tight @[760px]:text-[25px]" data-testid="checks-title">{bad.length === 1 ? t("risk.one", { name: bad[0].name }) : bad.length > 1 ? t("risk.many", { count: bad.length }) : t(known > 0 ? "risk.none" : "risk.start")}</h2>
            <p className="mt-1 max-w-[70ch] text-[15px] leading-snug text-muted-foreground" role="status">{run ? t("risk.running", { done: run.done + 1, all: run.all }) : silent ? <span className={TONE.wait}>{t("risk.silent")}</span> : bad.length > 0 ? t("risk.badText", { sum: money(data.badBought) }) : t("risk.howText")}</p>
          </div>
          {canWrite && next.length > 0 && <Button data-crm-accent="" className="h-12 !rounded-xl px-5 text-[15.5px] max-[560px]:w-full" disabled={!!run} data-testid="check-next" onClick={() => void check(next)}>{run ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}{t("risk.next", { count: next.length })}</Button>}
        </div>
        {data.parties.length > 0 && <div role="img" aria-label={t("risk.progress", { done: known, all: data.parties.length })} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">{(["bad", "warn", "good", "partly", "unchecked"] as const).filter((state) => data.counts[state] > 0).map((state) => <i key={state} className={cn("h-full min-w-1 transition-[flex-grow] duration-500 motion-reduce:transition-none", BAR[state])} style={{ flex: `${data.counts[state]} 1 0` }} />)}</div>}
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[14px] font-medium text-muted-foreground">
          {data.parties.length > 0 && <span>{t("risk.progress", { done: known, all: data.parties.length })}</span>}<span>{t("risk.source")}</span>
          {data.own.map((company) => <button key={company.voen} type="button" className={LINK} data-testid={`own-${company.voen}`} aria-expanded={open === company.voen} onClick={() => (company.state === "unchecked" && canWrite ? void check([company.voen]) : setOpen(open === company.voen ? null : company.voen))}>{data.own.length > 1 ? company.name : t("risk.own")}: {lower(company.state === "unchecked" && canWrite ? t("risk.ask") : t(`risk.state.${company.state}`))}</button>)}
          {data.withoutVoen > 0 && <span>{t("risk.withoutVoen", { count: data.withoutVoen })}</span>}
        </p>
        {data.own.filter((company) => company.voen === open && company.check).map((company) => <TaxCheckPanel key={company.voen} value={panel(company)} layout="wide" where="card" onRecheck={canWrite && !run ? () => void check([company.voen]) : undefined} />)}
      </section>
      <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")}>
        {data.parties.length === 0 && <p className="px-4 py-12 text-center text-muted-foreground">{t("risk.nobody")}</p>}
        {STATES.map((state) => {
          const list = data.parties.filter((party) => party.state === state)
          if (list.length === 0) return null
          const shown = list.slice(0, limit[state] ?? PAGE)
          return (
            <Fragment key={state}>
              <div className="flex flex-wrap items-baseline gap-x-3 px-2 pb-1.5 pt-4 @[760px]:px-3.5" data-testid={`risk-group-${state}`}><h2 className="text-[17px] font-bold tracking-tight">{t(`risk.group.${state}`)}</h2><span className="text-[14.5px] font-medium text-muted-foreground">{t("risk.count", { count: list.length })}</span></div>
              {shown.map((party, index) => row(party, index === 0))}
              {list.length > shown.length && <div className="px-3 pb-1 pt-2"><Button variant="outline" className="h-10 !rounded-xl" onClick={() => setLimit({ ...limit, [state]: shown.length + 50 })}>{t("more", { count: list.length - shown.length })}</Button></div>}
            </Fragment>
          )
        })}
        {data.capped && <p className="px-3 pt-3 text-[14px] text-muted-foreground">{t("cappedYear")}</p>}
      </section>
    </div>
  )
}
