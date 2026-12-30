"use client"

/** What is still to be done before the balance sheet and the profit report are given to anybody (ERP card 047o, rules D-16.4–D-16.6): each step is done here or opens its own page. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { ledgerAddress } from "@/components/erp/ledger-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { profitAddress } from "@/components/erp/profit-counted"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK } from "@/components/erp/work-parts"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BALANCE_LINES, NATURE_LINES, nothing, PROFIT_LINES, sumIn, unevenBy, type FormStep, type FormsView, type Sums } from "@/lib/erp/forms"
import { formLocale, lineName } from "@/lib/erp/form-words"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

/** The lines most companies have; the others wait under one press. */
const COMMON: readonly string[] = ["11", "20", "21", "22", "24", "30", "34", "52", "53", "54", "60", "70", "61", "71", "72", "73", "90"]

export function FormSteps({ view, mayWrite, onWritten }: { view: FormsView; mayWrite: boolean; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.steps")
  const locale = useLocale()
  const word = useMonthWords(view.day)
  const [open, setOpen] = useState<FormStep | null>(null)
  const year = Number(view.month.slice(0, 4)), organization = { [ORGANIZATION_PARAM]: view.legalEntityId }
  const done = async () => { await onWritten(); setOpen(null) }
  const hasSigners = Boolean(view.head.director && view.head.accountant && view.head.address && view.head.voen)
  const step = (key: FormStep): { name: string; text: string; go: string; href?: string; form?: ReactNode } => {
    switch (key) {
      case "month": {
        const month = word(view.month, "whom")
        if (view.closing === "uncounted") return { name: t("count.name"), text: t("count.text"), go: t("count.go"), href: profitAddress(view) }
        return { name: t(view.closing === "repeat" ? "month.again" : "month.name", { month }), text: t("month.text"), go: t("month.go"), href: `/accounting/month?${new URLSearchParams({ month: view.month, ...organization })}` }
      }
      case "capital": return {
        name: t("capital.name"), go: t("capital.go"),
        text: view.capital ? t("capital.text", { day: formatDate(`${view.capital.day}T00:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }), sum: manat(view.capital.sum) }) : "", form: view.capital && <Capital view={view} onWritten={done} />,
      }
      case "before": return { name: t("before.name", { year: year - 1 }), text: t("before.text"), go: t("before.go"), form: <Years view={view} of="before" onWritten={done} /> }
      case "earlier": return { name: t("earlier.name", { year }), text: t("earlier.text", { month: word(view.begins!, "from") }), go: t("before.go"), form: <Years view={view} of="earlier" onWritten={done} /> }
      case "details": return hasSigners || !view.head.activity || !view.head.ownership
        ? { name: t("details.name"), text: t(hasSigners ? "details.text" : "details.textBoth"), go: t("details.go"), form: <Details view={view} onWritten={done} /> }
        : { name: t("signers.name"), text: t("signers.text"), go: t("signers.go"), href: `/accounting/settings/organizations/${view.legalEntityId}` }
      case "waiting": return { name: t("waiting.name", { count: view.waiting }), text: t("waiting.text"), go: t("waiting.go"), href: "/accounting/not-reflected" }
      case "helper": return {
        name: t("helper.name"), text: t("helper.text", { sum: manat(view.helper ?? "0") }), go: t("helper.go"),
        href: ledgerAddress("card", { from: `${view.begins}-01`, to: view.day, organization: view.legalEntityId, settings: { ...NO_SETTINGS, account: "000" } }),
      }
      case "stray": return { name: t("stray.name", { count: view.stray.length }), text: view.stray.map((one) => `${one.code} ${one.name}: ${figure(one.sum)}`).join("; "), go: t("stray.go"), href: "/accounting/settings/chart" }
    }
  }
  return (
    <section className={cn(BLOCK, "space-y-1 bg-primary/6")} data-testid="forms-steps">
      <h2 className="text-balance text-xl font-extrabold leading-snug">{t("title", { count: view.steps.length })}</h2>
      <p className="leading-snug text-muted-foreground">{t("text")}</p>
      <ol className="divide-y pt-2">
        {view.steps.map((key, index) => {
          const one = step(key), look = "min-h-11 font-semibold max-sm:w-full"
          return (
            <li key={key} className="py-3.5" data-testid={`step-${key}`}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-card text-lg font-extrabold shadow-xs">{index + 1}</span>
                <span className="min-w-0 flex-1 basis-52"><b className="block text-lg font-bold leading-snug">{one.name}</b><span className="block break-words leading-snug text-muted-foreground">{one.text}</span></span>
                {one.href ? <Button asChild variant={index === 0 && open === null ? "default" : "outline"} className={look}><Link href={one.href} data-testid={`go-${key}`}>{one.go}</Link></Button>
                  : mayWrite && one.form && <Button variant={index === 0 && open === null ? "default" : "outline"} className={look} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)} data-testid={`go-${key}`}>{open === key ? t("close") : one.go}</Button>}
              </div>
              {open === key && one.form && <div className="mt-3.5 rounded-2xl border bg-card p-4" data-testid={`form-${key}`}>{one.form}</div>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** What was said once is corrected here: the steps themselves are gone when they are done. */
export function FormEdits({ view, onWritten }: { view: FormsView; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.steps")
  const [open, setOpen] = useState<FormStep | null>(null)
  const year = Number(view.month.slice(0, 4)), waits = (step: FormStep) => view.steps.includes(step)
  const may = ([["before", view.typed.before !== null && !waits("before"), t("edit.year", { year: year - 1 })], ["earlier", view.typed.earlier !== null && !view.own.thisYear && !waits("earlier"), t("edit.earlier", { year })], ["details", !waits("details"), t("edit.details")]] as const).filter(([, can]) => can)
  const done = async () => { await onWritten(); setOpen(null) }
  if (!may.length) return null
  return (
    <section className="space-y-3" data-testid="forms-edits">
      <div className="flex flex-wrap gap-x-6">{may.map(([key, , name]) => <button key={key} type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)} className={cn(GO, "min-h-11 text-left font-semibold underline underline-offset-4")} data-testid={`edit-${key}`}>{name}</button>)}</div>
      {open && <div className={BLOCK}>{open === "details" ? <Details view={view} onWritten={done} /> : <Years key={open} view={view} of={open as "before" | "earlier"} onWritten={done} />}</div>}
    </section>
  )
}

export function useSaying(onWritten: () => Promise<void>) {
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(""), [closed, setClosed] = useState(false)
  const say = async (body: object) => {
    setBusy(true); setFailed(""); setClosed(false)
    try { await erpRequest("/reports/forms", { method: "POST", body }); await onWritten() } catch (error) { setFailed(problemText(error)); setClosed(error instanceof ErpError && error.code === "PERIOD_CLOSED"); setBusy(false) }
  }
  return { busy, failed, closed, say }
}
function Save({ busy, failed, onPress, text }: { busy: boolean; failed: string; onPress: () => void; text: string }) {
  return <div className="space-y-2">{failed && <p className="font-semibold text-destructive" role="alert" data-testid="forms-refused">{failed}</p>}<Button className="min-h-11 text-base font-semibold max-sm:w-full" disabled={busy} onClick={onPress} data-testid="forms-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{text}</Button></div>
}

/** How much of what the company had on the first day the founders put in; the rest was earned before the books. */
function Capital({ view, onWritten }: { view: FormsView; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.steps")
  const { busy, failed, closed, say } = useSaying(onWritten)
  const [nominal, setNominal] = useState(""), [tried, setTried] = useState(false), [key] = useState(() => crypto.randomUUID())
  const sum = view.capital!.sum, put = nominal.trim() ? sumIn(nominal) : null, fine = put !== null && !put.startsWith("-"), rest = fine ? (Number(sum) - Number(put)).toFixed(2) : null
  return (
    <div className="space-y-3.5">
      <label className="block max-w-sm"><span className="mb-1 block font-semibold">{t("capital.nominal")}</span><Input value={nominal} inputMode="decimal" placeholder="0,00" onChange={(event) => setNominal(event.target.value)} aria-invalid={tried && !fine} className="h-12 rounded-xl text-lg tabular-nums" data-testid="capital-nominal" />{tried && !fine && <FieldProblem text={t("sum")} testId="problem-capital" />}</label>
      {rest !== null && <p className="leading-snug" data-testid="capital-rest">{t(Number(rest) < 0 ? "capital.loss" : "capital.rest", { sum: manat(rest.replace("-", "")) })}</p>}
      {/* The capital stands on the day of the first balances: when that day is closed, its month is opened on its own page. */}
      {closed && <Link href={`/accounting/month/open?${new URLSearchParams({ month: view.capital!.day.slice(0, 7), [ORGANIZATION_PARAM]: view.legalEntityId })}`} className={cn(GO, "inline-flex min-h-11 items-center font-semibold underline underline-offset-4")} data-testid="capital-open">{t("capital.open")}</Link>}
      <Save busy={busy} failed={failed} text={t("capital.save")} onPress={() => { setTried(true); if (fine) void say({ action: "capital", legalEntityId: view.legalEntityId, month: view.month, sum, nominal: put, key }) }} />
    </div>
  )
}

/** The figures of the years before the books: the balance is taken only when both its sides are equal. */
function Years({ view, of, onWritten }: { view: FormsView; of: "before" | "earlier"; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.steps")
  const locale = formLocale(useLocale())
  const { busy, failed, say } = useSaying(onWritten)
  const typed = view.typed[of], start = (sums: Sums | null | undefined) => Object.fromEntries(Object.entries(sums ?? {}).filter(([, sum]) => !nothing(sum)).map(([line, sum]) => [line, figure(sum)]))
  const [balance, setBalance] = useState<Record<string, string>>(start(typed?.balance)), [profit, setProfit] = useState<Record<string, string>>(start(typed?.profit)), [nature, setNature] = useState<Record<string, string>>(start(typed?.nature))
  const [all, setAll] = useState(false), [kinds, setKinds] = useState(Object.keys(start(typed?.nature)).length > 0), [tried, setTried] = useState(false)
  const asks = { balance: of === "before" && !view.own.balance, profit: of === "earlier" || !view.own.profit }
  const readAll = (said: Record<string, string>): Sums | null => { const sums = Object.entries(said).map(([line, text]) => [line, sumIn(text)] as const); return sums.some(([, sum]) => sum === null) ? null : Object.fromEntries(sums) as Sums }
  const sums = { balance: readAll(balance), profit: readAll(profit), nature: readAll(nature) }
  const apart = asks.balance && sums.balance ? unevenBy(sums.balance) : "0", even = nothing(apart)
  const group = (title: string, lines: readonly string[], said: Record<string, string>, change: (next: Record<string, string>) => void, id: string) => (
    <fieldset className="min-w-0"><legend className="mb-2 text-lg font-bold">{title}</legend>
      <div className="grid gap-x-6 gap-y-2.5 @[52rem]:grid-cols-2">
        {lines.filter((line) => all || id === "nature" || COMMON.includes(line) || said[line]).map((line) => {
          const wrong = tried && sumIn(said[line] ?? "") === null
          return (
            <label key={line} className="flex items-center justify-between gap-3"><span className="min-w-0 break-words leading-snug">{id !== "nature" && <span className="text-sm tabular-nums text-muted-foreground">{line} </span>}{lineName(line, locale)}</span>
              <span className="w-32 shrink-0 @[40rem]:w-40"><Input value={said[line] ?? ""} inputMode="decimal" placeholder="0,00" onChange={(event) => change({ ...said, [line]: event.target.value })} aria-invalid={wrong} className="h-11 rounded-xl text-right tabular-nums" data-testid={`${id}-${line}`} />{wrong && <FieldProblem text={t("sum")} testId={`problem-${id}-${line}`} />}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
  const save = () => {
    setTried(true)
    if (!sums.balance || !sums.profit || !sums.nature || !even) return
    const said = { ...(asks.profit ? { profit: sums.profit } : {}), ...(asks.profit && kinds ? { nature: sums.nature } : {}) }
    void say({ action: of, legalEntityId: view.legalEntityId, month: view.month, ...(asks.balance ? { balance: sums.balance } : {}), ...said })
  }
  return (
    <div className="space-y-5">
      <p className="leading-snug text-muted-foreground">{t("before.hint")}</p>
      {asks.balance && group(t("before.balance", { year: Number(view.month.slice(0, 4)) - 1 }), BALANCE_LINES, balance, setBalance, "balance")}
      {asks.profit && group(t("before.profit"), PROFIT_LINES, profit, setProfit, "profit")}
      {asks.profit && kinds && group(t("before.nature"), NATURE_LINES, nature, setNature, "nature")}
      <div className="flex flex-wrap gap-x-5">{!all && <button type="button" onClick={() => setAll(true)} className={cn(GO, "min-h-11 font-semibold underline underline-offset-4")} data-testid="years-all">{t("before.all")}</button>}{asks.profit && !kinds && <button type="button" onClick={() => setKinds(true)} className={cn(GO, "min-h-11 font-semibold underline underline-offset-4")} data-testid="years-nature">{t("before.addNature")}</button>}</div>
      {asks.balance && !even && <p className={cn("rounded-xl px-4 py-3 font-semibold leading-snug", tried ? "bg-destructive/10 text-destructive" : "bg-muted")} role={tried ? "alert" : undefined} data-testid="years-uneven">{t(Number(apart) > 0 ? "before.moreAssets" : "before.moreSources", { sum: manat(apart.replace("-", "")) })}</p>}
      <Save busy={busy} failed={failed} text={t("save")} onPress={save} />
      <p className="text-sm text-muted-foreground">{t("before.none")}</p>
    </div>
  )
}

function Details({ view, onWritten }: { view: FormsView; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.steps")
  const { busy, failed, say } = useSaying(onWritten)
  const [said, setSaid] = useState({ activity: view.head.activity, ownership: view.head.ownership || "Xüsusi", email: view.head.email }), [tried, setTried] = useState(false)
  const wrong = { activity: !said.activity.trim(), ownership: !said.ownership.trim(), email: said.email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(said.email.trim()) }
  return (
    <div className="space-y-3.5">
      {(["activity", "ownership", "email"] as const).map((key) => (
        <label key={key} className="block max-w-lg"><span className="mb-1 block font-semibold">{t(`details.${key}`)}</span><Input value={said[key]} autoComplete={NO_AUTOFILL} maxLength={200} onChange={(event) => setSaid({ ...said, [key]: event.target.value })} aria-invalid={tried && wrong[key]} className="h-12 rounded-xl" data-testid={`details-${key}`} />{tried && wrong[key] && <FieldProblem text={t(key === "email" ? "details.badEmail" : "details.empty")} testId={`problem-${key}`} />}</label>
      ))}
      <Save busy={busy} failed={failed} text={t("save")} onPress={() => { setTried(true); if (!Object.values(wrong).some(Boolean)) void say({ action: "details", legalEntityId: view.legalEntityId, ...said }) }} />
    </div>
  )
}
