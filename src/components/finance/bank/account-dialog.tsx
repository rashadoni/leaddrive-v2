"use client"

/** Our account in the bank: what it is called, which bank, its number and currency. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { FieldProblem } from "@/components/contracts/field-problem"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCreateBankAccount, useUpdateBankAccount } from "@/lib/finance/hooks"
import type { BankAccount } from "@/lib/finance/types"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { useBankWords } from "./kit"

export function BankAccountDialog({ account, onClose, onSaved }: { account?: BankAccount; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useTranslations("finance.ba")
  const { refusal } = useBankWords()
  const create = useCreateBankAccount()
  const update = useUpdateBankAccount()
  // A new account starts in the organisation's currency, not the browser's "USD".
  const { currency, setCurrency, orgCurrency } = useCurrencyField(account?.currency)
  const [form, setForm] = useState({
    accountName: account?.accountName ?? "", accountNumber: account?.accountNumber ?? "", bankName: account?.bankName ?? "", bankCode: account?.bankCode ?? "", swiftCode: account?.swiftCode ?? "", isDefault: account?.isDefault ?? false,
  })
  const [problem, setProblem] = useState<string | null>(null)
  const busy = create.isPending || update.isPending

  const save = async () => {
    if (!form.accountName.trim() || !form.bankName.trim()) return setProblem(t("need"))
    setProblem(null)
    const input = {
      accountName: form.accountName.trim(), bankName: form.bankName.trim(), accountNumber: form.accountNumber.trim() || undefined, bankCode: form.bankCode.trim() || undefined, swiftCode: form.swiftCode.trim() || undefined, currency, isDefault: form.isDefault,
    }
    try {
      const saved = account ? await update.mutateAsync({ id: account.id, ...input }) : await create.mutateAsync(input)
      onSaved(saved.id)
    } catch (error) { setProblem(refusal(error)) }
  }
  const field = (key: "accountName" | "bankName" | "accountNumber" | "bankCode" | "swiftCode", label: string, placeholder: string) => (
    <div className="grid gap-1.5"><Label htmlFor={`account-${key}`}>{label}</Label><Input id={`account-${key}`} value={form[key]} placeholder={placeholder} onChange={(event) => setForm({ ...form, [key]: event.target.value })} /></div>
  )

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }} widthClassName="sm:max-w-md">
      <DialogHeader><DialogTitle>{t(account ? "editTitle" : "newAccount")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="grid gap-3.5" data-testid="account-form">
          {field("accountName", t("accountName"), t("accountNamePlaceholder"))}
          {field("bankName", t("bankName"), t("bankNamePlaceholder"))}
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_110px]">
            {field("accountNumber", t("accountNumber"), "AZ…")}
            <div className="grid gap-1.5"><Label htmlFor="account-currency">{t("currency")}</Label><Input id="account-currency" value={currency} placeholder={orgCurrency ?? undefined} onChange={(event) => setCurrency(event.target.value)} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">{field("bankCode", t("bankCode"), "505037")}{field("swiftCode", t("swift"), "AIIBAZ2X")}</div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5"><input type="checkbox" className="h-5 w-5" checked={form.isDefault} onChange={(event) => setForm({ ...form, isDefault: event.target.checked })} />{t("isDefault")}</label>
          {problem && <FieldProblem text={problem} testId="account-refused" />}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>{t("cancel")}</Button>
        <Button onClick={() => void save()} disabled={busy} data-testid="account-save">{t(busy ? "saving" : "save")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
