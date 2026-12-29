"use client"

/**
 * Money in another currency (ERP card 047j, rules D-13.4–D-13.7; the owner's drawing docs/mockups/erp-currency): a supplier paid, currency bought or sold, moved between our accounts, the
 * bank's fee. One question under another, and beside them what it changes — in currency, in manats, and what the rate does to the debt.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Loader2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { BackTo } from "@/components/erp/asset-parts"
import { currencyAddress, currencyPaymentAddress, CurrencySign, rateText, sumIn } from "@/components/erp/currency-parts"
import { chosen, Question } from "@/components/erp/document-steps"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, Pill, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { sumTyped } from "@/lib/erp/accountable"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import {
  added, CURRENCY_OPERATIONS, inManats, isExchange, isForeign, isZero, less, rateDifference, readRate, shortRate, signOf,
  type CurrencyDebt, type CurrencyOperation, type CurrencyPaymentCard, type CurrencyPlace, type RateRow,
} from "@/lib/erp/currency"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

type Rate = Pick<RateRow, "rate" | "day" | "source"> | null
const below = (sum: string) => Number(sum) < 0
const shown = (sum: string) => formatFigure(sum, SCALE.money)
const typedRate = (rate: string) => shortRate(rate).replace(".", ",")
const BIG = "h-14 w-full rounded-xl bg-card text-2xl font-extrabold tabular-nums md:text-2xl"

/** What each invoice gets of the sum, the oldest first; the rest is paid ahead. */
export function dividedBy(sum: string, picked: readonly Pick<CurrencyDebt, "documentId" | "currencyAmount">[]): { parts: { documentId: string; amount: string }[]; ahead: string } {
  let left = sum
  const parts: { documentId: string; amount: string }[] = []
  for (const one of picked) {
    if (isZero(left)) break
    const amount = Number(one.currencyAmount) <= Number(left) ? one.currencyAmount : left
    parts.push({ documentId: one.documentId, amount })
    left = less(left, amount)
  }
  return { parts, ahead: left }
}

