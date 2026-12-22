"use client"

/** «История изменений» of a setting (ERP card 010): from which month each record applies, and «Создать» — a record from a new month. */
import { useState, type FormEvent, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { MonthField, useMonthName } from "@/components/erp/month-field"
import { useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Month, SettingsRecord } from "@/lib/erp/accounting-settings"

export function SettingsHistory<T extends SettingsRecord>({ title, organization, records, columns, mayWrite, onStart, onCreate, onClose, children }: {
  title: string
  organization: string
  /** The latest first. */
  records: readonly T[]
  columns: readonly { name: string; value: (record: T) => ReactNode }[]
  mayWrite: boolean
  /** «Создать» was pressed: the new record starts from what applies now. */
  onStart?: () => void
  /** Writes the new record; what it throws is said in the window. */
  onCreate: (month: Month) => Promise<void>
  onClose: () => void
  /** The values of the new record. */
  children: ReactNode
}) {
  const t = useTranslations("erpSettings")
  const monthName = useMonthName()
  const problem = useErpProblem()
  const [creating, setCreating] = useState(false)
  const [month, setMonth] = useState<Month>(() => `${new Date().getUTCFullYear()}-01`)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")

  const create = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setFailed("")
    try {
      await onCreate(month)
      setCreating(false)
    } catch (error) {
      setFailed(problem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }} widthClassName="max-w-3xl">
      <form onSubmit={create} data-testid="erp-settings-history">
        <DialogHeader>
          <DialogTitle>{t("historyOf", { title })}</DialogTitle>
          <DialogDescription>{organization}</DialogDescription>
        </DialogHeader>
        <DialogContent>
          {creating ? (
            <div className="space-y-5" data-testid="erp-settings-new-record">
              <div className="space-y-1.5">
                <span className="block text-sm font-medium">{t("appliesFrom")}</span>
                <MonthField value={month} onChange={(next) => { setMonth(next); setFailed("") }} label={t("appliesFrom")} testId="erp-new-record-month" disabled={busy} />
                {failed && <FieldProblem text={failed} />}
              </div>
              {children}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="whitespace-nowrap py-2 pr-4 font-medium">{t("appliesFrom")}</th>
                    {columns.map((column) => <th key={column.name} className="py-2 pr-4 font-medium">{column.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-b last:border-b-0" data-month={record.validFrom}>
                      <td className="whitespace-nowrap py-2 pr-4 font-medium">{monthName(record.validFrom)}</td>
                      {columns.map((column) => <td key={column.name} className="py-2 pr-4">{column.value(record)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
        <DialogFooter>
          {creating ? (
            <>
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setCreating(false); setFailed("") }}>{t("cancel")}</Button>
              {/* Keyed: a button that turned into «submit» under the same click would send the form at once. */}
              <Button key="save" type="submit" disabled={busy}>{busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t("save")}</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={onClose}>{t("close")}</Button>
              {mayWrite && <Button key="create" type="button" onClick={() => { onStart?.(); setCreating(true) }}><Plus className="mr-1.5 size-4" aria-hidden />{t("create")}</Button>}
            </>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  )
}
