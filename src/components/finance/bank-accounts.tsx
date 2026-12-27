"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { useBankAccounts, useCreateBankAccount, useUpdateBankAccount, useDeleteBankAccount, useFinanceAccess } from "@/lib/finance/hooks"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Plus, Trash2, Edit2, Building2, Star } from "lucide-react"
import type { BankAccount, CreateBankAccountInput } from "@/lib/finance/types"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { FieldProblem } from "@/components/contracts/field-problem"
import { usePayRefusal } from "./pay-refusal"

export function BankAccountsManager() {
  const t = useTranslations("finance.ba")
  const { data: accounts, isLoading } = useBankAccounts()
  const createAccount = useCreateBankAccount()
  const updateAccount = useUpdateBankAccount()
  const deleteAccount = useDeleteBankAccount()
  const { canWrite, canDelete } = useFinanceAccess()
  const [showCreate, setShowCreate] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<BankAccount | null>(null)
  const refusal = usePayRefusal()
  const refused = { onError: (error: unknown) => { toast.error(refusal(error)) } }

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">{t("loading")}</div>

  const editingAccount = editId ? accounts?.find((a: BankAccount) => a.id === editId) : null

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">{t("title")}</h3>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
        </div>
        {canWrite && (
          <Button size="sm" onClick={() => setShowCreate(true)}>
            <Plus className="w-4 h-4 mr-1" /> {t("addAccount")}
          </Button>
        )}
      </div>

      {accounts && accounts.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {accounts.map((acc: BankAccount) => (
            <Card key={acc.id} className={`relative ${!acc.isActive ? "opacity-60" : ""}`}>
              {acc.isDefault && (
                <div className="absolute top-0 left-0 right-0 h-[3px] rounded-t-xl bg-amber-500" />
              )}
              <CardContent className="pt-5 space-y-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-blue-600" />
                    <div>
                      <p className="font-semibold">{acc.accountName}</p>
                      <p className="text-xs text-muted-foreground">{acc.bankName}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {acc.isDefault && (
                      <Badge variant="secondary" className="text-[10px] bg-amber-100 text-amber-700">
                        <Star className="w-3 h-3 mr-0.5" /> {t("isDefault")}
                      </Badge>
                    )}
                    {!acc.isActive && (
                      <Badge variant="secondary" className="text-[10px]">{t("inactive")}</Badge>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-sm">
                  {acc.accountNumber && (
                    <div>
                      <p className="text-xs text-muted-foreground">{t("accountNumber")}</p>
                      <p className="font-mono text-xs">{acc.accountNumber}</p>
                    </div>
                  )}
                  {acc.bankCode && (
                    <div>
                      <p className="text-xs text-muted-foreground">{t("bankCode")}</p>
                      <p className="font-mono text-xs">{acc.bankCode}</p>
                    </div>
                  )}
                  {acc.swiftCode && (
                    <div>
                      <p className="text-xs text-muted-foreground">{t("swift")}</p>
                      <p className="font-mono text-xs">{acc.swiftCode}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-muted-foreground">{t("currency")}</p>
                    <p className="text-xs font-medium">{acc.currency}</p>
                  </div>
                </div>

                {(canWrite || canDelete) && (
                  <div className="flex flex-wrap gap-1 pt-1 border-t">
                    {canWrite && !acc.isDefault && acc.isActive && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => updateAccount.mutate({ id: acc.id, isDefault: true }, refused)}>
                        <Star className="w-3 h-3 mr-1" /> {t("setDefault")}
                      </Button>
                    )}
                    {canWrite && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditId(acc.id)}>
                        <Edit2 className="w-3 h-3 mr-1" /> {t("edit")}
                      </Button>
                    )}
                    {canWrite && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => updateAccount.mutate({ id: acc.id, isActive: !acc.isActive }, refused)} data-testid="account-close">
                        {t(acc.isActive ? "closeAccount" : "reopenAccount")}
                      </Button>
                    )}
                    {canDelete && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-red-500" onClick={() => setRemoving(acc)} data-testid="account-delete">
                        <Trash2 className="w-3 h-3 mr-1" /> {t("deleteAccount")}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Building2 className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">{t("empty")}</p>
          </CardContent>
        </Card>
      )}

      {/* Drawn anew each time: the next account does not start from what was typed for the last one. */}
      {showCreate && (
        <BankAccountDialog
          open
          onClose={() => { setShowCreate(false); createAccount.reset() }}
          onSave={(input) => createAccount.mutate(input, { onSuccess: () => setShowCreate(false) })}
          isPending={createAccount.isPending}
          isEdit={false}
          problem={createAccount.isError ? refusal(createAccount.error) : null}
        />
      )}

      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(open) => { if (!open) setRemoving(null) }}
          title={t("deleteTitle")}
          description={t("deleteText", { name: removing.accountName })}
          confirmLabel={t("deleteAccount")}
          onConfirm={async () => {
            try { await deleteAccount.mutateAsync(removing.id) } catch (error) { throw new Error(refusal(error)) }
          }}
        />
      )}

      {editingAccount && (
        <BankAccountDialog
          open={!!editId}
          onClose={() => { setEditId(null); updateAccount.reset() }}
          problem={updateAccount.isError ? refusal(updateAccount.error) : null}
          onSave={(input) => updateAccount.mutate({ id: editId!, ...input }, { onSuccess: () => setEditId(null) })}
          isPending={updateAccount.isPending}
          isEdit={true}
          initial={editingAccount}
        />
      )}
    </div>
  )
}

