"use client"

/** «Настройка печати» of an organization (ERP card 008): who signs its printed forms, with a history by date. */
import { useState, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { History, Loader2, Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { SIGNER_ROLES, signerOn, type Signer, type SignerInput, type SignerRole } from "@/lib/erp/legal-entity"
import { formatDate } from "@/lib/format-date"

/** Offered for a first entry: the forms are printed in Azerbaijani, whatever language the screen is in. */
const POSITION: Record<SignerRole, string> = { director: "Direktor", chief_accountant: "Baş mühasib", cashier: "Kassir" }

/** The reader's own calendar day. */
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

export function LegalEntitySigners({ legalEntityId, initial, mayWrite }: { legalEntityId: string; initial: Signer[]; mayWrite: boolean }) {
  const t = useTranslations("accountingSettings.signers")
  const locale = useLocale()
  const problemText = useErpProblem()
  const [signers, setSigners] = useState(initial)
  const [editing, setEditing] = useState<SignerInput | null>(null)
  const [history, setHistory] = useState<SignerRole | null>(null)
  const [busy, setBusy] = useState(false)
  const day = (value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })

  const send = async (path: string, init: { method: string; body?: unknown }) => {
    setBusy(true)
    try {
      const data = await erpRequest<{ signers: Signer[] }>(`/legal-entities/${legalEntityId}/signers${path}`, init)
      setSigners(data.signers)
      return true
    } catch (error) {
      toast.error(problemText(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (editing?.validFrom && await send("", { method: "POST", body: editing })) {
      setEditing(null)
      toast.success(t("saved"))
    }
  }
  const edit = (role: SignerRole) => {
    const own = signers.filter((entry) => entry.role === role)
    const current = signerOn(signers, role, today())
    setHistory(null)
    setEditing({
      role,
      fullName: current?.fullName ?? "",
      position: current?.position ?? POSITION[role],
      // The first entry covers the year being kept; a later one starts from the day of the change.
      validFrom: own.length === 0 ? `${today().slice(0, 4)}-01-01` : today(),
    })
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">{t("text")}</p>
      <ul className="divide-y rounded-lg border">
        {SIGNER_ROLES.map((role) => {
          const own = signers.filter((entry) => entry.role === role)
          const current = signerOn(signers, role, today())
          return (
            <li key={role} className="p-4" data-testid={`erp-signer-${role}`}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 grow basis-56">
                  <p className="text-sm text-muted-foreground">{t(`roles.${role}` as never)}</p>
                  <p className="font-semibold">{current?.fullName ?? t("nobody")}</p>
                  {current && <p className="text-sm text-muted-foreground">{[current.position, t("since", { date: day(current.validFrom) })].filter(Boolean).join(" · ")}</p>}
                </div>
                {own.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" aria-expanded={history === role} onClick={() => setHistory(history === role ? null : role)}>
                    <History className="mr-1.5 size-4" aria-hidden />{t("history")}
                  </Button>
                )}
                {mayWrite && editing?.role !== role && (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => edit(role)}>
                    <Pencil className="mr-1.5 size-4" aria-hidden />{own.length > 0 ? t("change") : t("set")}
                  </Button>
                )}
              </div>
              {editing?.role === role && (
                <form onSubmit={save} className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`erp-signer-name-${role}`}>{t("fullName")}</Label>
                    <Input id={`erp-signer-name-${role}`} autoComplete={NO_AUTOFILL} maxLength={200} value={editing.fullName} onChange={(event) => setEditing({ ...editing, fullName: event.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`erp-signer-position-${role}`}>{t("position")}</Label>
                    <Input id={`erp-signer-position-${role}`} autoComplete={NO_AUTOFILL} maxLength={200} value={editing.position} onChange={(event) => setEditing({ ...editing, position: event.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`erp-signer-from-${role}`}>{t("validFrom")}</Label>
                    <Input id={`erp-signer-from-${role}`} autoComplete={NO_AUTOFILL} type="date" required min="1990-01-01" max="2099-12-31" value={editing.validFrom} onChange={(event) => setEditing({ ...editing, validFrom: event.target.value })} />
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground sm:col-span-3">{t("hint")}</p>
                  <div className="flex flex-wrap gap-2 sm:col-span-3">
                    <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t("save")}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>{t("cancel")}</Button>
                  </div>
                </form>
              )}
              {history === role && own.length > 0 && (
                <ul className="mt-3 divide-y border-t text-sm" data-testid={`erp-signer-history-${role}`}>
                  {own.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                      <span className="w-28 text-muted-foreground">{t("since", { date: day(entry.validFrom) })}</span>
                      <span className="min-w-0 grow">{entry.fullName ? [entry.fullName, entry.position].filter(Boolean).join(", ") : t("nobody")}</span>
                      {mayWrite && (
                        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void send(`/${encodeURIComponent(entry.id)}`, { method: "DELETE" })}>
                          <Trash2 className="mr-1.5 size-4" aria-hidden />{t("remove")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
