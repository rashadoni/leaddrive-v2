"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { OFFICE_EMPLOYEE_CRM_ROLE, type AttendanceEmployeeDetail } from "@/lib/mtm/attendance-employee-contract"

const ERRORS: Record<string, string> = { MTM_ATTENDANCE_EMPLOYEE_CRM_USER: "removeCrmUser" }

/**
 * Personnel → employee page → delete (owner, 2026-10-16: «где удаление сотрудников»), by his rule for MTM agents: only
 * someone with no work history is deleted. Who has one leaves by an order (owner 2026-12-24, attendance-employee-exit.tsx):
 * the server says there is history, and this section leads there. The marks stay for the timesheet.
 */
export function MtmAttendanceEmployeeRemove({ detail, back, onExit }: { detail: AttendanceEmployeeDetail; back: string; onExit: () => void }) {
  const p = useTranslations("personnel"), router = useRouter()
  const employee = detail.employee
  const [step, setStep] = useState<"idle" | "confirm" | "history">("idle")
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  // Someone Personnel did not add (an administrator, a sales manager) is deleted in Settings → Users.
  const crmUser = Boolean(employee.crmRole) && employee.crmRole !== OFFICE_EMPLOYEE_CRM_ROLE
  const dismissed = employee.status !== "ACTIVE"

  async function remove() {
    setBusy(true); setError(null)
    try {
      const response = await fetch(`/api/v1/mtm/attendance/employees/${encodeURIComponent(employee.id)}/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "DELETE" }) })
      const result = await response.json().catch(() => null)
      if (response.ok && result?.success === true) { router.push(back); return }
      if (result?.code === "MTM_ATTENDANCE_EMPLOYEE_HAS_HISTORY") setStep("history")
      else setError(ERRORS[result?.code] ?? "removeFailed")
    } catch { setError("removeFailed") }
    finally { setBusy(false) }
  }
  const toExit = <Button type="button" className="min-h-11 rounded-full px-5" onClick={onExit} data-testid="attendance-employee-to-exit">{p("removeToExit")}</Button>

  return <section className="space-y-3" data-testid="attendance-employee-remove">
    {crmUser ? <><p className="max-w-3xl text-sm text-muted-foreground" data-testid="attendance-employee-remove-crm">{p("removeCrmUser")}</p>{dismissed ? null : toExit}</>
      : dismissed ? <p className="max-w-3xl text-sm text-muted-foreground">{p("removeDismissedAlready")}</p>
      : step === "idle" ? <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-3xl flex-[1_1_18rem] text-sm text-muted-foreground">{p("removeHint")}</p>
        <Button type="button" variant="outline" className="min-h-11 rounded-full text-rose-700 dark:text-rose-300" onClick={() => { setStep("confirm"); setError(null) }}>{p("removeButton")}</Button></div>
      : step === "confirm" ? <div className="space-y-3 rounded-xl border border-l-4 border-border border-l-rose-500 bg-card text-foreground dark:border-l-rose-500 p-4" role="alertdialog" aria-label={p("removeConfirm", { name: employee.name })}>
        <p className="text-sm font-medium">{p("removeConfirm", { name: employee.name })}</p>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="destructive" className="min-h-11 rounded-full" disabled={busy} onClick={() => void remove()}>{p(busy ? "removeBusy" : "removeConfirmButton")}</Button>
          <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} onClick={() => setStep("idle")}>{p("cancel")}</Button></div></div>
      : <div className="space-y-3 rounded-xl border border-l-4 border-border border-l-amber-500 bg-card p-4 text-foreground dark:border-l-amber-500" data-testid="attendance-employee-has-history"><p className="text-sm">{p("removeHasHistory", { name: employee.name })}</p>{toExit}</div>}
    {error ? <p role="alert" className="text-sm text-destructive">{p(error)}</p> : null}
  </section>
}
