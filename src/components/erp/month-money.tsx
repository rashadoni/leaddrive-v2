"use client"

/**
 * «Банк и касса» of a month beside the statement (ERP card 045; rules D-5.10.4, D-5.10.5; the owner's pictures docs/mockups/erp-month-close): what every account and
 * the cash desk began the month with, what came, what went and what is left; the balance of the statement is written by a person and compared at once.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, Check, Loader2 } from "lucide-react"
import { LedgerPage, LINK, OrganizationSelect, Refused, Waiting } from "@/components/erp/ledger-parts"
import { MONTH_MONEY_PAGE } from "@/components/erp/month-checks"
import { MonthField } from "@/components/erp/month-field"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, BLOCK, Picture, Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { MONTH_CLOSE_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { differenceOf, type MoneyPlace } from "@/lib/erp/month-checks"
import { cn } from "@/lib/utils"

interface Answer { now: string; legalEntities: { id: string; name: string }[]; month: string; legalEntityId: string; legalEntityName: string; places: MoneyPlace[]; mayWrite: boolean }
const PICTURE = (kind: string) => (kind === "cash" ? "accounting/cash" : kind === "vat_deposit" ? "accounting/vatacc" : "accounting/bank")
/** What is typed: a sum, "" — nothing is said, null — not a sum. An account may be below zero. */
const read = (text: string): string | null => { if (!text.trim()) return ""; const sum = readNumber(text.replace("−", "-")); return sum === null ? null : fromUnits(toUnits(sum, SCALE.money), SCALE.money) }
const moved = (sign: string, sum: string) => (/[1-9]/.test(sum) ? `${sign} ${figure(sum)}` : figure(sum))
const SHAPE = "@[50rem]/money:grid-cols-[minmax(0,1fr)_6.75rem_6.75rem_6.75rem_9rem_7.75rem]"

