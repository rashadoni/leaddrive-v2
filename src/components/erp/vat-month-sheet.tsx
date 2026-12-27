"use client"

/** «Взаимозачет НДС» as the program has it (ERP card 039, rules P-03, P-04, P-07, P-10): the head, «Добавить», «Заполнить», eleven columns, every cell for the person to change. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, NotebookText, Plus, RefreshCw, Save, Trash2, Undo2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { entriesAddress } from "@/components/erp/document-entries"
import { MonthField } from "@/components/erp/month-field"
import { figure, GO } from "@/components/erp/payment-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import { InvoicePick, useMonthWords } from "@/components/erp/vat-month-parts"
import { FIGURES, type VatWork } from "@/components/erp/vat-month-state"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { DOCUMENT_PAGES, documentDateText } from "@/lib/erp/documents"
import { offsetMoment, offsetTotal } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

const SELECT = "mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
const dayText = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".")

export function VatMonthSheet({ work, looks, choose }: { work: VatWork; looks: ReactNode; choose: (next: { month?: string; organization?: string }) => void }) {
  const t = useTranslations("erpWork.vatMonth")
  const s = useTranslations("erpWork.vatMonth.sheet")
  const words = useTranslations("erpDocuments")
  const router = useRouter()
  const modules = useOrgModules()
  const month = useMonthWords(work.answer.now)
  const { saved, rows, answer, busy, editable, posted, marked, commands } = work
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  /** The line whose invoice is being looked for. */
  const [seeking, setSeeking] = useState<string | null>(null)
  const post = async (close: boolean) => { const card = await work.write("post"); if (card && close) router.push("/accounting") }
  const field = (name: string, id: string, content: ReactNode) => <div className="min-w-0"><Label htmlFor={id}>{name}</Label>{content}</div>
  const ofMonth = saved?.month ?? work.month.month
  // What «Заполнить» will do to a posted table is said before it is pressed: the old lines go (rule P-07).
  const fresh = work.month.fill
  return (
    <SettingsPage
      back={{ href: "/accounting", label: t("back") }}
      title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="vat-title">{saved ? `${words("kinds.vat_offset")} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating")}</span>}
      actions={(
        <div className="flex flex-wrap gap-2" data-testid="vat-sheet-commands">
          {can("post") && <Button disabled={busy} onClick={() => void post(true)} data-testid="command-postAndClose"><Check className="size-4" aria-hidden /> {words("commands.postAndClose")}</Button>}
          {can("write") && <Button variant="outline" disabled={busy} onClick={() => void work.write("write")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
          {can("post") && <Button variant="outline" disabled={busy} onClick={() => void post(false)} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
          {(["unpost", "mark", "unmark"] as const).filter(can).map((one) => <Button key={one} variant="outline" disabled={busy} onClick={() => void work.press(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
          {saved && posted && <Button asChild variant="outline"><Link href={entriesAddress(saved.id)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
        </div>
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <Tag tone={posted ? "good" : marked ? "bad" : "plain"}>{words(`states.${saved.state}`)}</Tag> : <span />}{looks}</div>
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="vat-failed">{work.failed}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="vat-sheet">
        {field(s("number"), "vat-number", <Input id="vat-number" value={saved?.number ?? ""} placeholder={s("numberLater")} disabled className="mt-1.5 tabular-nums" data-testid="sheet-number" />)}
        {field(s("date"), "vat-date", <><Input id="vat-date" value={documentDateText(offsetMoment(ofMonth))} readOnly className="mt-1.5 tabular-nums" data-testid="sheet-date" /><div className="mt-2"><MonthField value={ofMonth} onChange={(next) => choose({ month: next })} label={s("month")} testId="sheet-month" /></div></>)}
        {field(s("organization"), "vat-organization", <select id="vat-organization" value={work.month.legalEntityId} onChange={(event) => choose({ organization: event.target.value })} className={SELECT} data-testid="sheet-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>)}
        {field(s("balancesOn"), "vat-balances", <Input id="vat-balances" type="date" value={work.balancesOn} disabled={!editable} onChange={(event) => { if (event.target.value) work.setBalancesOn(event.target.value) }} className="mt-1.5 tabular-nums" data-testid="sheet-balances" />)}
      </section>
      <section className="rounded-xl border bg-card">
        {editable && (
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <Button variant="outline" size="sm" onClick={() => setSeeking(work.add())} data-testid="sheet-add"><Plus className="size-4" aria-hidden /> {s("add")}</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void work.fill()} data-testid="sheet-fill"><RefreshCw className="size-4" aria-hidden /> {s("fill")}</Button>
          </div>
        )}
        {editable && posted && !work.dirty && <p className="mx-3 mt-3 rounded-xl bg-primary/10 px-4 py-3 text-sm leading-snug" data-testid="sheet-refill">{fresh.length ? s("refill", { was: saved!.lines.length, month: month(ofMonth, "of"), from: month(ofMonth, "from"), count: fresh.length, sum: figure(offsetTotal(fresh)) }) : s("refillEmpty", { was: saved!.lines.length })}</p>}
        {seeking && rows.some((one) => one.key === seeking) && <div className="px-3"><InvoicePick work={work} onClose={() => setSeeking(null)} onPick={(row) => { work.name(seeking, row); setSeeking(null) }} /></div>}
        <div className="overflow-x-auto p-px">
          <table className="w-full min-w-[78rem] text-sm" data-testid="vat-table">
            <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
              <th className="px-3 py-2">N</th>{(["counterparty", "contract", "settlement", "incomingNumber", "incomingDate"] as const).map((one) => <th key={one} className="px-3 py-2">{s(`columns.${one}`)}</th>)}{FIGURES.map((one) => <th key={one} className="px-3 py-2 text-right">{s(`columns.${one}`)}</th>)}<th aria-label={s("remove")} />
            </tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={12} className="px-3 py-8 text-center text-muted-foreground" data-testid="sheet-empty">{s("noLines")}</td></tr>}
              {rows.map((line, no) => (
                <tr key={line.key} className="border-b last:border-0" data-testid={`sheet-row-${no}`}>
                  <td className="px-3 py-1.5 tabular-nums">{no + 1}</td><td className="px-3 py-1.5">{line.row?.counterpartyName}</td><td className="px-3 py-1.5">{line.row?.contractName}</td>
                  <td className="min-w-44 px-3 py-1.5">
                    {line.row ? (modules.has("warehouse") ? <Link href={`${DOCUMENT_PAGES.receipt}/${line.row.document.id}`} className={cn("hover:underline", GO)}>{s("receipt", { number: line.row.document.number, day: dayText(line.row.document.date) })}</Link> : s("receipt", { number: line.row.document.number, day: dayText(line.row.document.date) }))
                      : <Button variant="outline" size="sm" className={cn(work.has(line.key, "document") && PROBLEM_FIELD)} onClick={() => setSeeking(line.key)} data-testid={`sheet-choose-${no}`}>{s("choose")}</Button>}
                    {work.has(line.key, "document") && <FieldProblem text={t("problems.invoice")} testId={`sheet-problem-${no}`} />}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{line.row?.incomingNumber}</td><td className="px-2 py-1.5 tabular-nums">{line.row?.incomingDate ? dayText(line.row.incomingDate) : ""}</td>
                  {FIGURES.map((one) => <td key={one} className="px-1 py-1.5"><Input value={line.typed[one]} inputMode="decimal" disabled={!editable} aria-label={s(`columns.${one}`)} onChange={(event) => work.type(line.key, one, event.target.value)} className={cn("ml-auto h-8 w-[6.6rem] px-2 text-right tabular-nums", one === "amount" && "font-semibold", work.has(line.key, one) && PROBLEM_FIELD)} autoComplete="off" data-testid={`sheet-${one}-${no}`} /></td>)}
                  <td className="px-2 text-right">{editable && <Button variant="ghost" size="sm" onClick={() => work.drop(line.key)} data-testid={`sheet-remove-${no}`}>{s("remove")}</Button>}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="border-t font-semibold"><td colSpan={6} className="px-3 py-2.5">{s("total")}</td>{FIGURES.map((one) => <td key={one} className="px-3 py-2.5 text-right tabular-nums" data-testid={`sheet-total-${one}`}>{figure(work.totals[one])}</td>)}<td /></tr></tfoot>}
          </table>
        </div>
      </section>
      <div className="max-w-2xl"><Label htmlFor="vat-comment">{s("comment")}</Label><Input id="vat-comment" value={work.comment} disabled={!editable} maxLength={1000} onChange={(event) => work.setComment(event.target.value)} className="mt-1.5" autoComplete="off" data-testid="sheet-comment" /></div>
    </SettingsPage>
  )
}
