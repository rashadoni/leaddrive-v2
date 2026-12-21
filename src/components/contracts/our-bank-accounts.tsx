"use client"

/**
 * «Другие счета компании» on «Наши реквизиты» (owner 2026-12-20, «сделай» on «несколько банковских счетов в договорах»).
 * The main account is the card above it; these are the others — in dollars, in another bank — which «Новый договор»
 * offers in «Наш банковский счёт». The same accounts «Финансы» keep (`BankAccount`), so a company with both modules has
 * one list. An account is saved on its own button, not with the page: it is a row of its own, not a setting.
 *
 * Rules: src/lib/clm/our-bank-accounts.ts; routes: src/app/api/v1/contracts/requisites/banks.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Landmark, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import {
  emptyOurBankAccount,
  ourBankAccountProblem,
  type OurBankAccountField,
  type OurBankAccountInput,
  type OurBankAccountProblem,
} from "@/lib/clm/our-bank-accounts"

interface Account {
  id: string
  bankName: string
  bankCode: string | null
  swiftCode: string | null
  accountNumber: string | null
  corrAccount: string | null
  bankVoen: string | null
  currency: string
}

const FIELDS: ReadonlyArray<{ key: OurBankAccountField; wide?: boolean; placeholder?: string }> = [
  { key: "bankName", wide: true, placeholder: "… Bank ASC" },
  { key: "accountNumber", wide: true, placeholder: "AZ00 XXXX 0000 0000 0000 0000 0000" },
  { key: "currency", placeholder: "USD" },
  { key: "swiftCode", placeholder: "XXXXAZ22" },
  { key: "bankCode" },
  { key: "corrAccount" },
  { key: "bankVoen" },
]

const LABEL: Record<OurBankAccountField, string> = {
  bankName: "bankName",
  accountNumber: "bankAccount",
  currency: "accountCurrency",
  swiftCode: "bankSwift",
  bankCode: "bankCode",
  corrAccount: "bankCorrAccount",
  bankVoen: "bankVoen",
}

const inputOf = (a: Account): OurBankAccountInput => ({
  bankName: a.bankName,
  bankCode: a.bankCode ?? "",
  swiftCode: a.swiftCode ?? "",
  accountNumber: a.accountNumber ?? "",
  corrAccount: a.corrAccount ?? "",
  bankVoen: a.bankVoen ?? "",
  currency: a.currency,
})

export function OurBankAccounts({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("ourRequisites")
  const tc = useTranslations("common")
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [currency, setCurrency] = useState("AZN")
  const [max, setMax] = useState(10)
  /** The account open for editing: "new", an id, or nothing. */
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<OurBankAccountInput>(emptyOurBankAccount())
  const [problem, setProblem] = useState<{ field: OurBankAccountField; problem: OurBankAccountProblem | "taken" } | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetch("/api/v1/contracts/requisites/banks")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (!alive) return
        setAccounts(json.data.accounts)
        setCurrency(json.data.currency || "AZN")
        setMax(json.data.max || 10)
      })
      .catch(() => alive && setLoadError(true))
    return () => {
      alive = false
    }
  }, [])

  const open = (id: string | null) => {
    setProblem(null)
    setRemoving(null)
    setEditing(id)
    const account = accounts?.find((a) => a.id === id)
    setDraft(account ? inputOf(account) : emptyOurBankAccount(currency))
  }

  const problemText = (p: NonNullable<typeof problem>) => t(`accountProblem_${p.problem}`)

  const save = async () => {
    const local = ourBankAccountProblem(draft)
    if (local) return setProblem(local)
    setBusy(true)
    try {
      const isNew = editing === "new"
      const res = await fetch(isNew ? "/api/v1/contracts/requisites/banks" : `/api/v1/contracts/requisites/banks/${editing}`, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (json.code === "ACCOUNT_EXISTS") return setProblem({ field: "accountNumber", problem: "taken" })
        if (json.code === "ACCOUNT_INVALID" && json.field) return setProblem({ field: json.field, problem: json.problem })
        throw new Error(json.code === "TOO_MANY" ? t("accountsTooMany", { max }) : res.status === 403 ? t("adminOnly") : tc("failedToSave"))
      }
      const saved = json.data as Account
      setAccounts((prev) => (isNew ? [...(prev ?? []), saved] : (prev ?? []).map((a) => (a.id === saved.id ? saved : a))))
      setEditing(null)
      toast.success(t(isNew ? "accountAdded" : "accountSaved"))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("failedToSave"))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/contracts/requisites/banks/${id}`, { method: "DELETE" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.code === "USED_BY_FINANCE" ? t("accountUsedByFinance") : res.status === 403 ? t("adminOnly") : tc("failedToSave"))
      setAccounts((prev) => (prev ?? []).filter((a) => a.id !== id))
      setRemoving(null)
      toast.success(t("accountRemoved"))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("failedToSave"))
    } finally {
      setBusy(false)
    }
  }

  const form = (
    <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4" data-testid="bank-account-form">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FIELDS.map(({ key, wide, placeholder }) => (
          <div key={key} className={cn("min-w-0 space-y-1.5", wide && "sm:col-span-2")}>
            <Label htmlFor={`bank-account-${key}`}>
              {t(LABEL[key])}
              {(key === "bankName" || key === "accountNumber") && <span className="ml-0.5 text-red-600">*</span>}
            </Label>
            <Input
              autoComplete={NO_AUTOFILL}
              id={`bank-account-${key}`}
              value={draft[key]}
              placeholder={placeholder}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, [key]: e.target.value }))
                if (problem?.field === key) setProblem(null)
              }}
              aria-invalid={problem?.field === key || undefined}
              className={cn(problem?.field === key && "border-red-500 focus-visible:ring-red-500")}
              data-testid={`bank-account-${key}`}
            />
            {problem?.field === key && (
              <p className="text-xs text-red-600" data-testid="bank-account-problem">
                {problemText(problem)}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => setEditing(null)} disabled={busy}>
          {tc("cancel")}
        </Button>
        <Button type="button" onClick={save} disabled={busy} data-testid="bank-account-save">
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {t(editing === "new" ? "accountAdd" : "accountSave")}
        </Button>
      </div>
    </div>
  )

  const list = accounts ?? []
  return (
    <section className="min-w-0 rounded-xl border bg-card p-5" data-testid="requisites-other-banks">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Landmark className="h-4 w-4" />
            </span>
            {t("otherAccounts")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("otherAccountsHint")}</p>
        </div>
        {canEdit && accounts && editing === null && list.length < max && (
          <Button type="button" variant="outline" onClick={() => open("new")} data-testid="bank-account-new">
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("accountAddButton")}
          </Button>
        )}
      </div>

      {loadError ? (
        <p className="text-sm text-muted-foreground">{t("accountsLoadError")}</p>
      ) : !accounts ? (
        <p className="flex items-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {tc("loading")}
        </p>
      ) : (
        <div className="space-y-2">
          {list.length === 0 && editing !== "new" && (
            <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground" data-testid="bank-accounts-empty">
              {t("otherAccountsEmpty")}
            </p>
          )}
          {list.map((account) =>
            editing === account.id ? (
              <div key={account.id}>{form}</div>
            ) : (
              <div key={account.id} className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3" data-testid="bank-account-row">
                <div className="min-w-0 flex-1">
                  <b className="block truncate text-sm">
                    {account.bankName} <span className="ml-1 rounded bg-muted px-1.5 text-xs font-semibold text-muted-foreground">{account.currency}</span>
                  </b>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{account.accountNumber}</span>
                </div>
                {canEdit && removing !== account.id && (
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => open(account.id)} disabled={editing !== null || busy}>
                      <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />
                      {t("accountEdit")}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setRemoving(account.id)} disabled={editing !== null || busy}>
                      <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden />
                      {t("accountRemove")}
                    </Button>
                  </div>
                )}
                {removing === account.id && (
                  <div className="flex w-full flex-wrap items-center justify-end gap-2 text-sm" data-testid="bank-account-remove-ask">
                    <span className="mr-auto text-muted-foreground">{t("accountRemoveAsk")}</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => setRemoving(null)} disabled={busy}>
                      {tc("cancel")}
                    </Button>
                    <Button type="button" size="sm" variant="destructive-outline" onClick={() => remove(account.id)} disabled={busy} data-testid="bank-account-remove-yes">
                      {t("accountRemoveYes")}
                    </Button>
                  </div>
                )}
              </div>
            ),
          )}
          {editing === "new" && form}
        </div>
      )}
    </section>
  )
}
