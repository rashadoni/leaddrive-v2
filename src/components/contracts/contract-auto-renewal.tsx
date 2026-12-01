"use client"

/**
 * A contract's auto-renewal on its card (owner 2026-12-01, mock «Автопродление»,
 * «Давай»; rules in src/lib/clm/contract-auto-renewal.ts): the line that says
 * whether the contract renews by itself, the banner after it did, and the two
 * windows — «Не продлевать» and «turn on / change».
 *
 * The CRM tells the counterparty nothing about an objection, and the «stop»
 * window says so in its own words: the notice is the company's to send.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Hint } from "@/components/hint"
import { cardDay } from "@/lib/clm/simple-card"
import {
  AUTO_RENEW_DEFAULT_MONTHS,
  AUTO_RENEW_DEFAULT_NOTICE_DAYS,
  AUTO_RENEW_MONTH_CHOICES,
  AUTO_RENEW_NOTICE_CHOICES,
  autoRenewClosed,
  autoRenewView,
  recentlyAutoRenewed,
  termMonths,
  type AutoRenewContract,
} from "@/lib/clm/contract-auto-renewal"

export interface AutoRenewCard extends AutoRenewContract {
  id: string
  startDate?: string | Date | null
  signedAt?: string | Date | null
  /** Who pressed «Не продлевать», as the contract route names them. */
  autoRenewStoppedByName?: string | null
}

export type AutoRenewDialog = null | "stop" | "edit"

const SIGNED = ["active", "renewing"]

/** «Продлён автоматически …» — for a month after the term moved by itself. */
export function ContractAutoRenewedBanner({ contract }: { contract: AutoRenewCard }) {
  const t = useTranslations("contracts.autoRenew")
  if (!recentlyAutoRenewed(contract)) return null
  return (
    <div
      className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200"
      data-testid="contract-auto-renewed"
    >
      {t("renewedBanner", { on: cardDay(contract.autoRenewedAt) ?? "", until: cardDay(contract.endDate) ?? "", count: contract.autoRenewCount ?? 1 })}
    </div>
  )
}

/**
 * The line in «Детали»: does the contract renew by itself, until when may one
 * object, and the button for the one thing a person may do about it.
 */
export function ContractAutoRenewalBlock({
  contract,
  canWrite,
  isAdmin,
  busy,
  onOpen,
  onResume,
}: {
  contract: AutoRenewCard
  canWrite: boolean
  isAdmin: boolean
  busy: boolean
  onOpen: (dialog: "stop" | "edit") => void
  onResume: () => void
}) {
  const t = useTranslations("contracts.autoRenew")
  const view = autoRenewView(contract)
  // A contract without an end has no term to renew; a closed one's term no longer runs.
  if (!contract.endDate || autoRenewClosed(contract.status)) return null
  const signed = Boolean(contract.signedAt) || SIGNED.includes(contract.status)
  // Writing the clause down on a signed contract is an administrator's, like its other terms.
  const mayEdit = canWrite && (!signed || isAdmin)
  const end = cardDay(contract.endDate) ?? ""

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3" data-testid="contract-auto-renewal">
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <RefreshCw className="h-4 w-4 text-muted-foreground" />
          {view.state === "on" ? t("on") : t("off")}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground" data-testid="contract-auto-renewal-note">
          {view.state === "on"
            ? view.late
              ? t("onLate", { months: view.months, date: cardDay(view.deadline) ?? "", until: cardDay(view.nextEnd) ?? "" })
              : t("onNote", { months: view.months, date: cardDay(view.deadline) ?? "" })
            : view.state === "stopped"
              ? t("stoppedNote", { name: contract.autoRenewStoppedByName ?? "—", date: cardDay(view.stoppedAt) ?? "", end })
              : t("offNote", { end })}
        </p>
      </div>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {view.state === "on" && (
            <>
              {mayEdit && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onOpen("edit")} data-testid="auto-renew-edit">
                  {t("change")}
                </Button>
              )}
              <Hint text={t("stopHint")}>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen("stop")} data-testid="auto-renew-stop">
                  {t("stop")}
                </Button>
              </Hint>
            </>
          )}
          {view.state === "stopped" && (
            <Hint text={t("resumeHint")}>
              <Button size="sm" variant="outline" disabled={busy} onClick={onResume} data-testid="auto-renew-resume">
                {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                {t("resume")}
              </Button>
            </Hint>
          )}
          {view.state === "off" &&
            (mayEdit ? (
              <Hint text={t("enableHint")}>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen("edit")} data-testid="auto-renew-enable">
                  {t("enable")}
                </Button>
              </Hint>
            ) : (
              <Hint text={t("enableAdminOnly")} wrap>
                <Button size="sm" variant="outline" disabled data-testid="auto-renew-enable">
                  {t("enable")}
                </Button>
              </Hint>
            ))}
        </div>
      )}
    </div>
  )
}

