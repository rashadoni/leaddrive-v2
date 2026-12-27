"use client"

/** One line over the list: from which sum somebody must agree. An administrator changes it right here. */
import { useState } from "react"
import { toast } from "sonner"
import { Choice } from "@/components/invoices/board/kit"
import { PAY_APPROVAL_STEPS, type PayApproval } from "@/lib/finance/pay/board"
import { askPay, LINK, PAY_API, usePayWords } from "./kit"

export function RuleStrip({ rule, currency, mayRule, onSaved }: { rule: PayApproval; currency: string; mayRule: boolean; onSaved: () => void }) {
  const words = usePayWords()
  const { t, money } = words
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const round = (sum: number) => money(sum, currency).replace(/[.,]00(?=\u00a0)/, "")
  const strong = (text: React.ReactNode) => <b className="font-semibold text-foreground">{text}</b>
  const steps = PAY_APPROVAL_STEPS.includes(rule) ? PAY_APPROVAL_STEPS : [...PAY_APPROVAL_STEPS.slice(0, -1), rule, 0]
  const idOf = (step: PayApproval) => (step === null ? "none" : String(step))
  const save = async (step: PayApproval) => {
    setBusy(true)
    try { await askPay(`${PAY_API}/rule`, "PUT", { from: step }); toast.success(t("rule.saved")); setOpen(false); onSaved() } catch (error) { toast.error(words.refusal(error)) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-1 text-[14.5px] text-muted-foreground" data-testid="pay-rule">
      <span>{rule === null ? t.rich("rule.none", { b: strong }) : rule === 0 ? t.rich("rule.every", { b: strong }) : t.rich("rule.from", { sum: round(rule), b: strong })}</span>
      {mayRule && <button type="button" className={LINK} aria-expanded={open} data-testid="rule-change" onClick={() => setOpen(!open)}>{t(open ? "close" : "rule.change")}</button>}
      {open && (
        <div className="basis-full" aria-busy={busy}>
          <Choice label={t("rule.name")} value={idOf(rule)} onChange={(id) => { if (!busy) void save(id === "none" ? null : Number(id)) }} options={steps.map((step) => ({ id: idOf(step), label: step === null ? t("rule.pickNone") : step === 0 ? t("rule.pickEvery") : t("rule.pickFrom", { sum: round(step) }) }))} />
        </div>
      )}
    </div>
  )
}
