"use client"

/** The supplier's bank details, written where they are first missed: the payment. They go to the company's own card. */
import Link from "next/link"
import { useId, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { fieldClass, Labelled } from "@/components/invoices/board/kit"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { useFinanceAccess } from "@/lib/finance/hooks"
import type { PayRequisites } from "@/lib/finance/pay/store"
import { askPay, LINK, PAY_API, PayRefused, usePayWords } from "./kit"

const FIELDS = ["voen", "bankAccount", "bankName", "bankCode", "bankSwift"] as const
type Field = (typeof FIELDS)[number]

export function RequisitesForm({ companyId, card, onSaved, onClose }: { companyId: string; card: PayRequisites | null; onSaved: () => void; onClose: () => void }) {
  const words = usePayWords()
  const { t } = words
  const id = useId()
  const [form, setForm] = useState<Record<Field, string>>({ voen: card?.voen ?? "", bankAccount: card?.account ?? "", bankName: card?.bank ?? "", bankCode: card?.bankCode ?? "", bankSwift: card?.swift ?? "" })
  const [problem, setProblem] = useState<{ field: Field | null; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const label: Record<Field, string> = { voen: "VÖEN", bankAccount: "IBAN", bankName: t("requisites.bank"), bankCode: t("requisites.code"), bankSwift: "SWIFT" }
  const save = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await askPay(`${PAY_API}/requisites/${companyId}`, "PUT", form)
      toast.success(t("requisites.saved"))
      onSaved()
    } catch (error) {
      const code = error instanceof PayRefused ? error.code : null
      setProblem({ field: code === "IBAN_INVALID" ? "bankAccount" : code === "VOEN_INVALID" ? "voen" : null, text: words.refusal(error) })
    } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-3" data-testid="requisites-form">
      {FIELDS.map((field) => (
        <Labelled key={field} label={label[field]} htmlFor={`${id}-${field}`} problem={problem?.field === field ? problem.text : null}>
          <input id={`${id}-${field}`} data-testid={`requisites-${field}`} autoComplete={NO_AUTOFILL} value={form[field]} aria-invalid={problem?.field === field} onChange={(event) => { setForm({ ...form, [field]: event.target.value }); setProblem(null) }} className={fieldClass(false, problem?.field === field)} />
        </Labelled>
      ))}
      {problem && !problem.field && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{problem.text}</p>}
      <div className="flex flex-wrap gap-2"><Button className="h-11 !rounded-xl px-5" data-testid="requisites-save" disabled={busy} onClick={() => void save()}>{t("save")}</Button><Button variant="ghost" className="h-11 !rounded-xl" onClick={onClose}>{t("close")}</Button></div>
    </div>
  )
}

/** Under the lines that are known: there is nowhere to send the money yet. */
export function NoAccountYet({ companyId, payKey, onSaved }: { companyId: string | null; payKey: string; onSaved: () => void }) {
  const { t } = usePayWords()
  const { canWrite } = useFinanceAccess()
  const [open, setOpen] = useState(false)
  if (open && companyId) return <div className="mt-3"><RequisitesForm companyId={companyId} card={null} onSaved={() => { setOpen(false); onSaved() }} onClose={() => setOpen(false)} /></div>
  return (
    <p className="mt-2 text-[14px] text-muted-foreground" data-testid="requisites-missing">
      {t(companyId ? "requisites.missing" : "requisites.noCard")}{" "}
      {canWrite && (companyId ? <button type="button" className={LINK} data-testid="requisites-write" onClick={() => setOpen(true)}>{t("requisites.write")}</button> : payKey.startsWith("bill-") && <Link className={LINK} href={`/finance/pay/new?of=${payKey}`}>{t("requisites.choose")}</Link>)}
    </p>
  )
}
