"use client"

/** A company nobody has written anything about: three questions, each saved as it is answered, and the sheet fills in. */
import { useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { cn } from "@/lib/utils"
import { ASK, NOTE, TEXT_LINK, useSettingsWords } from "./kit"
import type { FactChange, InvoiceFacts } from "./model"
import { BankFields, fromTax, VatChoice, VoenField, type TaxCard } from "./questions"
import { fieldClass, Labelled } from "@/components/invoices/board/kit"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

const STEPS = ["voen", "bank", "vat"] as const

export function FirstQuestions({ facts, data, onChange, onSave, onAll, step, onStep }: {
  facts: InvoiceFacts; data: FinanceSettingsData; onChange: (change: FactChange) => void
  /** Saves what is written so far; false — it was refused, and the refusal is said. */
  onSave: () => Promise<boolean>
  onAll: () => void
  step: number; onStep: (step: number) => void
}) {
  const { t } = useSettingsWords()
  const [card, setCard] = useState<TaxCard | null>(null)
  const [byHand, setByHand] = useState(false)
  const [busy, setBusy] = useState(false)
  // Pressed too early: the panel says what is missing instead of a grey button that says nothing.
  const [early, setEarly] = useState(false)
  const bar = <div aria-hidden className="flex gap-1.5">{STEPS.map((one, index) => <i key={one} className={cn("h-1.5 flex-1 rounded-full", index < step ? "bg-emerald-700 dark:bg-emerald-500" : "bg-muted")} />)}</div>
  if (step >= STEPS.length) return (
    <div className={ASK} data-testid="first-ready">{bar}
      <h3 className="text-[22px] font-bold leading-tight tracking-tight">{t("first.ready")}</h3>
      <p className="text-muted-foreground">{t("first.readyText")}</p>
      <Button asChild data-crm-accent="" className="h-12 justify-self-start !rounded-xl px-5 text-[15px]"><Link href="/invoices/create" data-testid="first-write">{t("first.write")}</Link></Button>
      <button type="button" className={cn(TEXT_LINK, "justify-self-start")} data-testid="first-all" onClick={onAll}>{t("first.all")}</button>
    </div>
  )
  const id = STEPS[step]
  const ready = id === "voen" ? !!facts.companyName.trim() && facts.companyVoen.replace(/\D/g, "").length === 10 : id === "bank" ? !!facts.bankAccount.trim() && !!facts.bankName.trim() : facts.payer !== null
  const next = async () => {
    if (!ready) {
      setEarly(true)
      const empty = id === "voen" ? (facts.companyVoen.replace(/\D/g, "").length === 10 ? "companyName" : "companyVoen") : id === "bank" ? (facts.bankAccount.trim() ? "bankName" : "bankAccount") : null
      return void (empty && document.getElementById(`fact-${empty}`)?.focus())
    }
    setEarly(false)
    setBusy(true)
    const saved = await onSave()
    setBusy(false)
    if (!saved) return
    if (id === "vat") toast.success(t("done"))
    onStep(step + 1)
  }
  const found = (one: TaxCard) => { onChange(fromTax(one, facts)); setCard(one); setByHand(!one.name) }
  return (
    <div className={ASK} data-testid={`first-${id}`}>
      <p className="text-[14px] text-muted-foreground">{t("first.step", { step: step + 1, total: STEPS.length })}</p>
      {bar}
      <h3 className="text-[19px] font-bold leading-snug tracking-tight">{t(`first.${id}`)}</h3>
      {id === "voen" && <>
        <VoenField facts={facts} onChange={(change) => { setCard(null); onChange(change) }} button={t("first.find")} onFound={found} />
        {card ? <p className={NOTE} role="status">{t("first.taxSays", { company: [card.name, card.address].filter(Boolean).join(", ") })}</p> : !byHand && <p className={NOTE}>{t("first.taxGives")}</p>}
        {(byHand || (!card && facts.companyVoen.replace(/\D/g, "").length === 10)) && (["companyName", "companyAddress"] as const).map((name) => (
          <Labelled key={name} label={t(name === "companyName" ? "company.name" : "company.address")} htmlFor={`fact-${name}`}><input id={`fact-${name}`} data-testid={`fact-${name}`} className={fieldClass()} value={facts[name]} autoComplete={NO_AUTOFILL} onChange={(event) => onChange({ [name]: event.target.value })} /></Labelled>
        ))}
      </>}
      {id === "bank" && <BankFields facts={facts} onChange={onChange} short />}
      {id === "vat" && <>
        <VatChoice facts={facts} data={data} onChange={onChange} />
        <p className={NOTE}>{card?.vatPayer != null && `${t(card.vatPayer ? "first.vatPays" : "first.vatPaysNot")} `}{t("first.look")}</p>
      </>}
      {early && !ready && <p role="alert" data-testid="first-need" className="text-[14.5px] font-medium text-red-700 dark:text-red-400">{t(`first.need_${id}`)}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button data-crm-accent="" className="h-12 !rounded-xl px-5 text-[15px]" disabled={busy} data-testid="first-next" onClick={() => void next()}>{busy && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t(step === STEPS.length - 1 ? "first.end" : "first.next")}</Button>
        {step > 0 && <Button variant="ghost" className="h-12 !rounded-xl px-4 text-[15px]" disabled={busy} data-testid="first-back" onClick={() => onStep(step - 1)}>{t("first.back")}</Button>}
      </div>
      <button type="button" className={cn(TEXT_LINK, "justify-self-start text-muted-foreground dark:text-muted-foreground")} data-testid="first-skip" onClick={onAll}>{t("first.skip")}</button>
    </div>
  )
}
