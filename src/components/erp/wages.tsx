"use client"

/**
 * «Зарплата» at the accountant's (ERP card 047d, rules D-11.1–D-11.9; the owner's drawing docs/mockups/payroll-to-accounting): the months «Кадры» have written —
 * what a month cost the company, what is still owed to people and to the State —, the units it went to, the entries on demand. Names and salaries are not here.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Loader2 } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useMonthInside, useMonthName } from "@/components/erp/month-field"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { entriesAddress } from "@/components/erp/document-entries"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { paymentPage } from "@/components/erp/payment-state"
import type { OperationLine } from "@/lib/erp/operations-store"
import { sumOfWages, WAGE_DEBTS } from "@/lib/erp/wages"
import type { WageMonth } from "@/lib/erp/wages-store"
import { accessibleNavItems, orgFromSession } from "@/lib/nav-items"
import { cn } from "@/lib/utils"

export const WAGES_PAGE = "/accounting/wages"
const PAYROLL_PAGE = "/mtm/attendance/payroll"
interface Answer { months: WageMonth[]; today: string; mayPay: boolean }
/** The tax and the three insurances, each by its accounts: what is held from people, what the company adds. */
const TAXES = [["income", [WAGE_DEBTS.incomeTax]], ["social", [WAGE_DEBTS.socialPeople, WAGE_DEBTS.socialCompany]], ["unemployment", [WAGE_DEBTS.unemploymentPeople, WAGE_DEBTS.unemploymentCompany]], ["medical", [WAGE_DEBTS.medicalPeople, WAGE_DEBTS.medicalCompany]]] as const satisfies readonly (readonly [string, readonly string[]])[]
const FROM_PEOPLE: readonly string[] = [WAGE_DEBTS.socialPeople, WAGE_DEBTS.unemploymentPeople, WAGE_DEBTS.medicalPeople]
/** A sum inside a sentence: it does not part at the end of the line. */
const whole = (sum: string) => figure(sum).replace(/\s/g, "\u00a0")
const nothing = (sum: string) => !/[1-9]/.test(sum)

