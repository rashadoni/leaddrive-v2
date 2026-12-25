"use client"

/**
 * «Срок оплаты» of a receipt and of a sale (ERP card 031, rules A-27, A-28, A-28a): the program puts the date of the document
 * and the days of the contract — or of the general setting — and moves it with the date, until a person names a day of
 * their own. In the steps it is one line with «Dəyiş»; for the accountant the line «Расчёты» opens the program's window.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { useDays } from "@/components/erp/work-parts"
import type { DocumentWork } from "@/components/erp/document-state"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PROGRAM_SETTLEMENT_ACCOUNTS } from "@/lib/erp/account-rules"

const dayText = (iso: string) => iso.split("-").reverse().join(".")

/** Where the day comes from: a person's own, the contract's days, the general ones. */
export function useDueSaying(work: DocumentWork) {
  const t = useTranslations("erpWork.due")
  const { day } = useDays()
  const { due, form } = work
  if (!due || !form) return null
  return { day: day(due.day), from: t(due.byHand ? "byHand" : due.ofContract ? "ofContract" : due.days ? "general" : "atOnce", { days: due.days }) }
}

/** The line of the check step. */
export function DueFact({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.due")
  const words = useTranslations("erpWork.steps")
  const [open, setOpen] = useState(false)
  const said = useDueSaying(work)
  if (!said || !work.due) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5" data-testid="fact-due">
      <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{t(work.kind === "sale" ? "payUs" : "wePay")}</dt>
      <dd className="m-0 min-w-0 flex-1 break-words font-semibold">{open ? <DueInput work={work} id="due-day" /> : <>{said.day}<span className="block text-sm font-normal text-muted-foreground" data-testid="due-from">{said.from}</span></>}</dd>
      {!open && work.editable && <Button variant="ghost" size="sm" className="min-h-10 text-sm text-orange-800 dark:text-orange-300" onClick={() => setOpen(true)} data-testid="due-change">{words("change")}</Button>}
    </div>
  )
}

function DueInput({ work, id }: { work: DocumentWork; id: string }) {
  const t = useTranslations("erpWork.due")
  const { due, change, editable } = work
  if (!due) return null
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Input id={id} type="date" value={due.day} disabled={!editable} aria-label={t("title")} onChange={(event) => event.target.value && change({ dueDate: event.target.value === due.usual ? "" : event.target.value })} className="h-10 w-44 tabular-nums" data-testid="document-due" />
      {due.byHand && editable && <Button type="button" variant="ghost" size="sm" className="min-h-10 text-orange-800 dark:text-orange-300" onClick={() => change({ dueDate: "" })} data-testid="due-usual">{t("usual", { day: dayText(due.usual) })}</Button>}
    </span>
  )
}

const OFFSETS = ["auto", "byDocument", "none"] as const

/** «Расчёты»: what stands there in one line; pressed, the window «Hesablaşmalar» with the day and the accounts. */
export function SettlementLine({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.due")
  const head = useTranslations("erpDocuments.head")
  const [open, setOpen] = useState(false)
  const { due, kind, taken } = work
  if (!due) return null
  const [debt, advance] = kind === "sale" ? (["customer", "advanceIn"] as const) : (["supplier", "advanceOut"] as const)
  const code = (role: typeof debt | typeof advance) => taken.settlement?.[role] ?? PROGRAM_SETTLEMENT_ACCOUNTS[role] ?? ""
  return (
    <div className="md:col-span-2">
      <span className="text-sm font-medium">{head("settlement")}</span>
      <p className="mt-1.5"><button type="button" onClick={() => setOpen(true)} data-testid="document-settlement" className="min-h-9 text-left text-sm font-medium text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">
        {head("settlementText", { date: dayText(due.day), customer: code(debt), advance: code(advance) })}
      </button></p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader><DialogTitle>{head("settlement")}</DialogTitle><DialogDescription>{t("windowText")}</DialogDescription></DialogHeader>
        <DialogContent>
          <div className="grid gap-4 sm:grid-cols-2" data-testid="settlement-window">
            <div className="sm:col-span-2"><Label htmlFor="settlement-due">{t("title")}</Label><div className="mt-1.5"><DueInput work={work} id="settlement-due" /></div></div>
            <div><Label htmlFor="settlement-debt">{t("debtAccount")}</Label><Input id="settlement-debt" value={code(debt)} readOnly className="mt-1.5 bg-muted/40 tabular-nums" data-testid="settlement-debt" /></div>
            <div><Label htmlFor="settlement-advance">{t("advanceAccount")}</Label><Input id="settlement-advance" value={code(advance)} readOnly className="mt-1.5 bg-muted/40 tabular-nums" data-testid="settlement-advance" /></div>
            <div className="sm:col-span-2">
              <Label htmlFor="settlement-offset">{t("offset")}</Label>
              <select id="settlement-offset" value="auto" disabled className="mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60" data-testid="settlement-offset">{OFFSETS.map((one) => <option key={one} value={one}>{t(`offsets.${one}`)}</option>)}</select>
              <p className="mt-1 text-xs text-muted-foreground">{t("offsetLater")}</p>
            </div>
          </div>
        </DialogContent>
        <DialogFooter><Button type="button" onClick={() => setOpen(false)} data-testid="settlement-done">{t("done")}</Button></DialogFooter>
      </Dialog>
    </div>
  )
}
