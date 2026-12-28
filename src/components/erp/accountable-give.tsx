"use client"

/**
 * «Выдать деньги» and «Вернул деньги» (ERP card 047i, rules D-12.1, D-12.6; the owner's drawing docs/mockups/erp-accountable): who, how much, from where and what for — and beside
 * the questions what it changes. It is an ordinary document of the cash desk or of the bank, posted at once.
 */
import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Loader2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { accountableAddress, firstName, personAddress, PersonPick } from "@/components/erp/accountable-parts"
import { BackTo } from "@/components/erp/asset-parts"
import { chosen, Question } from "@/components/erp/document-steps"
import { manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isBelow, isNothing, restOf, sumTyped, type PersonGlance, type ReportPlace } from "@/lib/erp/accountable"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { ACCOUNTABLE_ACCOUNT } from "@/lib/erp/payments"
import { cn } from "@/lib/utils"

type Answer = { place: ReportPlace; mayWrite: boolean }
const CASH = "cash"

export function AccountableGivePage() {
  const t = useTranslations("erpWork.accountable")
  const router = useRouter()
  const query = useSearchParams()
  const problemText = useErpProblem()
  const back = query.get("back") === "1"
  const [organization, setOrganization] = useState(query.get(ORGANIZATION_PARAM) ?? "")
  const [personId, setPersonId] = useState(query.get("person") ?? "")
  const [person, setPerson] = useState<PersonGlance | null>(null)
  const [amount, setAmount] = useState((sumTyped(query.get("sum") ?? "") ?? "").replace(".", ","))
  const [from, setFrom] = useState(CASH)
  const [purpose, setPurpose] = useState("")
  const [date, setDate] = useState("")
  const [data, setData] = useState<Answer | null>(null)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [key] = useState(() => crypto.randomUUID())
  useEffect(() => {
    let live = true
    erpRequest<Answer>(`/accountable/reports/place?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(personId ? { person: personId } : {}) })}`)
      .then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, personId, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={accountableAddress(organization)}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const { place } = data
  const who = place.people.find((one) => one.id === personId) ?? (person?.id === personId ? person : null)
  const sum = sumTyped(amount), today = place.now.slice(0, 10), day = date || today
  const legalEntityId = organization || place.legalEntities[0]?.id || ""
  const account = place.accounts.find((one) => one.id === from)
  const inPlace = account ? account.balance : place.cash
  const held = restOf(place.held, back ? sum ?? "0" : restOf("0", sum ?? "0")), left = restOf(inPlace, back ? restOf("0", sum ?? "0") : sum ?? "0")
  // What settles it: all he holds comes back, or all the company owes him is paid.
  const whole = who && !isNothing(place.held) && back !== isBelow(place.held) ? place.held.replace("-", "") : ""
  const save = async () => {
    setTried(true)
    if (!who || !sum) return
    setBusy(true)
    setFailed("")
    try {
      const kind = `${account ? "bank" : "cash"}_${back ? "in" : "out"}`
      await erpRequest(`/payments/${kind}`, { method: "POST", body: {
        legalEntityId, operation: back ? "accountable_back" : "accountable_given", personId: who.id, bankAccountId: account?.id ?? null, amount: sum, purpose: purpose.trim(), costAccount: ACCOUNTABLE_ACCOUNT, lines: [], post: true, key,
        ...(day === today ? {} : { date: `${day}T12:00:00` }),
      } })
      toast.success(t(back ? "cameBack" : "given", { name: who.name, sum: manat(sum) }))
      router.push(back ? personAddress(who.id, organization) : accountableAddress(organization))
    } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="accountable-give-page">
      <BackTo href={back && who ? personAddress(who.id, organization) : accountableAddress(organization)}>{back && who ? who.name : t("name")}</BackTo>
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className={cn(BLOCK, "@container")}>
          <h1 className="mb-4 text-2xl font-extrabold leading-tight sm:text-3xl">{t(back ? "backTitle" : "giveTitle")}</h1>
          {place.legalEntities.length > 1 && <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t("ofWhom")}>{place.legalEntities.map((one) => <Pill key={one.id} on={legalEntityId === one.id} onPress={() => { setOrganization(one.id); setFrom(CASH) }} testId={`give-entity-${one.id}`}>{one.name}</Pill>)}</div>}
          <PersonPick people={place.people} users={place.users} value={who?.id ?? null} onPick={(one) => { setPerson(one); setPersonId(one.id) }} wrong={tried && !who ? t("problems.personId") : ""} />
          <Question second>{t(back ? "howMuchBack" : "howMuch")}</Question>
          <span className="flex items-center gap-2.5"><Input value={amount} inputMode="decimal" placeholder="0,00" maxLength={20} aria-label={t(back ? "howMuchBack" : "howMuch")} onChange={(event) => setAmount(event.target.value)} className={cn("h-14 w-full max-w-64 rounded-xl text-2xl font-extrabold tabular-nums md:text-2xl", tried && !sum && PROBLEM_FIELD)} autoComplete="off" data-testid="give-amount" /><span className="text-2xl font-bold text-muted-foreground">₼</span>
            {whole && whole !== sum && <button type="button" className="min-h-10 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300" onClick={() => setAmount(whole.replace(".", ","))} data-testid="give-all">{t("allOfIt", { sum: manat(whole) })}</button>}</span>
          {tried && !sum && <FieldProblem text={t("problems.amount")} testId="problem-amount" />}
          <Question second>{t(back ? "whereTo" : "whereFrom")}</Question>
          <div className="grid gap-2.5 @[30rem]:grid-cols-2" role="group" aria-label={t(back ? "whereTo" : "whereFrom")}>
            {[{ id: CASH, name: t(back ? "toCash" : "fromCash"), balance: place.cash }, ...place.accounts].map((one) => (
              <button key={one.id} type="button" aria-pressed={from === one.id} onClick={() => setFrom(one.id)} className={cn(chosen(from === one.id), "flex-col items-start justify-center gap-0.5 px-3.5 py-3")} data-testid={`give-from-${one.id}`}><b className="block break-words font-bold leading-snug">{one.name}</b><span className="block text-sm tabular-nums text-muted-foreground">{t("nowThere", { sum: manat(one.balance) })}</span></button>
            ))}
          </div>
          {!back && (
            <><Question second>{t("whatFor")}</Question>
              <div className="mb-2.5 flex flex-wrap gap-2">{(["trip", "goods", "office"] as const).map((one) => <Pill key={one} on={purpose === t(`purposes.${one}`)} onPress={() => setPurpose(t(`purposes.${one}`))} testId={`give-for-${one}`}>{t(`purposes.${one}`)}</Pill>)}</div>
              <Input value={purpose} maxLength={300} onChange={(event) => setPurpose(event.target.value)} placeholder={t("purposeHint")} aria-label={t("whatFor")} className="h-12 rounded-xl text-base" autoComplete="off" data-testid="give-purpose" /></>
          )}
          <label className="mt-5 flex flex-wrap items-center gap-3"><b>{t("day")}</b><input type="date" max={today} value={day} onChange={(event) => setDate(event.target.value)} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="give-date" /></label>
        </section>
        <section className={cn(BLOCK, "space-y-4 @[62rem]:sticky @[62rem]:top-4")} data-testid="give-effect">
          <h2 className="text-xl font-extrabold leading-tight">{t("whatChanges")}</h2>
          {who ? <Line name={who.name} badge sum={manat(held.replace("-", ""))} text={t(isBelow(held) ? "willOwe" : "willHold")} testId="give-held" /> : <p className="text-muted-foreground">{t("pickPerson")}</p>}
          <Line name={account ? account.name : t("cashDesk")} sum={manat(left)} text={t(back ? "willGrow" : "willLeft")} bad={isBelow(left)} testId="give-left" />
          <p className="text-muted-foreground">{t(back ? "backMeans" : who && isBelow(place.held) && (isBelow(held) || isNothing(held)) ? "owedMeans" : "giveMeans", { name: who ? firstName(who.name) : t("he") })}</p>
          {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="give-failed">{failed}</p>}
          {data.mayWrite ? <Button className="min-h-13 w-full text-lg font-bold" disabled={busy} onClick={() => void save()} data-testid="give-save">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />}{sum ? t(back ? "backSum" : "giveSum", { sum: manat(sum) }) : t(back ? "backIt" : "give")}</Button> : <p className="text-muted-foreground">{t("readOnly")}</p>}
        </section>
      </div>
    </div>
  )
}

function Line({ name, sum, text, badge = false, bad = false, testId }: { name: string; sum: string; text: string; badge?: boolean; bad?: boolean; testId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-2xl bg-muted/60 p-3.5" data-testid={testId}>
      {badge && <Badge name={name} round />}<span className="min-w-0 flex-1 basis-32"><b className="block break-words font-bold leading-snug">{name}</b><span className="block text-sm text-muted-foreground">{text}</span></span>
      <strong className={cn("text-xl font-extrabold tabular-nums", bad && "text-red-700 dark:text-red-300")}>{sum}</strong>
    </div>
  )
}