/** The form of a new payment, or of the one that is corrected. */
export function CurrencyForm({ saved = null, onSaved, onLeave }: { saved?: CurrencyPaymentCard | null; onSaved?: (card: CurrencyPaymentCard) => void; onLeave?: () => void }) {
  const t = useTranslations("erpWork.currency")
  const query = useSearchParams()
  const problemText = useErpProblem()
  const [organization, setOrganization] = useState(saved?.legalEntityId ?? query.get(ORGANIZATION_PARAM) ?? "")
  const [place, setPlace] = useState<CurrencyPlace | null>(null)
  const [failed, setFailed] = useState("")
  const invoice = saved ? "" : query.get("invoice") ?? ""
  useEffect(() => {
    let live = true
    const asked = new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(invoice ? { invoice } : {}), ...(saved ? { document: saved.id } : {}) })
    erpRequest<CurrencyPlace>(`/currency/open?${asked}`).then((next) => { if (live) { setPlace(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, invoice, saved, problemText])
  if (!place) return <div className="space-y-3 p-4 md:p-6"><BackTo href={currencyAddress(organization)}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert" data-testid="currency-failed">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const said = query.get("operation") ?? "", operation = saved?.operation ?? ((CURRENCY_OPERATIONS as readonly string[]).includes(said) ? (said as CurrencyOperation) : "supplier_payment")
  return <Form key={`${place.legalEntityId}|${operation}`} place={place} operation={operation} saved={saved} asked={{ supplier: query.get("supplier") ?? "", account: query.get("account") ?? "" }} onOrganization={setOrganization} onSaved={onSaved} onLeave={onLeave} />
}

function Form({ place, operation, saved, asked, onOrganization, onSaved, onLeave }: {
  place: CurrencyPlace; operation: CurrencyOperation; saved: CurrencyPaymentCard | null; asked: { supplier: string; account: string }; onOrganization: (id: string) => void; onSaved?: (card: CurrencyPaymentCard) => void; onLeave?: () => void
}) {
  const t = useTranslations("erpWork.currency")
  const router = useRouter()
  const problemText = useErpProblem()
  const today = place.now.slice(0, 10)
  const { day: dayText } = useDays(today, true)
  const exchange = isExchange(operation), buys = operation === "currency_buy", pays = operation === "supplier_payment"
  const inCurrency = place.accounts.filter((one) => isForeign(one.currency)), inBooks = place.accounts.filter((one) => one.currency === BOOKS_CURRENCY)
  const only = (list: readonly { id: string }[]) => (list.length === 1 ? list[0].id : "")
  const [supplierId, setSupplierId] = useState(saved?.counterpartyId ?? place.invoice?.counterpartyId ?? (place.suppliers.some((one) => one.id === asked.supplier) ? asked.supplier : only(place.suppliers)))
  const supplier = place.suppliers.find((one) => one.id === supplierId)
  const [contractId, setContractId] = useState(saved?.lines[0]?.contractId ?? place.invoice?.contractId ?? "")
  const contract = supplier?.contracts.find((one) => one.id === contractId) ?? (supplier?.contracts.length === 1 ? supplier.contracts[0] : undefined)
  const debts = useMemo(() => (supplier?.debts ?? []).filter((one) => one.contractId === contract?.id && one.debtKind === "debt").sort((a, b) => a.date.localeCompare(b.date)), [supplier, contract])
  // One invoice open: that is what is paid. Several: a person presses them.
  const [picks, setPicks] = useState<string[] | null>(() => saved ? saved.lines.flatMap((one) => (one.settlementDocumentId ? [one.settlementDocumentId] : [])) : place.invoice ? [place.invoice.documentId] : null)
  const picked = debts.filter((one) => (picks ?? (debts.length === 1 ? [debts[0].documentId] : [])).includes(one.documentId))
  /** The currency account: of a payment — the one of the contract's currency. */
  const own = pays ? inCurrency.filter((one) => !contract || one.currency === contract.currency) : inCurrency
  const [accountId, setAccountId] = useState((buys ? saved?.otherBankAccountId : saved?.bankAccountId) ?? (own.some((one) => one.id === asked.account) ? asked.account : ""))
  const account = own.find((one) => one.id === accountId) ?? (own.length === 1 ? own[0] : undefined)
  const others = exchange ? inBooks : inCurrency.filter((one) => one.id !== account?.id && one.currency === account?.currency)
  const [otherId, setOtherId] = useState((buys ? saved?.bankAccountId : saved?.otherBankAccountId) ?? "")
  const other = others.find((one) => one.id === otherId) ?? (others.length === 1 ? others[0] : undefined)
  const currency = pays ? contract?.currency ?? account?.currency ?? "" : account?.currency ?? ""
  const [amountText, setAmount] = useState(saved ? shown(saved.currencyAmount) : "")
  const [typed, setTyped] = useState(Boolean(saved))
  const [manatsText, setManats] = useState(saved && exchange ? shown(saved.amount) : "")
  const [day, setDay] = useState(saved?.date.slice(0, 10) ?? today)
  const [otherDay, setOtherDay] = useState(false)
  const [hand, setHand] = useState(saved?.rateByHand ? typedRate(saved.rate) : "")
  const [byHand, setByHand] = useState(saved?.rateByHand ?? false)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [key] = useState(() => crypto.randomUUID())
  const [bank, setBank] = useState<{ at: string; rate: Rate } | null>(null)
  const at = currency && `${currency}|${day}`
  useEffect(() => {
    if (!currency) return
    let live = true
    erpRequest<{ rate: Rate }>(`/currency/rates?${new URLSearchParams({ currency, day })}`).then((next) => { if (live) setBank({ at: `${currency}|${day}`, rate: next.rate }) }).catch(() => { if (live) setBank({ at: `${currency}|${day}`, rate: null }) })
    return () => { live = false }
  }, [currency, day])
  const ofDay = bank?.at === at ? bank.rate : null, waits = Boolean(at) && bank?.at !== at
  const rate = byHand ? readRate(hand) : ofDay?.rate ?? null
  // The sum follows the invoices until a person writes his own.
  const sum = pays && !typed ? (picked.length ? added(picked.map((one) => one.currencyAmount)) : null) : sumTyped(amountText)
  const manats = exchange ? sumTyped(manatsText) : null
  const { parts, ahead } = dividedBy(sum ?? "0", picked)
  const problems: Record<string, boolean> = {
    counterpartyId: pays && !supplier, contractId: pays && Boolean(supplier) && !contract, bankAccountId: !account, otherBankAccountId: (exchange || operation === "own_transfer") && !other, amount: !sum, manats: exchange && !manats, rate: Boolean(currency) && !waits && !rate,
  }
  const wrong = (field: string) => tried && problems[field]
  const said = (field: string) => wrong(field) && <FieldProblem text={t(`problems.${field}` as never)} testId={`problem-${field}`} />
  const save = async (post: boolean) => {
    setTried(true)
    if (Object.values(problems).some(Boolean) || waits || !account || !sum) return
    setBusy(true)
    setFailed("")
    try {
      const { payment } = await erpRequest<{ payment: CurrencyPaymentCard }>(`/currency/payments${saved ? `/${encodeURIComponent(saved.id)}` : ""}`, { method: saved ? "PATCH" : "POST", body: {
        operation, legalEntityId: place.legalEntityId, bankAccountId: buys ? other!.id : account.id, otherBankAccountId: buys ? account.id : exchange || operation === "own_transfer" ? other!.id : null,
        counterpartyId: pays ? supplier!.id : null, amount: sum, manats, rate: byHand ? rate : null,
        lines: !pays ? [] : picked.length ? [...parts.map((one) => ({ contractId: contract!.id, amount: one.amount, repay: "document", settlementDocumentId: one.documentId })), ...(isZero(ahead) ? [] : [{ contractId: contract!.id, amount: ahead, repay: "none" }])] : [{ contractId: contract!.id, amount: sum, repay: "auto" }],
        ...(saved && saved.date.slice(0, 10) === day ? { date: saved.date } : day === today && !saved ? {} : { date: `${day}T12:00:00` }), post, key, ...(saved ? { updatedAt: saved.updatedAt } : {}),
      } })
      if (onSaved) onSaved(payment)
      else router.push(`${currencyPaymentAddress(payment.id)}${payment.state === "posted" ? "?done=1" : ""}`)
    } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  const accounts = (list: CurrencyPlace["accounts"], value: string | undefined, onPick: (id: string) => void, field: string) => (
    <><div className="grid gap-2.5 @[30rem]:grid-cols-2" role="group" aria-label={t(`which.${field === "otherBankAccountId" ? (exchange ? (buys ? "manatsFrom" : "manatsTo") : "to") : buys ? "buyTo" : "from"}`)}>{list.map((one) => (
      <button key={one.id} type="button" aria-pressed={value === one.id} onClick={() => onPick(one.id)} className={chosen(value === one.id)} data-testid={`account-${one.id}`}><CurrencySign currency={one.currency} size="sm" /><span className="min-w-0"><b className="block break-words font-bold leading-snug">{one.name}</b><span className="block text-sm tabular-nums text-muted-foreground">{t("nowThere", { sum: sumIn(one.balance, one.currency) })}</span></span></button>
    ))}</div>{said(field)}</>
  )
  const field = (label: string, text: string, sign: string, onChange: (text: string) => void, name: "amount" | "manats") => (
    <label className="block min-w-0"><span className="mb-1.5 block font-semibold text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2.5"><Input value={text} inputMode="decimal" placeholder="0,00" maxLength={20} autoComplete="off" onChange={(event) => onChange(event.target.value)} className={cn(BIG, wrong(name) && PROBLEM_FIELD)} data-testid={`currency-${name}`} /><b className="text-2xl font-extrabold">{sign}</b></span>{said(name)}</label>
  )
  const amountSaid = pays && !typed ? (picked.length ? shown(added(picked.map((one) => one.currencyAmount))) : amountText) : amountText
  const sign = currency ? signOf(currency) : ""
  const noAccount = !inCurrency.length || (pays && contract && !own.length)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="currency-form-page">
      {onLeave ? <button type="button" onClick={onLeave} className={cn("inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)} data-testid="currency-leave">← {t("dontChange")}</button> : <BackTo href={currencyAddress(place.legalEntityId)}>{t("name")}</BackTo>}
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className={cn(BLOCK, "@container")}>
          <h1 className="mb-4 text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="currency-form-title">{t(`titles.${operation}`)}</h1>
          {place.legalEntities.length > 1 && <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t("ofWhom")}>{place.legalEntities.map((one) => <Pill key={one.id} on={place.legalEntityId === one.id} onPress={() => onOrganization(one.id)} testId={`currency-entity-${one.id}`}>{one.name}</Pill>)}</div>}
          {noAccount && <p className="mb-5 rounded-2xl bg-primary/10 px-4 py-3" data-testid="currency-no-account">{pays && contract ? t("noAccountOf", { sign: signOf(contract.currency) }) : t("noAccount")} <Link href="/accounting/settings/money" className={cn("font-semibold hover:underline", GO)}>{t("openAccount")}</Link></p>}
          {pays && (
            <>
              {place.suppliers.length ? <div className="grid gap-2.5 @[30rem]:grid-cols-2" role="group" aria-label={t("whom")}>{place.suppliers.map((one) => {
                const open = one.debts.filter((debt) => debt.debtKind === "debt")
                const owed = [...new Set(open.map((debt) => debt.currency))].map((code) => sumIn(added(open.filter((debt) => debt.currency === code).map((debt) => debt.currencyAmount)), code)).join(", ")
                return <button key={one.id} type="button" aria-pressed={supplierId === one.id} onClick={() => { if (one.id !== supplierId) { setSupplierId(one.id); setContractId(""); setPicks(null); setTyped(false); setAmount("") } }} className={chosen(supplierId === one.id)} data-testid={`supplier-${one.id}`}><Badge name={one.name} round /><span className="min-w-0"><b className="block break-words font-bold leading-snug">{one.name}</b><span className="block text-sm text-muted-foreground">{owed ? t("weOwe", { sum: owed }) : t("weOweNothing")}</span></span></button>
              })}</div> : <p className="text-muted-foreground" data-testid="no-suppliers">{t("noSuppliers")} <Link href="/accounting/contracts" className={cn("font-semibold hover:underline", GO)}>{t("openContract")}</Link></p>}
              {said("counterpartyId")}
              {supplier && supplier.contracts.length > 1 && <><Question second>{t("whichContract")}</Question><div className="flex flex-wrap gap-2">{supplier.contracts.map((one) => <Pill key={one.id} on={contract?.id === one.id} onPress={() => { setContractId(one.id); setPicks(null); setTyped(false); setAmount("") }} testId={`contract-${one.id}`}>{one.name} · {signOf(one.currency)}</Pill>)}</div>{said("contractId")}</>}
              {contract && debts.length > 0 && (
                <><Question second>{t("whichInvoice")}</Question><div className="grid gap-2.5" role="group" aria-label={t("whichInvoice")}>{debts.map((one) => {
                  const on = picked.some((other) => other.documentId === one.documentId), late = Boolean(one.dueDate && one.dueDate < today)
                  return (
                    <button key={one.documentId} type="button" aria-pressed={on} onClick={() => { setPicks(on ? picked.filter((other) => other.documentId !== one.documentId).map((other) => other.documentId) : [...picked.map((other) => other.documentId), one.documentId]); setTyped(false); setAmount("") }} className={cn(chosen(on), "flex-wrap")} data-testid={`invoice-${one.documentId}`}>
                      <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")} aria-hidden>{on && <Check className="size-4" />}</span>
                      <span className="min-w-0 flex-1 basis-36"><b className="block break-words font-bold leading-snug">{t("invoiceOf", { number: one.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: dayText(one.date) })}</b>{one.dueDate && <span className={cn("block text-sm", late ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")}>{late ? t("was", { day: dayText(one.dueDate) }) : t("until", { day: dayText(one.dueDate) })}</span>}</span>
                      <b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{sumIn(one.currencyAmount, one.currency)}</b>
                    </button>
                  )
                })}</div></>
              )}
              {contract && <><Question second>{t("howMuch")}</Question><div className="max-w-sm">{field(t("inCurrency"), amountSaid, sign, (text) => { setTyped(true); setAmount(text) }, "amount")}</div>
                {picked.length > 0 && sum && !isZero(ahead) && <p className="mt-2 text-sm text-muted-foreground" data-testid="pays-ahead">{t("overIsAhead", { sum: sumIn(ahead, currency) })}</p>}
                {!picked.length && sum && <p className="mt-2 text-sm text-muted-foreground" data-testid="pays-auto">{t(debts.length ? "oldestFirst" : "allAhead")}</p>}
                {own.length > 0 && <><Question second>{t("which.from")}</Question>{accounts(own, account?.id, setAccountId, "bankAccountId")}</>}</>}
            </>
          )}
          {exchange && (
            <>
              <div className="grid items-start gap-4 @[34rem]:grid-cols-2">{buys ? <>{field(t("give"), manatsText, "₼", setManats, "manats")}{field(t("get"), amountText, sign || "$", setAmount, "amount")}</> : <>{field(t("give"), amountText, sign || "$", setAmount, "amount")}{field(t("get"), manatsText, "₼", setManats, "manats")}</>}</div>
              {sum && manats && currency && <p className="mt-3 text-muted-foreground" data-testid="bank-rate">{t("bankRate", { currency: sign, rate: rateText((Number(manats) / Number(sum)).toFixed(6)) })}</p>}
              {buys ? <><Question second>{t("which.buyTo")}</Question>{accounts(own, account?.id, setAccountId, "bankAccountId")}<Question second>{t("which.manatsFrom")}</Question>{accounts(others, other?.id, setOtherId, "otherBankAccountId")}</>
                : <><Question second>{t("which.from")}</Question>{accounts(own, account?.id, setAccountId, "bankAccountId")}<Question second>{t("which.manatsTo")}</Question>{accounts(others, other?.id, setOtherId, "otherBankAccountId")}</>}
            </>
          )}
          {(operation === "own_transfer" || operation === "bank_fee") && (
            <>
              <Question>{t("which.from")}</Question>{accounts(own, account?.id, setAccountId, "bankAccountId")}
              {operation === "own_transfer" && account && <><Question second>{t("which.to")}</Question>{others.length ? accounts(others, other?.id, setOtherId, "otherBankAccountId") : <p className="text-muted-foreground">{t("noSecond", { sign: signOf(account.currency) })}</p>}</>}
              <Question second>{t("howMuch")}</Question><div className="max-w-sm">{field(t("inCurrency"), amountText, sign, setAmount, "amount")}</div>
            </>
          )}
          <Question second>{t("whichDay")}</Question>
          <div className="flex flex-wrap items-center gap-2">
            <Pill on={day === today && !otherDay} onPress={() => { setDay(today); setOtherDay(false) }} testId="day-today">{t("today")}</Pill><Pill on={otherDay || day !== today} onPress={() => setOtherDay(true)} testId="day-other">{t("otherDay")}</Pill>
            {(otherDay || day !== today) && <input type="date" max={today} value={day} aria-label={t("whichDay")} onChange={(event) => event.target.value && setDay(event.target.value)} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="currency-day" />}
          </div>
        </section>
        <section className={cn(BLOCK, "space-y-4 @[62rem]:sticky @[62rem]:top-4")} data-testid="currency-effect">
          <h2 className="text-xl font-extrabold leading-tight">{t("whatChanges")}</h2>
          {currency && (
            <div className="rounded-2xl bg-muted/60 p-3.5" data-testid="currency-rate">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><b className="text-lg font-extrabold tabular-nums">{rate ? `1 ${sign} = ${rateText(rate)} ₼` : waits ? "…" : t("noRate")}</b>{!byHand && <button type="button" className={cn("min-h-9 text-sm font-semibold hover:underline", GO)} onClick={() => { setByHand(true); setHand(ofDay ? typedRate(ofDay.rate) : "") }} data-testid="rate-own">{t("change")}</button>}</div>
              {byHand ? <span className="mt-2 flex flex-wrap items-center gap-2"><Input value={hand} inputMode="decimal" maxLength={14} autoComplete="off" aria-label={t("oneIs", { currency })} onChange={(event) => setHand(event.target.value)} className={cn("h-11 w-36 rounded-xl bg-card text-lg font-bold tabular-nums md:text-lg", wrong("rate") && PROBLEM_FIELD)} data-testid="rate-own-value" /><b>₼</b><button type="button" className={cn("min-h-9 text-sm font-semibold hover:underline", GO)} onClick={() => setByHand(false)} data-testid="rate-of-bank">{t("bankAgain")}</button></span>
                : ofDay && <p className="text-sm text-muted-foreground">{ofDay.source === "hand" ? t("handOf", { day: dayText(ofDay.day) }) : t("ofBank", { day: dayText(ofDay.day) })}</p>}
              {said("rate")}
            </div>
          )}
          <Effects operation={operation} account={account} other={other} currency={currency} sum={sum} manats={manats} rate={rate} debts={debts} parts={picked.length ? parts : dividedBy(sum ?? "0", debts).parts} supplierName={supplier?.name ?? ""} today={day === today && !saved} />
          {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="currency-save-failed">{failed}</p>}
          {place.mayWrite ? (
            <div className="grid gap-2.5">
              <Button className="min-h-13 h-auto w-full whitespace-normal py-3 text-lg font-bold leading-snug" disabled={busy} onClick={() => void save(true)} data-testid="currency-save">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />}{saved?.state === "posted" ? t("saveChange") : sum && currency ? t(`go.${operation}`, { sum: sumIn(sum, currency) }) : t(`goEmpty.${operation}`)}</Button>
              {saved?.state !== "posted" && <Button variant="outline" className="min-h-11 w-full text-base" disabled={busy} onClick={() => void save(false)} data-testid="currency-keep">{t("keep")}</Button>}
            </div>
          ) : <p className="text-muted-foreground">{t("readOnly")}</p>}
        </section>
      </div>
    </div>
  )
}

/** The accounts and the debt after the payment, and in a sentence what the rate or the bank does to us. */
function Effects({ operation, account, other, currency, sum, manats, rate, debts, parts, supplierName, today }: {
  operation: CurrencyOperation; account?: CurrencyPlace["accounts"][number]; other?: CurrencyPlace["accounts"][number]; currency: string; sum: string | null; manats: string | null; rate: string | null
  debts: readonly CurrencyDebt[]; parts: readonly { documentId: string; amount: string }[]; supplierName: string; today: boolean
}) {
  const t = useTranslations("erpWork.currency")
  if (!sum) return <p className="text-muted-foreground" data-testid="effect-waits">{t("fillFirst")}</p>
  const buys = operation === "currency_buy", exchange = isExchange(operation)
  const paid = added(parts.map((one) => one.amount)), owed = added(debts.map((one) => one.currencyAmount))
  const lines: ReactNode[] = []
  const line = (id: string, code: string, name: string, text: string, after: string) => lines.push(
    <div key={id} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-2xl bg-muted/60 p-3.5" data-testid={`effect-${id}`}><CurrencySign currency={code} size="sm" /><span className="min-w-0 flex-1 basis-32"><b className="block break-words font-bold leading-snug">{name}</b><span className="block text-sm text-muted-foreground">{text}</span></span><strong className={cn("ml-auto whitespace-nowrap text-xl font-extrabold tabular-nums", below(after) && "text-red-700 dark:text-red-300")}>{sumIn(after, code)}</strong></div>)
  if (operation === "supplier_payment" && supplierName && !isZero(owed)) line("debt", currency, t("debtTo", { name: supplierName }), t(isZero(less(owed, paid)) ? "closed" : "willOwe"), less(owed, paid))
  if (operation === "supplier_payment" && supplierName && !isZero(less(sum, paid))) line("ahead", currency, t("aheadTo", { name: supplierName }), t("willBeAhead"), less(sum, paid))
  if (account) line("account", account.currency, account.name, t(buys ? "willBe" : "willLeft"), buys ? added([account.balance, sum]) : less(account.balance, sum))
  if (other && exchange && manats) line("other", other.currency, other.name, t(buys ? "willLeft" : "willBe"), buys ? less(other.balance, manats) : added([other.balance, manats]))
  if (other && operation === "own_transfer") line("other", other.currency, other.name, t("willBe"), added([other.balance, sum]))
  return (
    <>
      {lines}
      {rate && !exchange && <p className="flex items-baseline justify-between gap-3 px-1"><span className="text-muted-foreground">{t("inManats")}</span><b className="tabular-nums">{manat(inManats(sum, rate))}</b></p>}
      {rate && (exchange ? manats && <Exchanged buys={buys} by={less(manats, inManats(sum, rate))} sign={signOf(currency)} /> : today && <Changed account={account} debts={operation === "supplier_payment" ? debts.filter((one) => parts.some((part) => part.documentId === one.documentId)) : []} rate={rate} sign={signOf(currency)} />)}
      {account && !buys && below(less(account.balance, sum)) && <p className="text-sm font-semibold text-red-700 dark:text-red-300" data-testid="effect-short">{t("notEnough")}</p>}
    </>
  )
}
const SAY = "rounded-2xl bg-primary/10 px-4 py-3 leading-snug"
/** What the bank's own rate takes or gives beside the Central Bank's (rules D-13.6, D-13.7). */
function Exchanged({ buys, by, sign }: { buys: boolean; by: string; sign: string }) {
  const t = useTranslations("erpWork.currency")
  if (isZero(by)) return null
  const dear = !below(by), sum = manat(by.replace("-", ""))
  return <p className={SAY} data-testid="effect-say">{t(buys ? (dear ? "buyDear" : "buyCheap") : dear ? "sellDear" : "sellCheap", { sum, sign })}</p>
}
/** What the new rate makes of the account and of the paid invoices before the money leaves (rule D-13.4). */
function Changed({ account, debts, rate, sign }: { account?: CurrencyPlace["accounts"][number]; debts: readonly CurrencyDebt[]; rate: string; sign: string }) {
  const t = useTranslations("erpWork.currency")
  const debt = added(debts.map((one) => rateDifference(one, rate))), money = account ? rateDifference({ amount: account.held, currencyAmount: account.balance }, rate) : "0.00"
  if (isZero(debt) && isZero(money)) return null
  const words = t as unknown as (key: string, values: Record<string, string>) => string
  const say = (key: string, by: string) => <span key={key} className="block">{words(key, { sum: manat(by.replace("-", "")) })}</span>
  return (
    <div className={SAY} data-testid="effect-say">
      <Tag tone="plain">{t(Number(isZero(debt) ? money : debt) > 0 ? "signDearer" : "signCheaper", { sign })}</Tag>
      <p className="mt-1.5 space-y-1">{!isZero(debt) && say(below(debt) ? "debtLess" : "debtMore", debt)}{!isZero(money) && say(below(money) ? "moneyLess" : "moneyMore", money)}</p>
    </div>
  )
}
