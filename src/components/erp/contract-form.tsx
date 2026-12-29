"use client"

/** The card of «Договоры» (ERP card 024, rule A-58): a new one, or the one that is there. */
import { useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CurrencyChoice } from "@/components/erp/currency-parts"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, BLOCK, Picture, Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { CONTRACT_KINDS, CONTRACT_LIMITS, contractName, contractProblem, type Contract, type ContractKind } from "@/lib/erp/contracts"
import { TERM_DAYS_MAX } from "@/lib/erp/payment-terms"
import { cn } from "@/lib/utils"

export interface ContractStart { kind: ContractKind; party: { id: string; name: string } | null }
interface Fields { number: string; date: string; validTo: string; name: string; signed: boolean; closed: boolean; dueSet: boolean; dueDays: string }

export function ContractForm({ contract, start, legalEntities, organization, onSaved, onClose }: {
  /** null — a new one. */
  contract: Contract | null
  start: ContractStart
  legalEntities: readonly { id: string; name: string }[]
  /** Chosen over the page. */
  organization: string
  onSaved: (contract: Contract) => void
  onClose: () => void
}) {
  const t = useTranslations("erpWork.contracts")
  const words = useTranslations("erpWork.contract")
  const problems = useTranslations("erpDocuments.problems")
  const problemText = useErpProblem()
  const [kind, setKind] = useState<ContractKind>(contract?.kind ?? start.kind)
  const [party, setParty] = useState(contract ? { id: contract.counterpartyId, name: contract.counterpartyName } : start.party)
  const [entity, setEntity] = useState(contract?.legalEntityId ?? (organization || (legalEntities.length === 1 ? legalEntities[0].id : "")))
  const usual = contract ? contractName(contract.number, contract.date) : ""
  const [fields, setFields] = useState<Fields>({
    number: contract?.number ?? "", date: contract?.date ?? "", validTo: contract?.validTo ?? "", name: contract && contract.name !== usual ? contract.name : "", signed: contract?.signed ?? false, closed: contract?.closed ?? false,
    dueSet: contract?.dueSet ?? false, dueDays: String(contract?.dueDays ?? 0),
  })
  const [currency, setCurrency] = useState(contract?.currency ?? BOOKS_CURRENCY)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const type = (patch: Partial<Fields>) => setFields((before) => ({ ...before, ...patch }))
  const written = { number: fields.number.trim(), date: fields.date || null, validTo: fields.validTo || null, name: fields.name.trim(), signed: fields.signed, closed: fields.closed, dueSet: fields.dueSet, dueDays: fields.dueSet ? Number(fields.dueDays) || 0 : 0 }
  const badDays = fields.dueSet && !(/^\d{1,4}$/.test(fields.dueDays.trim()) && Number(fields.dueDays) <= TERM_DAYS_MAX)
  const wrong = tried ? contractProblem({ ...written, without: contract?.without }) : null
  /** What is bought abroad is owed in its currency (card 047j); a sale is in manats alone. */
  const inCurrency = kind === "supplier" && !contract?.without
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (!party || !entity || badDays || contractProblem({ ...written, without: contract?.without })) return
    setBusy(true)
    try {
      const answer = contract
        ? await warehouseRequest<{ contract: Contract }>(`/contracts/${encodeURIComponent(contract.id)}`, { method: "PATCH", body: { ...written, ...(inCurrency ? { currency } : {}), updatedAt: contract.updatedAt } })
        : await warehouseRequest<{ contract: Contract }>("/contracts", { method: "POST", body: { ...written, ...(inCurrency ? { currency } : {}), kind, legalEntityId: entity, counterpartyId: party.id } })
      toast.success(t("saved"))
      onSaved(answer.contract)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const tick = (field: "signed" | "closed") => (
    <label className="flex min-h-11 items-start gap-3 rounded-xl bg-muted/60 px-3.5 py-2.5">
      <input type="checkbox" checked={fields[field]} onChange={(event) => type(field === "signed" ? { signed: event.target.checked } : { closed: event.target.checked })} className="mt-1 size-4 shrink-0" data-testid={`contract-${field}`} />
      <span><span className="block font-semibold leading-snug">{t(`${field}.name`)}</span><span className="block text-sm leading-snug text-muted-foreground">{t(`${field}.text`)}</span></span>
    </label>
  )
  return (
    <form className={cn(BLOCK, "@container space-y-5")} onSubmit={(event) => void save(event)} data-testid="contract-form">
      <div className="flex items-center gap-3.5">
        <Picture name={contract?.without ? "draft" : "contracts"} from={contract?.without ? "warehouse" : "modules"} />
        <div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight">{t(contract ? "edit" : "new")}</h2><p className="text-sm text-muted-foreground">{t(contract?.without ? "withoutText" : "newText")}</p></div>
      </div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="contract-failed">{failed}</p>}
      {!contract && !start.party && (
        <div>
          <h3 className="mb-2 font-bold">{t("withWhom")}</h3>
          <div className="flex flex-wrap gap-2">{CONTRACT_KINDS.map((one) => <Pill key={one} on={kind === one} onPress={() => setKind(one)} testId={`contract-kind-${one}`}>{t(`kinds.${one}`)}</Pill>)}</div>
        </div>
      )}
      <div>
        {party ? (
          <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3" data-testid="contract-party">
            <Badge name={party.name} round />
            <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{party.name}</b><span className="block text-sm text-muted-foreground">{t(`kinds.${kind}`)}</span></span>
            {!contract && <Button type="button" variant="ghost" className="min-h-10 text-orange-800 dark:text-orange-300" onClick={() => setParty(null)} data-testid="contract-party-change">{t("changeParty")}</Button>}
          </div>
        ) : (
          <>
            <Label htmlFor="document-counterparty">{t("company")}</Label>
            <CounterpartyPicker form={{ counterpartyName: "" }} disabled={false} invalid={tried} keeps={false} onPick={(one) => setParty({ id: one.id, name: one.name })} />
            {tried && <FieldProblem text={problems("counterpartyId")} testId="problem-party" />}
          </>
        )}
      </div>
      {!contract && legalEntities.length > 1 && (
        <div>
          <h3 className="mb-2 font-bold">{t("ofWhom")}</h3>
          <div className="flex flex-wrap gap-2">{legalEntities.map((one) => <Pill key={one.id} on={entity === one.id} onPress={() => setEntity(one.id)} testId={`contract-entity-${one.id}`}>{one.name}</Pill>)}</div>
          {tried && !entity && <FieldProblem text={problems("legalEntityId")} testId="problem-entity" />}
        </div>
      )}
      {!contract?.without && (
        <div className="grid gap-3 @[30rem]:grid-cols-3">
          <div>
            <Label htmlFor="contract-number">{words("number")}</Label>
            <Input id="contract-number" value={fields.number} maxLength={CONTRACT_LIMITS.number} onChange={(event) => type({ number: event.target.value })} className={cn("mt-1.5 h-11", wrong?.field === "number" && PROBLEM_FIELD)} data-testid="contract-number" autoComplete="off" />
            {wrong?.field === "number" && <FieldProblem text={problems("contractNumber")} testId="problem-number" />}
          </div>
          <div>
            <Label htmlFor="contract-date">{words("date")}</Label>
            <Input id="contract-date" type="date" value={fields.date} onChange={(event) => type({ date: event.target.value })} className="mt-1.5 h-11 tabular-nums" data-testid="contract-date" />
          </div>
          <div>
            <Label htmlFor="contract-to">{words("validTo")}</Label>
            <Input id="contract-to" type="date" value={fields.validTo} onChange={(event) => type({ validTo: event.target.value })} className={cn("mt-1.5 h-11 tabular-nums", wrong?.field === "validTo" && PROBLEM_FIELD)} data-testid="contract-to" />
            {wrong?.field === "validTo" ? <FieldProblem text={problems("contractTo")} testId="problem-to" /> : <p className="mt-1 text-xs text-muted-foreground">{words("noEnd")}</p>}
          </div>
          <div className="@[30rem]:col-span-3">
            <Label htmlFor="contract-name">{t("name")}</Label>
            <Input id="contract-name" value={fields.name} maxLength={CONTRACT_LIMITS.name} placeholder={contractName(written.number || "12", written.date)} onChange={(event) => type({ name: event.target.value })} className="mt-1.5 h-11" data-testid="contract-name" autoComplete="off" />
            <p className="mt-1 text-xs text-muted-foreground">{t("nameText")}</p>
          </div>
        </div>
      )}
      {inCurrency && <div data-testid="contract-in-currency"><h3 className="mb-2 font-bold">{t("currency.name")}</h3><CurrencyChoice value={currency} onPick={setCurrency} testId="contract-currency" />{currency !== BOOKS_CURRENCY && <p className="mt-2 text-sm leading-snug text-muted-foreground">{t("currency.text")}</p>}</div>}
      {/* «Ödəniş müddəti təyin edilib» (rule A-28a): the days of this contract stand over the general ones. */}
      <div className="rounded-xl bg-muted/60 px-3.5 py-2.5" data-testid="contract-term">
        <label className="flex min-h-6 items-start gap-3">
          <input type="checkbox" checked={fields.dueSet} onChange={(event) => type({ dueSet: event.target.checked })} className="mt-1 size-4 shrink-0" data-testid="contract-dueSet" />
          <span><span className="block font-semibold leading-snug">{t("term.name")}</span><span className="block text-sm leading-snug text-muted-foreground">{t("term.text")}</span></span>
        </label>
        {fields.dueSet && (
          <div className="mt-2.5 pl-7">
            <span className="flex items-center gap-2"><Input id="contract-dueDays" value={fields.dueDays} inputMode="numeric" maxLength={4} aria-label={t("term.name")} onChange={(event) => type({ dueDays: event.target.value })} className={cn("h-11 w-20 bg-card text-center text-lg font-bold tabular-nums", tried && badDays && PROBLEM_FIELD)} data-testid="contract-dueDays" /><span className="text-sm text-muted-foreground">{t("term.days")}</span></span>
            {tried && badDays && <FieldProblem text={t("term.bad")} testId="problem-dueDays" />}
          </div>
        )}
      </div>
      <div className="grid gap-2">{!contract?.without && tick("signed")}{contract && tick("closed")}</div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" className="min-h-12 px-7 text-base font-semibold max-sm:w-full" disabled={busy} data-testid="contract-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>
        <Button type="button" variant="ghost" className="min-h-11 text-orange-800 dark:text-orange-300" onClick={onClose} data-testid="contract-cancel">{t("cancel")}</Button>
      </div>
    </form>
  )
}