function BankAccountDialog({ open, onClose, onSave, isPending, isEdit, initial, problem }: {
  open: boolean; onClose: () => void
  onSave: (input: CreateBankAccountInput) => void
  isPending: boolean; isEdit: boolean
  initial?: BankAccount
  /** Why the server did not take it: what was typed stays. */
  problem: string | null
}) {
  const t = useTranslations("finance.ba")
  // A new account starts in the organisation's currency, not the browser's "USD".
  const { currency, setCurrency, orgCurrency } = useCurrencyField(initial?.currency)
  const [form, setForm] = useState({
    accountName: initial?.accountName || "",
    accountNumber: initial?.accountNumber || "",
    bankName: initial?.bankName || "",
    bankCode: initial?.bankCode || "",
    swiftCode: initial?.swiftCode || "",
    isDefault: initial?.isDefault || false,
  })

  const handleSubmit = () => {
    if (!form.accountName || !form.bankName) return
    onSave({
      accountName: form.accountName,
      bankName: form.bankName,
      accountNumber: form.accountNumber || undefined,
      bankCode: form.bankCode || undefined,
      swiftCode: form.swiftCode || undefined,
      currency,
      isDefault: form.isDefault,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onClose} widthClassName="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{isEdit ? t("editTitle") : t("newAccount")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="grid gap-3">
          <div>
            <Label className="text-xs">{t("accountName")} *</Label>
            <Input value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} placeholder={t("accountNamePlaceholder")} />
          </div>
          <div>
            <Label className="text-xs">{t("bankName")} *</Label>
            <Input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} placeholder={t("bankNamePlaceholder")} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">{t("accountNumber")}</Label>
              <Input value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} placeholder="AZ..." className="font-mono" />
            </div>
            <div>
              <Label className="text-xs">{t("bankCode")}</Label>
              <Input value={form.bankCode} onChange={(e) => setForm({ ...form, bankCode: e.target.value })} placeholder="505037" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">{t("swift")}</Label>
              <Input value={form.swiftCode} onChange={(e) => setForm({ ...form, swiftCode: e.target.value })} placeholder="AIIBAZ2X" />
            </div>
            <div>
              <Label className="text-xs">{t("currency")}</Label>
              <Input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder={orgCurrency ?? undefined} />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} className="rounded border-input" />
            <span className="text-sm">{t("isDefault")}</span>
          </label>
          {problem && <FieldProblem text={problem} testId="account-refused" />}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={handleSubmit} disabled={isPending || !form.accountName || !form.bankName}>
          {isPending ? t("saving") : t("save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