export function WagesPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.wages")
  const guide = useScreenGuide("wages")
  const problemText = useErpProblem()
  const { data: session } = useSession()
  // «Kadr uçotu» is not a module of its own: whoever has its pay in the menu may open it.
  const people = accessibleNavItems({ ...orgFromSession(session?.user), orgSettings: { attendanceEnabled: true } }).some((item) => item.href === PAYROLL_PAGE)
  const query = useSearchParams()
  const [organization] = useLegalEntityFilter()
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [month, setMonth] = useState(query?.get("month") ?? "")
  // The day begins the sentence in Azerbaijani and stands inside it in the other two; English writes a month with a capital.
  const monthName = useMonthName(), locale = useLocale(), { day } = useDays(answer?.today ?? "", locale !== "az")
  useEffect(() => {
    let live = true
    erpRequest<Answer>(`/wages${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`).then((next) => { if (live) { setAnswer(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const shown = answer?.months.find((one) => one.month === month) ?? answer?.months[0]
  const choose = (next: string) => {
    setMonth(next)
    window.history.replaceState(null, "", `${WAGES_PAGE}?${new URLSearchParams({ month: next, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) })}`)
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="wages-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="pay" from="kabinet" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="wages-title">{shown ? t("titleOf", { month: locale === "en" ? monthName(shown.month) : monthName(shown.month).replace(/\s?г\.$/, "").toLocaleLowerCase(locale) }) : t("name")}</h1>
          <p className="text-muted-foreground">{shown ? t("from", { number: shown.number, day: day(shown.sentAt.slice(0, 10)), name: shown.sentByName || "—" }) : t("about")}</p>
          <GuideButton guide={guide} />
        </div>
        {filter}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="wages-failed">{failed}</p>}
      {!answer ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div> : !shown ? (
        <Block testId="wages-none">
          <p className="max-w-prose text-lg font-bold leading-snug">{t("none.title")}</p><p className="mt-1 max-w-prose text-muted-foreground">{t("none.text")}</p>
          {people && <Button asChild className="mt-4 min-h-12 px-6 text-base font-semibold"><Link href={PAYROLL_PAGE}>{t("none.open")}</Link></Button>}
        </Block>
      ) : (
        <>
          {answer.months.length > 1 && <Months months={answer.months} chosen={shown.month} onChoose={choose} />}
          <Month key={shown.documentId} wages={shown} mayPay={answer.mayPay} people={people} />
        </>
      )}
    </div>
  )
}

/** Every month as a tile: what it cost, and whether it is paid. */
function Months({ months, chosen, onChoose }: { months: readonly WageMonth[]; chosen: string; onChoose: (month: string) => void }) {
  const t = useTranslations("erpWork.wages")
  const name = useMonthName()
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-2.5" role="group" aria-label={t("months")} data-testid="wage-months">
      {months.slice(0, 12).map((one) => {
        const paid = nothing(one.peopleLeft) && nothing(one.stateLeft)
        return (
          <button key={one.month} type="button" aria-pressed={one.month === chosen} onClick={() => onChoose(one.month)} data-testid={`wage-month-${one.month}`}
            className={cn("grid gap-0.5 rounded-2xl border-2 bg-card p-3.5 text-left shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.month === chosen ? "border-primary bg-primary/10" : "border-transparent hover:border-border")}>
            <b className="leading-tight">{name(one.month)}</b><span className="tabular-nums text-muted-foreground">{manat(one.expense)}</span>
            <span className={cn("inline-flex items-center gap-1 text-sm font-semibold", paid ? "text-emerald-800 dark:text-emerald-300" : "text-orange-800 dark:text-orange-300")}>{paid && <Check className="size-4" aria-hidden />}{t(paid ? "paid" : "owed")}</span>
          </button>
        )
      })}
    </div>
  )
}

function Month({ wages, mayPay, people }: { wages: WageMonth; mayPay: boolean; /** «Кадры» are on: the names are there. */ people: boolean }) {
  const t = useTranslations("erpWork.wages")
  const inside = useMonthInside()
  const problemText = useErpProblem()
  const [open, setOpen] = useState(false), [taxes, setTaxes] = useState(false)
  const [lines, setLines] = useState<OperationLine[] | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    if (!open || lines) return
    let live = true
    erpRequest<{ lines: OperationLine[] }>(`/wages/${wages.month}`).then((next) => { if (live) { setLines(next.lines); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [lines, open, problemText, wages.month])
  const pay = (sum: string, operation: "other_out" | "tax", against: string) => `${paymentPage("bank_out")}?${new URLSearchParams({ operation, against, sum, organization: wages.legalEntityId })}`
  const company = sumOfWages(wages.units.map((one) => one.company)), gross = sumOfWages(wages.units.map((one) => one.pay)), most = Math.max(...wages.units.map((one) => Number(sumOfWages([one.pay, one.company]))), 1)
  /** Where the expense of the company goes: to people, to the State, and what was held for somebody else. */
  const parts = ([["people", wages.toPeople, "bg-primary"], ["state", wages.toState, "bg-foreground/75"], ["others", wages.toOthers, "bg-muted-foreground/45"]] as const).filter(([, sum]) => !nothing(sum))
  const debt = (key: "people" | "state", all: string, left: string, action: ReactNode) => (
    <section className={cn(BLOCK, "flex flex-col gap-1")} data-testid={`wages-${key}`}>
      <span className="flex items-center gap-3 font-semibold"><Picture name={key === "people" ? "team" : "tax"} from={key === "people" ? "kabinet" : "accounting"} size="sm" />{t(`${key}.name`)}</span>
      <b className={cn("text-3xl font-extrabold leading-tight tabular-nums", nothing(left) && "text-emerald-800 dark:text-emerald-300")}>{manat(left)}</b>
      <small className="text-sm leading-snug text-muted-foreground">{nothing(left) ? t(`${key}.done`, { sum: manat(all) }) : left === all ? t(`${key}.text`, { count: wages.people }) : t("part", { sum: manat(all) })}</small>
      {!nothing(left) && mayPay && <span className="mt-auto pt-3">{action}</span>}
    </section>
  )
  return (
    <>
      <div className="grid gap-4 @[56rem]:grid-cols-3">
        <section className={cn(BLOCK, "flex flex-col gap-1")} data-testid="wages-expense">
          <span className="flex items-center gap-3 font-semibold"><Picture name="pay" from="kabinet" size="sm" />{t("expense.name")}</span><b className="text-3xl font-extrabold leading-tight tabular-nums">{manat(wages.expense)}</b>
          <small className="text-sm leading-snug text-muted-foreground">{t("expense.text", { gross: whole(gross), company: whole(company) })}</small>
          <span className="mt-auto flex h-3 gap-0.5 overflow-hidden rounded-full pt-0" aria-hidden>{parts.map(([key, sum, tone]) => <span key={key} className={cn("h-full", tone)} style={{ width: `${(Number(sum) / Number(wages.expense)) * 100}%`, minWidth: "0.35rem" }} />)}</span>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="wages-parts">{parts.map(([key, sum, tone]) => <li key={key} className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 shrink-0 rounded-full", tone)} aria-hidden />{t(`expense.parts.${key}`)} <span className="whitespace-nowrap tabular-nums text-muted-foreground">{figure(sum)}</span></li>)}</ul>
        </section>
        {debt("people", wages.toPeople, wages.peopleLeft, <Button asChild variant="outline" className="min-h-11 w-full whitespace-normal"><Link href={pay(wages.peopleLeft, "other_out", WAGE_DEBTS.people)} data-testid="wages-pay-people">{t("people.pay")}</Link></Button>)}
        {debt("state", wages.toState, wages.stateLeft, <Button variant="outline" className="min-h-11 w-full whitespace-normal" aria-expanded={taxes} onClick={() => setTaxes(!taxes)} data-testid="wages-pay-state">{t("state.pay")}</Button>)}
      </div>
      {taxes && mayPay && !nothing(wages.stateLeft) && (
        <Block title={t("state.which")} testId="wages-taxes">
          <ul className="grid gap-2.5 @[36rem]:grid-cols-2 @[70rem]:grid-cols-4">
            {TAXES.map(([kind, accounts]) => {
              const own = accounts.flatMap((account) => wages.state.filter((tax) => tax.account === account))
              if (!own.length) return null
              return (
                <li key={kind} className="rounded-2xl border bg-muted/30 px-4 py-3" data-testid={`wages-tax-${kind}`}>
                  <b className="leading-tight">{t(`state.kinds.${kind}`)}</b>
                  <ul className="mt-1 divide-y">
                    {own.map((tax) => (
                      <li key={tax.account} className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 py-1.5" data-testid={`wages-tax-${tax.account}`}>
                        <span><span className="block text-sm text-muted-foreground">{t(tax.account === WAGE_DEBTS.incomeTax || FROM_PEOPLE.includes(tax.account) ? "state.fromPeople" : "state.fromCompany")}</span><span className="font-semibold tabular-nums">{manat(nothing(tax.left) ? tax.sum : tax.left)}</span></span>
                        {nothing(tax.left)
                          ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-800 dark:text-emerald-300"><Check className="size-4" aria-hidden />{t("paid")}</span>
                          : <Link href={pay(tax.left, "tax", tax.account)} className={cn("inline-flex min-h-11 items-center font-semibold underline underline-offset-4", GO)}>{t("state.one")}</Link>}
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </Block>
      )}
      <Block title={t("units.title")} testId="wages-units">
        <ul className="grid gap-3.5">
          {[...wages.units].sort((a, b) => Number(b.pay) + Number(b.company) - Number(a.pay) - Number(a.company)).map((one) => {
            const all = sumOfWages([one.pay, one.company])
            return (
              <li key={one.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5" data-testid={`wages-unit-${one.name}`}>
                <span className="min-w-0"><b className="break-words leading-tight">{one.name || t("units.unnamed")}</b> <span className="text-sm text-muted-foreground">{t(`kinds.${one.kind}`)}, {t("units.people", { count: one.people })}</span></span>
                <b className="whitespace-nowrap tabular-nums">{manat(all)}</b>
                <span className="col-span-full h-3 overflow-hidden rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(1, (Number(all) / most) * 100)}%` }} /></span>
              </li>
            )
          })}
        </ul>
        {wages.units.some((one) => one.kind === "making") && <p className="mt-4 text-sm text-muted-foreground" data-testid="wages-making">{t("units.making", { month: inside(wages.month) })}</p>}
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
          <button type="button" className={cn("min-h-11 font-semibold underline underline-offset-4", GO)} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="wages-lines-open">{t(open ? "lines.hide" : "lines.show")}</button>
          <Link href={entriesAddress(wages.documentId)} className={cn("inline-flex min-h-11 items-center font-semibold underline underline-offset-4", GO)}>{t("lines.document")}</Link>
          {people && <Link href={`${PAYROLL_PAGE}?${new URLSearchParams({ month: wages.month })}`} className={cn("inline-flex min-h-11 items-center font-semibold underline underline-offset-4", GO)} data-testid="wages-names">{t("names.open")}</Link>}
        </div>
        <p className="text-sm text-muted-foreground">{t("names.text")}</p>
        {failed && <p className="text-destructive" role="alert">{failed}</p>}
        {open && lines && (
          <div className="mt-2 overflow-x-auto rounded-2xl border">
            <table className="w-full min-w-[34rem] text-left text-sm tabular-nums" data-testid="wages-lines">
              <thead className="bg-muted/60"><tr>{(["debit", "credit", "what", "sum"] as const).map((key) => <th key={key} scope="col" className={cn("px-3 py-2.5 font-semibold", key === "sum" && "text-right")}>{t(`lines.${key}`)}</th>)}</tr></thead>
              <tbody>{lines.map((line) => <tr key={line.lineNo} className="border-t"><td className="whitespace-nowrap px-3 py-2" title={line.debitName}>{line.debit}</td><td className="whitespace-nowrap px-3 py-2" title={line.creditName}>{line.credit}</td><td className="px-3 py-2">{line.content}</td><td className="whitespace-nowrap px-3 py-2 text-right">{figure(line.amount)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Block>
    </>
  )
}