export function MonthMoneyPage() {
  const t = useTranslations("erpWork.monthMoney")
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState<Record<string, string>>(() => Object.fromEntries(["month", ORGANIZATION_PARAM].flatMap((one) => { const value = query?.get(one); return value ? [[one, value]] : [] })))
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const turn = useRef(0)
  const words = new URLSearchParams(asked).toString()
  const load = useCallback(() => {
    const own = ++turn.current
    return erpRequest<Answer>(`/month/money${words ? `?${words}` : ""}`).then((next) => { if (own === turn.current) { setAnswer(next); setTyped({}); setFailed("") } }, (error) => { if (own === turn.current) setFailed(problemText(error)) })
  }, [words, problemText])
  useEffect(() => { void load() }, [load])
  const word = useMonthWords(answer?.now ?? "")
  const back = { href: answer ? `${MONTH_CLOSE_PAGE}?${new URLSearchParams({ month: answer.month, [ORGANIZATION_PARAM]: answer.legalEntityId })}` : MONTH_CLOSE_PAGE, label: t("back") }
  if (!answer) return <LedgerPage picture="accounting/bank" title={t("title")} guide="monthMoney" back={back} testId="month-money">{failed ? <Refused text={failed} /> : <Waiting />}</LedgerPage>
  const choose = (next: { month?: string; organization?: string }) => {
    const to = { month: next.month ?? answer.month, [ORGANIZATION_PARAM]: next.organization ?? answer.legalEntityId }
    window.history.replaceState(null, "", `${MONTH_MONEY_PAGE}?${new URLSearchParams(to)}`)
    setSaved(false); setAsked(to)
  }
  const { places } = answer
  const textOf = (place: MoneyPlace) => typed[place.bankAccountId] ?? (place.said === null ? "" : figure(place.said))
  /** The place as it is typed now: the difference is seen before anything is kept. */
  const asTyped = (place: MoneyPlace): MoneyPlace => { const said = read(textOf(place)); return { ...place, said: said || null } }
  const changed = places.filter((place) => { const said = read(textOf(place)); return said !== null && said !== (place.said ?? "") })
  const wrongly = places.some((place) => read(textOf(place)) === null)
  const save = async () => {
    if (busy || wrongly || !changed.length) return
    setBusy(true); setFailed("")
    try {
      for (const place of changed) await erpRequest("/month/money", { method: "PUT", body: { legalEntityId: answer.legalEntityId, month: answer.month, bankAccountId: place.bankAccountId, amount: read(textOf(place)) || null } })
      await load(); setSaved(true)
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const put = (place: MoneyPlace, text: string) => { setSaved(false); setTyped((before) => ({ ...before, [place.bankAccountId]: text })) }
  const nameOf = (place: MoneyPlace) => (place.bankAccountId ? t(place.kind === "vat_deposit" ? "vatAccount" : "account") : t("cash"))
  return (
    <LedgerPage picture="accounting/bank" title={t("title")} text={[word(answer.month, "name", true), answer.legalEntityName].join(" · ")} guide="monthMoney" back={back} testId="month-money"
      controls={<div className="flex flex-wrap items-center gap-2.5"><MonthField value={answer.month} onChange={(month) => choose({ month })} label={t("month")} testId="money-month" disabled={busy} /><OrganizationSelect organizations={answer.legalEntities} value={answer.legalEntityId} every={false} onPick={(organization) => choose({ organization })} /></div>}>
      {failed && <Refused text={failed} />}
      <div className="grid items-start gap-4 @[72rem]:grid-cols-[minmax(0,1fr)_20rem]">
        <form className={cn(BLOCK, "@container/money min-w-0")} onSubmit={(event) => { event.preventDefault(); void save() }} data-testid="money-places">
          {places.length === 0 ? <p className="py-6 text-center text-muted-foreground" data-testid="money-none">{t("none")}</p> : <>
            <div className={cn("hidden gap-x-2 px-3 pb-1.5 text-right text-sm text-muted-foreground @[50rem]/money:grid", SHAPE)} aria-hidden><span /><span>{t("opening")}</span><span>{t("came")}</span><span>{t("went")}</span><span className="text-center">{t("said")}</span><span>{t("here")}</span></div>
            <ul className="grid gap-1.5">
              {places.map((place) => {
                const text = textOf(place), wrong = read(text) === null, difference = wrong ? null : differenceOf(asTyped(place)), off = difference !== null && /[1-9]/.test(difference)
                const id = `said-${place.bankAccountId || "cash"}`
                return (
                  <li key={place.bankAccountId} data-testid={`place-${place.bankAccountId || "cash"}`} data-off={off || undefined} className={cn("grid gap-x-2 gap-y-3 rounded-2xl p-3 @max-[50rem]/money:grid-cols-3 @[50rem]/money:items-center", SHAPE, off ? "bg-primary/8" : "@max-[50rem]/money:bg-muted/50")}>
                    <div className="flex min-w-0 items-center gap-3 @max-[50rem]/money:col-span-3"><Picture name={PICTURE(place.kind)} size="sm" /><div className="min-w-0"><b className="block leading-snug">{nameOf(place)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{place.bankAccountId ? place.name : t("cashText")}</span></div></div>
                    {([["opening", figure(place.opening)], ["came", moved("+", place.came)], ["went", moved("−", place.went)]] as const).map(([key, sum]) => (
                      <div key={key} className="min-w-0 @[50rem]/money:text-right"><span className="block text-xs text-muted-foreground @[50rem]/money:hidden">{t(key)}</span><span className="whitespace-nowrap tabular-nums" data-testid={`${key}-${place.bankAccountId || "cash"}`}>{sum}</span></div>
                    ))}
                    <div className="min-w-0 @max-[50rem]/money:col-span-2">
                      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground @[50rem]/money:sr-only">{t("said")}</label>
                      {answer.mayWrite
                        ? <Input id={id} inputMode="decimal" autoComplete="off" value={text} placeholder={t("enter")} aria-invalid={wrong || undefined} onChange={(event) => put(place, event.target.value)} className={cn("h-11 rounded-xl bg-card text-right font-semibold tabular-nums placeholder:font-normal", wrong && "border-destructive")} data-testid={id} />
                        : <span className="flex min-h-11 items-center justify-end tabular-nums" data-testid={id}>{text || "—"}</span>}
                      {wrong && <span className="mt-1 block text-sm text-destructive" role="alert">{t("notSum")}</span>}
                      {answer.mayWrite && place.offered && read(text) !== place.offered && <button type="button" onClick={() => put(place, figure(place.offered!))} className={cn("mt-1 min-h-8 w-full text-right text-sm font-semibold leading-tight hover:underline", GO)} data-testid={`take-${place.bankAccountId}`}>{t("take")} <span className="block whitespace-nowrap tabular-nums">{figure(place.offered)}</span></button>}
                    </div>
                    <div className="min-w-0 text-right">
                      <span className="mb-1 block text-xs text-muted-foreground @[50rem]/money:hidden">{t("here")}</span>
                      <b className={cn("block whitespace-nowrap text-lg font-extrabold leading-tight tabular-nums", off && GO)} data-testid={`here-${place.bankAccountId || "cash"}`}>{figure(place.closing)}</b>
                      {off ? <span className="text-sm leading-tight text-muted-foreground" data-testid={`off-${place.bankAccountId || "cash"}`}>{t(difference!.startsWith("-") ? "more" : "less", { sum: figure(difference!.replace("-", "")) })}</span> : difference !== null && <Tag tone="good" testId={`agrees-${place.bankAccountId || "cash"}`}>{t("agrees")}</Tag>}
                    </div>
                  </li>
                )
              })}
            </ul>
            {answer.mayWrite && (
              <div className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t pt-4">
                {saved && !changed.length && <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300" role="status" data-testid="money-saved"><Check className="size-5" aria-hidden /> {t("saved")}</span>}
                <Button type="submit" disabled={busy || wrongly || !changed.length} className="min-h-12 px-8 text-base font-semibold max-sm:w-full" data-testid="money-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("save")}</Button>
              </div>
            )}
          </>}
        </form>
        <div className="grid gap-4 @[44rem]:max-[72rem]:grid-cols-2">
          <Why places={places.map(asTyped)} nameOf={nameOf} />
          <Block title={t("whence")}><p className="-mt-1.5 leading-snug text-muted-foreground">{t("whenceText")}</p></Block>
        </div>
      </div>
    </LedgerPage>
  )
}

/** «Откуда разница?»: what the program itself sees — lines of the statement that are not in the books, payments nobody confirmed. */
function Why({ places, nameOf }: { places: readonly MoneyPlace[]; nameOf: (place: MoneyPlace) => string }) {
  const t = useTranslations("erpWork.monthMoney")
  const off = (place: MoneyPlace) => /[1-9]/.test(differenceOf(place) ?? "")
  const told = places.filter((place) => off(place) || place.waiting.count > 0)
  if (!told.length) return null
  const go = (href: string, text: string) => <Link href={href} className={cn(LINK, "mt-1.5 inline-flex min-h-8 items-center gap-1.5 text-sm")}>{text} <ArrowRight className="size-4" aria-hidden /></Link>
  return (
    <Block title={t("why")} testId="money-why">
      <ul className="grid gap-4">
        {told.map((place) => (
          <li key={place.bankAccountId} data-testid={`why-${place.bankAccountId || "cash"}`}>
            {told.length > 1 && <span className="block text-sm text-muted-foreground">{nameOf(place)}{place.name && ` · ${place.name}`}</span>}
            {!place.bankAccountId ? <><b className="block leading-snug">{t("cashWhy")}</b>{go("/accounting/cash/book", t("cashBook"))}</>
              : place.waiting.count > 0 ? <><b className="block leading-snug">{t("waiting", { count: place.waiting.count, sum: `${place.waiting.sum.startsWith("-") ? "− " : "+ "}${manat(place.waiting.sum.replace("-", ""))}` })}</b><span className="block text-sm leading-snug text-muted-foreground">{t("waitingText")}</span>{go("/accounting/bank/statement", t("record"))}</>
                : <><b className="block leading-snug">{place.unconfirmed > 0 ? t("unconfirmed", { count: place.unconfirmed }) : t("load")}</b><span className="block text-sm leading-snug text-muted-foreground">{t(place.unconfirmed > 0 ? "unconfirmedText" : "loadText")}</span>{place.unconfirmed > 0 ? go("/accounting/bank", t("payments")) : go("/accounting/bank/statement", t("toStatement"))}</>}
          </li>
        ))}
      </ul>
    </Block>
  )
}