/** The two windows. Each sends one request and tells the page what the contract now is. */
export function ContractAutoRenewalDialogs({
  contract,
  dialog,
  onClose,
  onDone,
}: {
  contract: AutoRenewCard
  dialog: AutoRenewDialog
  onClose: () => void
  /** `returnedToDraft` — an approved contract went back to draft with the change. */
  onDone: (outcome: { action: "stop" | "enable"; returnedToDraft: boolean }) => void
}) {
  const t = useTranslations("contracts.autoRenew")
  const view = autoRenewView(contract)
  const ownMonths = termMonths(contract.startDate ?? null, contract.endDate)
  const [months, setMonths] = useState<number>(contract.autoRenewMonths ?? ownMonths ?? AUTO_RENEW_DEFAULT_MONTHS)
  const [noticeDays, setNoticeDays] = useState<number>(contract.autoRenewNoticeDays ?? AUTO_RENEW_DEFAULT_NOTICE_DAYS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The server said the contract goes back to draft with this change; the person has now seen it. */
  const [reapproval, setReapproval] = useState(false)
  const signed = Boolean(contract.signedAt) || SIGNED.includes(contract.status)
  const end = cardDay(contract.endDate) ?? ""

  const close = () => {
    if (busy) return
    setError(null)
    setReapproval(false)
    onClose()
  }

  const send = async (action: "stop" | "enable") => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contract.id)}/auto-renewal`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(action === "enable" ? { months, noticeDays } : {}), ...(reapproval ? { confirmReapproval: true } : {}) }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        setReapproval(false)
        onDone({ action, returnedToDraft: json.data?.returnedToDraft === true })
        return
      }
      if (json?.code === "REAPPROVAL_REQUIRED") {
        setReapproval(true)
        return
      }
      const known: Record<string, string> = {
        SIGNED_EDIT_ADMIN_ONLY: t("errAdminOnly"),
        NO_END_DATE: t("errNoEnd"),
        CONTRACT_CLOSED: t("errClosed"),
        CONFLICT: t("errConflict"),
        NOT_AUTO_RENEWING: t("errConflict"),
      }
      setError(known[json?.code as string] ?? t("errFailed"))
    } catch {
      setError(t("errFailed"))
    } finally {
      setBusy(false)
    }
  }

  const monthChoices = [...new Set([...(ownMonths ? [ownMonths] : []), ...(contract.autoRenewMonths ? [contract.autoRenewMonths] : []), ...AUTO_RENEW_MONTH_CHOICES])]
  const noticeChoices = [...new Set([...(contract.autoRenewNoticeDays !== null && contract.autoRenewNoticeDays !== undefined ? [contract.autoRenewNoticeDays] : []), ...AUTO_RENEW_NOTICE_CHOICES])].sort((a, b) => a - b)

  return (
    <>
      <Dialog open={dialog === "stop"} onOpenChange={(open) => { if (!open) close() }} widthClassName="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("stopTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3 text-sm" data-testid="auto-renew-stop-window">
            <p>{t("stopBody", { end })}</p>
            {signed && view.state === "on" && (
              <p className={view.late ? "rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" : "text-muted-foreground"} data-testid="auto-renew-stop-note">
                {view.late ? t("stopLate", { date: cardDay(view.deadline) ?? "" }) : t("stopNotice", { date: cardDay(view.deadline) ?? "" })}
              </p>
            )}
            {reapproval && <p className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">{t("reapproval")}</p>}
            {error && <p className="text-destructive">{error}</p>}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button onClick={() => send("stop")} disabled={busy} data-testid="auto-renew-stop-confirm">
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {reapproval ? t("confirmReapproval") : t("stop")}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={dialog === "edit"} onOpenChange={(open) => { if (!open) close() }} widthClassName="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("editTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3 text-sm" data-testid="auto-renew-edit-window">
            <div>
              <Label htmlFor="auto-renew-months">{t("months")}</Label>
              <Select id="auto-renew-months" value={String(months)} onChange={(e) => setMonths(Number(e.target.value))}>
                {monthChoices.map((value) => (
                  <option key={value} value={value}>
                    {value === ownMonths ? t("sameTerm", { months: value }) : t("monthsOption", { months: value })}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="auto-renew-notice">{t("notice")}</Label>
              <Select id="auto-renew-notice" value={String(noticeDays)} onChange={(e) => setNoticeDays(Number(e.target.value))}>
                {noticeChoices.map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? t("noticeLastDay") : t("noticeOption", { days: value })}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-muted-foreground">{signed ? t("editSignedNote") : t("editNote")}</p>
            {reapproval && <p className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">{t("reapproval")}</p>}
            {error && <p className="text-destructive">{error}</p>}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button onClick={() => send("enable")} disabled={busy} data-testid="auto-renew-edit-confirm">
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {reapproval ? t("confirmReapproval") : t("save")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  )
}
