"use client"

/**
 * «Договор» of a receipt and of a sale (ERP card 024, rules A-58, A-59): asked once — is there one? — and after that it
 * stands by itself. In the steps it is a question with two cards, in the accountant's sheet a field; what is typed
 * becomes a contract when the person goes on (`settleContract` in document-state.tsx).
 */
import { useCallback, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import type { DocumentWork } from "@/components/erp/document-state"
import { Picture, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CONTRACT_LIMITS, type Contract } from "@/lib/erp/contracts"
import { cn } from "@/lib/utils"

const dayText = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
type Named = Pick<Contract, "name" | "number" | "date" | "without">

/** «№ 12, 10.01.2026» — «№ 12 от 10.01.2026» in the reader's language; a name of its own stands as it was given. */
export function useContractText() {
  const t = useTranslations("erpWork.contract")
  return useCallback((one: Named) => {
    if (one.without) return t("none")
    const usual = one.date ? `${one.number}, ${dayText(one.date)}` : one.number
    if (!one.number || one.name !== usual) return one.name
    return one.date ? t("ofDate", { number: one.number, date: dayText(one.date) }) : t("ofNumber", { number: one.number })
  }, [t])
}
/** The contract as the document will say it: the one that stands, or the one being typed. "" — none yet. */
export function useDocumentContract(work: Pick<DocumentWork, "contracts" | "newContract" | "form" | "card">): string {
  const say = useContractText()
  const { contracts, newContract, form, card } = work
  if (newContract) return newContract.how === "without" || newContract.number.trim() ? say({ without: newContract.how === "without", number: newContract.number.trim(), date: newContract.date || null, name: newContract.date ? `${newContract.number.trim()}, ${dayText(newContract.date)}` : newContract.number.trim() }) : ""
  const stands = contracts?.find((one) => one.id === form?.contractId) ?? (card?.contract && card.contract.id === form?.contractId ? card.contract : null)
  return stands ? say(stands) : ""
}

const CARD = "flex min-h-[4.25rem] w-full items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
function Choice({ on, picture, from, name, text, onPress, testId }: { on: boolean; picture: string; from: PictureFolder; name: string; text: string; onPress: () => void; testId: string }) {
  return (
    <button type="button" className={cn(CARD, on && "border-primary bg-primary/8 hover:border-primary")} aria-pressed={on} onClick={onPress} data-testid={testId}>
      <Picture name={picture} from={from} size="sm" />
      <span className="min-w-0"><span className="block break-words font-bold leading-snug">{name}</span>{text && <span className="block text-sm leading-snug text-muted-foreground">{text}</span>}</span>
      {on && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
    </button>
  )
}

/** The three things asked of a new contract; a term left empty has no end. */
function NewContractFields({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const t = useTranslations("erpWork.contract")
  const problems = useTranslations("erpDocuments.problems")
  const { newContract, typeContract, problemFor, problemLine } = work
  if (newContract?.how !== "with") return null
  const problem = asked ? problemFor(true)?.field : undefined
  const said = (field: "contractNumber" | "contractTo") => problemLine(field) ?? (problem === field ? <FieldProblem text={problems(field)} testId={`problem-${field}-0`} /> : null)
  return (
    <div className="mt-3 grid gap-3 @[34rem]:grid-cols-3" data-testid="new-contract">
      <div>
        <Label htmlFor="contract-number">{t("number")}</Label>
        <Input id="contract-number" value={newContract.number} maxLength={CONTRACT_LIMITS.number} onChange={(event) => typeContract({ number: event.target.value })} className={cn("mt-1.5 h-11", said("contractNumber") && PROBLEM_FIELD)} data-testid="contract-number" autoComplete="off" />
        {said("contractNumber")}
      </div>
      <div>
        <Label htmlFor="contract-date">{t("date")}</Label>
        <Input id="contract-date" type="date" value={newContract.date} onChange={(event) => typeContract({ date: event.target.value })} className="mt-1.5 h-11 tabular-nums" data-testid="contract-date" />
      </div>
      <div>
        <Label htmlFor="contract-to">{t("validTo")}</Label>
        <Input id="contract-to" type="date" value={newContract.validTo} onChange={(event) => typeContract({ validTo: event.target.value })} className={cn("mt-1.5 h-11 tabular-nums", said("contractTo") && PROBLEM_FIELD)} data-testid="contract-to" />
        {said("contractTo") ?? <p className="mt-1 text-xs text-muted-foreground">{t("noEnd")}</p>}
      </div>
    </div>
  )
}

/** Whether the contract is a question now: nobody has answered it for this counterparty yet. */
export const asksContract = ({ has, form, contracts }: DocumentWork) => has("contract") && Boolean(form?.counterpartyId && form.legalEntityId && contracts && !contracts.some((one) => !one.closed))

/** «Есть с ними договор?» of the first step. */
export function ContractQuestion({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const t = useTranslations("erpWork.contract")
  const problems = useTranslations("erpDocuments.problems")
  const say = useContractText()
  const [another, setAnother] = useState("")
  const { form, contracts, newContract, chooseContract, beginContract } = work
  if (!work.has("contract") || !form?.counterpartyId || !form.legalEntityId) return null
  const open = (contracts ?? []).filter((one) => !one.closed || one.id === form.contractId)
  const place = `${form.legalEntityId}|${form.counterpartyId}`
  const adding = !open.length || Boolean(newContract) || another === place
  const hasWithout = open.some((one) => one.without)
  return (
    <section data-testid="contract-question">
      <h2 className="mb-1 mt-7 text-xl font-extrabold leading-snug">{t(open.length > 1 ? "which" : open.length ? "stands" : "question")}</h2>
      <p className="mb-3 text-muted-foreground">{t(open.length > 1 ? "whichText" : open.length ? "standsText" : "once")}</p>
      {!contracts ? !work.failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("question")} /> : (
        <>
          {open.length > 0 && (
            <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid="contract-cards">
              {open.map((one) => <Choice key={one.id} on={!newContract && form.contractId === one.id} picture={one.without ? "draft" : "contracts"} from={one.without ? "warehouse" : "modules"} name={say(one)}
                text={one.validTo ? t("validUntil", { date: dayText(one.validTo) }) : one.without ? t("noneText") : ""} onPress={() => { setAnother(""); chooseContract(one.id) }} testId={`contract-${one.id}`} />)}
            </div>
          )}
          {adding ? (
            <div className={cn("grid gap-2.5 @[34rem]:grid-cols-2", open.length > 0 && "mt-2.5")}>
              <Choice on={newContract?.how === "with"} picture="contracts" from="modules" name={t(open.length ? "another" : "yes")} text={t("yesText")} onPress={() => beginContract("with")} testId="contract-yes" />
              {!hasWithout && <Choice on={newContract?.how === "without"} picture="draft" from="warehouse" name={t("none")} text={t("noneText")} onPress={() => beginContract("without")} testId="contract-none" />}
            </div>
          ) : <Button variant="ghost" className="mt-1.5 min-h-10 px-2 text-orange-800 dark:text-orange-300" onClick={() => { setAnother(place); if (hasWithout) beginContract("with") }} data-testid="contract-another">{t("add")}</Button>}
          <NewContractFields work={work} asked={asked} />
          {asked && !form.contractId && !newContract && <FieldProblem text={problems("contractId")} testId="problem-contractId-0" />}
        </>
      )}
    </section>
  )
}

/** «Договор» of the accountant's sheet: a list, «Без договора» and a new one in it. */
export function ContractField({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.contract")
  const head = useTranslations("erpDocuments.head")
  const say = useContractText()
  const { form, card, contracts, newContract, editable, chooseContract, beginContract, isProblem, problemLine } = work
  if (!form) return null
  const known = contracts ?? (card?.contract ? [card.contract] : [])
  const offered = known.filter((one) => !one.closed || one.id === form.contractId)
  const value = newContract ? (newContract.how === "with" ? "+" : "-") : form.contractId
  return (
    <div className={cn(newContract?.how === "with" && "@container md:col-span-3")}>
      <Label htmlFor="document-contract">{head("contract")}</Label>
      <select id="document-contract" value={value} disabled={!editable || !form.counterpartyId || !form.legalEntityId} data-testid="document-contract"
        onChange={(event) => (event.target.value === "+" ? beginContract("with") : event.target.value === "-" ? beginContract("without") : chooseContract(event.target.value))}
        className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60", isProblem("contractId") && PROBLEM_FIELD)}>
        <option value="">{head(form.counterpartyId ? "chooseContract" : "contractLater")}</option>
        {offered.map((one) => <option key={one.id} value={one.id}>{say(one)}</option>)}
        {!offered.some((one) => one.without) && <option value="-">{t("none")}</option>}
        <option value="+">{t("newOne")}</option>
      </select>
      {problemLine("contractId")}
      <NewContractFields work={work} asked={false} />
    </div>
  )
}

/** Beside the first step, while the question stands: what the contract is for. */
export function WhyContract() {
  const t = useTranslations("erpWork.contract")
  return (
    <section className="mt-4 flex items-start gap-3.5 rounded-2xl border bg-card p-4 shadow-xs md:p-5" data-testid="why-contract">
      <Picture name="cost" size="sm" />
      <div className="min-w-0"><h2 className="font-bold leading-snug">{t("why")}</h2><p className="mt-1 leading-snug text-muted-foreground">{t("whyText")}</p></div>
    </section>
  )
}
