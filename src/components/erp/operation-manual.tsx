"use client"

/**
 * «Записать вручную» (ERP card 027, rule D-4.2; the owner's pictures docs/mockups/erp-operations): a sum from one account
 * to another, said in words, with what it makes of both beside it. «Таблица» is the program's own form with every field.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, MoveLeft, NotebookText, Plus, Printer, Save, Trash2, Undo2, X } from "lucide-react"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { entriesAddress, EntryRow, type RowSide } from "@/components/erp/document-entries"
import { AboutField, AccountChanges, AccountChoice, noteAddress, signed, useAboutWords } from "@/components/erp/operation-parts"
import { OPERATIONS_PAGE, useManualOperation, type DraftLine, type ManualWork, type OperationStart, type SideName } from "@/components/erp/operation-state"
import { SettingsPage } from "@/components/erp/settings-page"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, LookSwitch, Picture, useDays, type Look } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { OPERATION_LIMITS } from "@/lib/erp/operations"
import type { OperationCard } from "@/lib/erp/operations-store"
import { cn } from "@/lib/utils"

const SIDES = ["debit", "credit"] as const
const money = (text: string) => { const read = readNumber(text); return read === null ? null : signed(read) }

export function ManualOperation({ start, saved, organization, look, setLook, written, onSaved }: {
  start: OperationStart; saved: OperationCard | null; organization: string; look: Look; setLook: (look: Look) => void; /** Just written: said over the text of it. */ written: boolean; onSaved: (card: OperationCard) => void
}) {
  const work = useManualOperation({ start, saved, organization, onSaved })
  const guard = useLeaveGuard(work.dirty)
  /** A written one is read first; «Изменить» opens the fields. */
  const [editing, setEditing] = useState(!saved)
  /** Printing what is not written yet writes it first; the tab is opened by the press itself, or the browser stops it. */
  const print = async () => {
    if (saved && !work.dirty) { window.open(noteAddress(saved.id), "_blank"); return }
    const tab = window.open("", "_blank")
    const card = await work.write()
    if (!card) { tab?.close(); return }
    if (tab) tab.location.href = noteAddress(card.id)
    if (!saved) work.router.replace(`${OPERATIONS_PAGE}/${card.id}?written=1`)
    else setEditing(false)
  }
  const write = async (then: "stay" | "close") => {
    const card = await work.write()
    if (!card) return
    if (then === "close") work.router.push(OPERATIONS_PAGE)
    else if (!saved) work.router.replace(`${OPERATIONS_PAGE}/${card.id}?written=1`)
    else setEditing(false)
  }
  const looks = <LookSwitch look={look} onChange={setLook} />
  return (
    <>
      {look === "sheet" ? <ManualSheet work={work} looks={looks} onWrite={write} onPrint={print} />
        : <ManualSimple work={work} looks={looks} reading={!editing} written={written && !editing} onEdit={() => setEditing(true)} onWrite={() => write("stay")} onPrint={print} />}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

const TEXT = "text-orange-800 dark:text-orange-300"

function ManualSimple({ work, looks, reading, written, onEdit, onWrite, onPrint }: { work: ManualWork; looks: ReactNode; reading: boolean; written: boolean; onEdit: () => void; onWrite: () => void; onPrint: () => void }) {
  const t = useTranslations("erpWork.operations")
  const { start, saved, form, active, busy, failed, total } = work
  const guide = useScreenGuide("operations")
  const today = start.date.slice(0, 10)
  const inside = useDays(today, true)
  const plain = useDays()
  const marked = saved?.state === "marked"
  const mayWrite = start.mayWrite && !marked
  const [where, setWhere] = useState(false)
  const [more, setMore] = useState(false)
  const several = start.legalEntities.length > 1
  const whereOpen = !reading && (where || work.noOrganization || (several && !form.legalEntityId))
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="operation-manual">
      <BackToList />
      <GuidePanel guide={guide} />
      {written && <Done text={t("doneManual")} saved={saved!} />}
      <div className={cn("grid items-start gap-4", !marked && "@[64rem]:grid-cols-[minmax(0,1fr)_24rem]")}>
        <section className={cn(BLOCK, "@container")}>
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <Picture name="manual" size="lg" />
            <div className="min-w-0 flex-1 basis-60">
              <h1 className={cn("break-words text-2xl font-extrabold leading-tight sm:text-3xl", marked && "text-muted-foreground line-through")} data-testid="operation-title">{reading ? form.content || t("noContent") : t("whatManual")}</h1>
              <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">{[...(reading && saved ? [saved.number] : []), work.organizationName, form.date.slice(0, 10) === today ? `${inside.day(today)}, ${plain.day(today)}` : inside.day(form.date), ...(reading && saved?.authorName ? [saved.authorName] : [])].filter(Boolean).join(" · ")}
                {!reading && !whereOpen && <button type="button" onClick={() => setWhere(true)} className={cn("inline-flex min-h-8 items-center rounded-md text-[0.95rem] font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TEXT)} data-testid="change-day">{t("change")}</button>}</p>
              <GuideButton guide={guide} />
            </div>
            {looks}
          </div>
          {marked && <p className="mb-4 rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="operation-marked">{t("markedText")}</p>}
          {whereOpen && (
            <div className="mb-5 grid gap-4 rounded-2xl bg-muted/60 p-4 @[34rem]:grid-cols-2" data-testid="operation-where">
              {several && (
                <div>
                  <Label htmlFor="operation-organization" className="font-semibold text-muted-foreground">{t("organization")}</Label>
                  <select id="operation-organization" value={form.legalEntityId} onChange={(event) => work.change({ legalEntityId: event.target.value })} data-testid="operation-organization" className={cn("mt-1 h-12 w-full rounded-xl border border-input bg-card px-3", work.noOrganization && PROBLEM_FIELD)}>
                    <option value="">{t("pickOrganization")}</option>{start.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  </select>
                  {work.noOrganization && <FieldProblem text={t("pickOrganization")} />}
                </div>
              )}
              <div>
                <Label htmlFor="operation-day" className="font-semibold text-muted-foreground">{t("day")}</Label>
                <Input id="operation-day" type="date" value={form.date.slice(0, 10)} onChange={(event) => event.target.value && work.change({ date: `${event.target.value}${form.date.slice(10)}` })} className="mt-1 h-12 rounded-xl bg-card text-base tabular-nums" data-testid="operation-day" />
              </div>
            </div>
          )}
          {!reading && (
            <div className="mb-5">
              <Label htmlFor="operation-content" className="font-semibold text-muted-foreground">{t("phrase")}</Label>
              <Input id="operation-content" value={form.content} maxLength={OPERATION_LIMITS.content} onChange={(event) => work.change({ content: event.target.value })} placeholder={t("phraseSample")} className="mt-1 h-12 rounded-xl text-base md:text-base" data-testid="operation-content" autoComplete="off" />
            </div>
          )}
          <ul className="grid gap-3" data-testid="operation-lines">
            {form.lines.map((line, index) => (!reading && line.key === active ? <LineFields key={line.key} work={work} line={line} no={index + 1} /> : <LineText key={line.key} work={work} line={line} no={index + 1} onEdit={reading ? undefined : () => work.openLine(line.key)} />))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            {reading ? <span /> : <Button variant="outline" className="min-h-11" onClick={work.addLine} data-testid="line-add"><Plus className="size-4" aria-hidden />{t("another")}</Button>}
            {(form.lines.length > 1 || !reading) && <p className="flex items-baseline gap-2.5"><span className="text-muted-foreground">{t("total")}</span><b className="whitespace-nowrap text-2xl font-extrabold tabular-nums" data-testid="operation-total">{signed(total)} ₼</b></p>}
          </div>
          {reading && form.comment && <p className="mt-4 whitespace-pre-line break-words rounded-2xl bg-muted/60 px-4 py-3" data-testid="operation-comment-text">{form.comment}</p>}
          {failed && <p className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="operation-failed">{failed}</p>}
          <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t pt-4">
            {reading
              ? <>
                {saved && !marked && <Button asChild className="min-h-12 px-6 text-base font-semibold max-sm:w-full"><a href={noteAddress(saved.id)} target="_blank" rel="noreferrer" data-testid="operation-note"><Printer className="size-4.5" aria-hidden />{t("print")}</a></Button>}
                {mayWrite && <Button variant="outline" className="min-h-12 px-5 text-base max-sm:flex-1" onClick={onEdit} data-testid="operation-edit">{t("change")}</Button>}
                {start.mayWrite && saved && <MarkButton marked={marked} busy={busy} onPress={() => void work.mark(!marked)} />}
              </>
              : <>
                <Button className="min-h-12 px-6 text-base font-semibold max-sm:w-full" disabled={busy} onClick={onWrite} data-testid="operation-write">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("write")}</Button>
                <Button variant="outline" className="min-h-12 px-5 text-base max-sm:flex-1" disabled={busy} onClick={onPrint} data-testid="operation-print">{t("print")}</Button>
                <Button variant="ghost" className={cn("min-h-12 text-base font-semibold", TEXT)} aria-expanded={more} onClick={() => setMore((open) => !open)} data-testid="operation-more">{t("more")}</Button>
              </>}
          </div>
          {!reading && more && (
            <div className="mt-3">
              <Label htmlFor="operation-comment" className="font-semibold text-muted-foreground">{t("comment")}</Label>
              <Textarea id="operation-comment" value={form.comment} maxLength={OPERATION_LIMITS.comment} onChange={(event) => work.change({ comment: event.target.value })} className="mt-1 min-h-20 rounded-xl" data-testid="operation-comment" />
            </div>
          )}
        </section>
        {/* A marked one is not in the books: it changes nothing. */}
        {!marked && <aside className="grid gap-4 @[44rem]:grid-cols-2 @[64rem]:grid-cols-1">
          <AccountChanges title={t(reading ? "changesDone" : "changes")} changes={work.changes} />
          <section className={BLOCK} data-testid="operation-keeps">
            <h2 className="mb-3 text-lg font-bold leading-tight">{t(reading ? "keptTitle" : "keepsTitle")}</h2>
            <ul className="grid gap-3"><li className="flex items-center gap-3"><Picture name="stock" size="sm" /><span className="leading-snug">{t("keepsStock")}</span></li><li className="flex items-center gap-3"><Picture name="party" size="sm" /><span className="leading-snug">{t("keepsDebts")}</span></li></ul>
          </section>
        </aside>}
      </div>
    </div>
  )
}

export function BackToList() {
  const t = useTranslations("erpWork.operations")
  return <Link href={OPERATIONS_PAGE} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", TEXT)} data-testid="operations-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {t("title")}</Link>
}
/** «Записано»: what was done, and the way on. */
export function Done({ text, saved }: { text: string; saved: OperationCard }) {
  const t = useTranslations("erpWork.operations")
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4 md:p-5" role="status" data-testid="operation-done">
      <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
      <div className="min-w-0 flex-1 basis-56"><p className="text-xl font-extrabold leading-tight">{t("done", { number: saved.number })}</p><p className="text-muted-foreground">{text}</p></div>
      <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={OPERATIONS_PAGE}>{t("toList")}</Link></Button>
    </section>
  )
}
export function MarkButton({ marked, busy, onPress }: { marked: boolean; busy: boolean; onPress: () => void }) {
  const t = useTranslations("erpWork.operations")
  return <Button variant={marked ? "default" : "ghost"} className={cn("min-h-12 text-base font-semibold", !marked && TEXT)} disabled={busy} onClick={onPress} data-testid="operation-mark">{marked ? <Undo2 className="size-4.5" aria-hidden /> : <Trash2 className="size-4.5" aria-hidden />}{t(marked ? "unmark" : "mark")}</Button>
}

/** A line in words; pressed, it opens its fields. */
function LineText({ work, line, no, onEdit }: { work: ManualWork; line: DraftLine; no: number; onEdit?: () => void }) {
  const t = useTranslations("erpWork.operations")
  const entries = useTranslations("erpWork.entries")
  const say = useAboutWords()
  const sideOf = (name: SideName): RowSide => {
    const { code, about, quantity } = line[name]
    const account = code === null ? null : work.accounts.get(code)
    return { code: code ?? "", name: account?.name ?? entries("emptySide"), lines: [...about.map((one) => say(one.kind, one)), ...(quantity.trim() ? [t("pieces", { count: quantity.trim() })] : [])] }
  }
  const amount = money(line.amount)
  return (
    <EntryRow debit={sideOf("debit")} credit={sideOf("credit")} amount={amount === null ? "—" : `${amount} ₼`} testId={`operation-line-${no}`}
      foot={(line.content || onEdit) && <><span className="min-w-0 break-words text-sm text-muted-foreground">{line.content}</span>{onEdit && <button type="button" onClick={onEdit} className={cn("inline-flex min-h-9 items-center rounded-md px-1 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TEXT)} data-testid={`line-edit-${no}`}>{t("change")}</button>}</>} />
  )
}

/** The account of a side, a line for each analytics it keeps, and the quantity where it counts pieces. */
function SideFields({ work, line, name, no, small = false }: { work: ManualWork; line: DraftLine; name: SideName; no: number; small?: boolean }) {
  const t = useTranslations("erpWork.operations")
  const side = line[name]
  const account = side.code === null ? null : work.accounts.get(side.code) ?? null
  const other = line[name === "debit" ? "credit" : "debit"]
  const counterpartyId = side.about.find((one) => one.kind === "counterparties")?.id
  const quantityField = name === "debit" ? "debitQuantity" : "creditQuantity"
  const problem = work.wrongText(line, name)
  const alone = !side.code && other.code !== null && work.accounts.get(other.code)?.offBalance
  const disabled = !work.start.mayWrite || work.saved?.state === "marked"
  return (
    <div className={cn("grid content-start", small ? "min-w-60 gap-2" : "gap-3")}>
      <div>
        {!small && <span className="mb-1 block text-sm font-semibold text-muted-foreground">{t(name === "debit" ? "where" : "from")}</span>}
        <AccountChoice side={name} accounts={work.start.accounts} value={account} small={small} disabled={disabled} invalid={Boolean(problem)} onPick={(next) => work.pickAccount(line.key, name, next)} onClear={() => work.pickAccount(line.key, name, null)} testId={`${name}-${no}`} />
        {problem && <FieldProblem text={problem} testId={`problem-${name}-${no}`} />}
        {alone && !problem && <p className="mt-1 text-sm leading-snug text-muted-foreground" data-testid={`alone-${name}-${no}`}>{t("alone")}</p>}
      </div>
      {account?.about.map((kind) => {
        const wrong = work.wrongText(line, name, kind)
        return (
          <div key={kind}>
            <AboutField kind={kind} value={side.about.find((one) => one.kind === kind) ?? null} onChange={(next) => work.pickAbout(line.key, name, kind, next)} legalEntityId={work.form.legalEntityId} counterpartyId={kind === "counterparties" ? undefined : counterpartyId}
              invalid={Boolean(wrong)} disabled={disabled} small={small} testId={`about-${name}-${kind}-${no}`} />
            {wrong && <FieldProblem text={wrong} />}
          </div>
        )
      })}
      {account?.quantity && (
        <div>
          <Label htmlFor={`quantity-${name}-${line.key}`} className={cn("font-semibold text-muted-foreground", small && "text-xs")}>{t("quantity")}</Label>
          <Input id={`quantity-${name}-${line.key}`} value={side.quantity} disabled={disabled} inputMode="decimal" onChange={(event) => work.changeSide(line.key, name, { quantity: event.target.value })} autoComplete="off" data-testid={`quantity-${name}-${no}`}
            className={cn("mt-1 tabular-nums", small ? "h-9" : "h-12 rounded-xl bg-card text-base md:text-base", work.wrongText(line, quantityField) && PROBLEM_FIELD)} />
          {work.wrongText(line, quantityField) && <FieldProblem text={work.wrongText(line, quantityField)} />}
        </div>
      )}
    </div>
  )
}
/** The sum shows its thousands once it is left. */
function AmountField({ work, line, no, className }: { work: ManualWork; line: DraftLine; no: number; className: string }) {
  const t = useTranslations("erpWork.operations")
  const problem = work.wrongText(line, "amount")
  return (
    <>
      <Input id={`amount-${line.key}`} value={line.amount} disabled={!work.start.mayWrite || work.saved?.state === "marked"} inputMode="decimal" autoComplete="off" placeholder="0,00" aria-label={t("amount")} onChange={(event) => work.changeLine(line.key, (before) => ({ ...before, amount: event.target.value }))}
        onBlur={() => { const read = readNumber(line.amount); const next = read !== null && toUnits(read, SCALE.money) > 0n ? signed(read) : line.amount; if (next !== line.amount) work.changeLine(line.key, (before) => ({ ...before, amount: next })) }}
        className={cn("text-right tabular-nums", className, problem && PROBLEM_FIELD)} data-testid={`amount-${no}`} />
      {problem && <FieldProblem text={problem} testId={`problem-amount-${no}`} />}
    </>
  )
}

function LineFields({ work, line, no }: { work: ManualWork; line: DraftLine; no: number }) {
  const t = useTranslations("erpWork.operations")
  return (
    <li className="rounded-2xl bg-muted/60 p-4" data-testid={`line-fields-${no}`}>
      <div className="grid gap-x-3 gap-y-3 @[36rem]:grid-cols-[minmax(0,1fr)_2.5rem_minmax(0,1fr)]">
        <SideFields work={work} line={line} name="debit" no={no} />
        <span className="grid place-items-center @[36rem]:h-12 @[36rem]:translate-y-6"><MoveLeft className="size-7 text-orange-600 @max-[36rem]:rotate-90" aria-hidden /></span>
        <SideFields work={work} line={line} name="credit" no={no} />
      </div>
      <div className={cn("mt-4 grid items-start gap-3 border-t pt-4", work.form.lines.length > 1 ? "@[36rem]:grid-cols-[minmax(0,1fr)_12rem_auto]" : "@[36rem]:grid-cols-[minmax(0,1fr)_12rem]")}>
        <div>
          <Label htmlFor={`line-content-${line.key}`} className="font-semibold text-muted-foreground">{t("lineContent")}</Label>
          <Input id={`line-content-${line.key}`} value={line.content} maxLength={OPERATION_LIMITS.line} onChange={(event) => work.changeLine(line.key, (before) => ({ ...before, content: event.target.value }))} className="mt-1 h-12 rounded-xl bg-card text-base md:text-base" data-testid={`line-content-${no}`} autoComplete="off" />
        </div>
        <div>
          <Label htmlFor={`amount-${line.key}`} className="font-semibold text-muted-foreground">{t("amount")}</Label>
          <AmountField work={work} line={line} no={no} className="mt-1 h-12 rounded-xl bg-card text-xl font-extrabold md:text-xl" />
        </div>
        {work.form.lines.length > 1 && <Button variant="ghost" className={cn("min-h-11 font-semibold @[36rem]:mt-6", TEXT)} onClick={() => work.removeLine(line.key)} data-testid={`line-remove-${no}`}>{t("remove")}</Button>}
      </div>
    </li>
  )
}

/** «Операция» as the program shows it: every field at once, no «Провести» (rule D-4.2). */
function ManualSheet({ work, looks, onWrite, onPrint }: { work: ManualWork; looks: ReactNode; onWrite: (then: "stay" | "close") => void; onPrint: () => void }) {
  const t = useTranslations("erpWork.operations.sheet")
  const words = useTranslations("erpDocuments")
  const back = useSheetBack()
  const { saved, form, busy, failed, start } = work
  const marked = saved?.state === "marked"
  const editable = start.mayWrite && !marked
  return (
    <SettingsPage back={back} title={<OperationTitle saved={saved} />} actions={(
      <SheetCommands saved={saved} busy={busy} mayWrite={start.mayWrite} onWrite={onWrite} onPrint={onPrint} onMark={(next) => void work.mark(next)} />
    )}>
      <SheetTop looks={looks} failed={failed} marked={marked} />
      <div className="space-y-5" data-testid="operation-sheet">
        <SheetHead saved={saved} date={form.date} legalEntityId={form.legalEntityId} start={start} editable={editable} noOrganization={work.noOrganization} onDate={(date) => work.change({ date })} onOrganization={(legalEntityId) => work.change({ legalEntityId })} content={form.content} onContent={(content) => work.change({ content })} amount={signed(work.total)} />
        <div className="rounded-xl border bg-card">
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm" data-testid="operation-table">
              <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"><th className="w-10 px-3 py-2.5">{words("lines.no")}</th><th className="px-3 py-2.5">{t("debit")}</th><th className="px-3 py-2.5">{t("credit")}</th><th className="px-3 py-2.5 text-right">{t("amount")}</th><th className="px-3 py-2.5">{t("lineContent")}</th><th className="w-10 px-2 py-2.5"><span className="sr-only">{words("lines.remove")}</span></th></tr></thead>
              <tbody>{form.lines.map((line, index) => (
                <tr key={line.key} className="border-b align-top last:border-b-0" data-line={index + 1}>
                  <td className="px-3 pb-2 pt-4 tabular-nums text-muted-foreground">{index + 1}</td>
                  {SIDES.map((name) => <td key={name} className="px-3 py-2"><SideFields small work={work} line={line} name={name} no={index + 1} /></td>)}
                  <td className="px-3 py-2"><AmountField work={work} line={line} no={index + 1} className="ml-auto h-9 w-32" /></td>
                  <td className="px-3 py-2"><Input value={line.content} disabled={!editable} maxLength={OPERATION_LIMITS.line} onChange={(event) => work.changeLine(line.key, (before) => ({ ...before, content: event.target.value }))} aria-label={t("lineContent")} className="h-9 min-w-40" data-testid={`line-content-${index + 1}`} autoComplete="off" /></td>
                  <td className="px-2 py-2 text-right">{editable && <Button size="icon" variant="ghost" className="size-9" onClick={() => work.removeLine(line.key)} title={words("lines.remove")} data-testid={`line-remove-${index + 1}`}><X className="size-4" aria-hidden /><span className="sr-only">{words("lines.remove")}</span></Button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {editable && <div className="border-t p-3"><Button variant="outline" size="sm" className="min-h-9" onClick={work.addLine} data-testid="line-add"><Plus className="size-4" aria-hidden /> {words("lines.add")}</Button></div>}
        </div>
        <SheetFoot saved={saved} comment={form.comment} editable={editable} onComment={(comment) => work.change({ comment })} />
      </div>
    </SettingsPage>
  )
}

// The parts of the program's form that «Операция» and «Сторно документа» share (rules D-4.2, D-4.5)

export function useSheetBack() {
  const t = useTranslations("erpWork.operations.sheet")
  return { href: OPERATIONS_PAGE, label: t("journal") }
}
export function OperationTitle({ saved }: { saved: OperationCard | null }) {
  const t = useTranslations("erpWork.operations.sheet")
  const words = useTranslations("erpDocuments")
  return saved
    ? <span className={cn(saved.state === "marked" && "text-muted-foreground line-through")} data-testid="operation-title">{t("title")} <span className="sm:whitespace-nowrap">{words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}</span></span>
    : <span data-testid="operation-title">{t("creating")}</span>
}
export function SheetCommands({ saved, busy, mayWrite, onWrite, onPrint, onMark }: { saved: OperationCard | null; busy: boolean; mayWrite: boolean; onWrite: (then: "stay" | "close") => void; onPrint: () => void; onMark: (marked: boolean) => void }) {
  const t = useTranslations("erpWork.operations.sheet")
  const words = useTranslations("erpDocuments.commands")
  const marked = saved?.state === "marked"
  return (
    <div className="flex flex-wrap gap-2" data-testid="operation-commands">
      {mayWrite && !marked && <>
        <Button disabled={busy} onClick={() => onWrite("close")} data-testid="command-writeAndClose">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} {t("writeAndClose")}</Button>
        <Button variant="outline" disabled={busy} onClick={() => onWrite("stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("write")}</Button>
      </>}
      {!marked && (mayWrite || saved) && <Button variant="outline" disabled={busy} onClick={onPrint} data-testid="command-note"><Printer className="size-4" aria-hidden /> {t("note")}</Button>}
      {saved && !marked && <Button asChild variant="outline" data-testid="command-entries"><Link href={entriesAddress(saved.id)}><NotebookText className="size-4" aria-hidden /> {words("entries")}</Link></Button>}
      {mayWrite && saved && <Button variant="outline" disabled={busy} onClick={() => onMark(!marked)} data-testid="command-mark">{marked ? <Undo2 className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {words(marked ? "unmark" : "mark")}</Button>}
    </div>
  )
}
export function SheetTop({ looks, failed, marked }: { looks: ReactNode; failed: string; marked: boolean }) {
  const t = useTranslations("erpWork.operations")
  return (
    <>
      <div className="flex justify-end">{looks}</div>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="operation-failed">{failed}</p>}
      {marked && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="operation-marked">{t("markedText")}</p>}
    </>
  )
}
export function SheetHead({ saved, date, legalEntityId, start, editable, fixed = false, noOrganization, onDate, onOrganization, content, onContent, amount, children }: {
  saved: OperationCard | null; date: string; legalEntityId: string; start: OperationStart; editable: boolean; /** The organization is the one of the document taken back. */ fixed?: boolean; noOrganization: boolean
  onDate: (date: string) => void; onOrganization: (id: string) => void; content: string; onContent: (text: string) => void; amount: string; children?: ReactNode
}) {
  const t = useTranslations("erpWork.operations.sheet")
  const words = useTranslations("erpDocuments.head")
  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5" data-testid="operation-head">
      <div><Label htmlFor="operation-number">{words("number")}</Label><Input id="operation-number" value={saved?.number ?? ""} placeholder={words("numberLater")} readOnly className="mt-1.5 bg-muted/40 tabular-nums" /></div>
      <div><Label htmlFor="operation-date">{words("incomingDate")}</Label><Input id="operation-date" type="datetime-local" step={1} value={date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) onDate(next.length === 16 ? `${next}:00` : next.slice(0, 19)) }} className="mt-1.5 tabular-nums" data-testid="operation-date" /></div>
      <div>
        <Label htmlFor="operation-organization">{words("organization")}</Label>
        <select id="operation-organization" value={legalEntityId} disabled={!editable || fixed} onChange={(event) => onOrganization(event.target.value)} className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60", noOrganization && PROBLEM_FIELD)} data-testid="operation-organization">
          <option value="">{words("chooseOrganization")}</option>{start.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
        </select>
        {noOrganization && <FieldProblem text={words("chooseOrganization")} />}
      </div>
      {children}
      <div className="md:col-span-2"><Label htmlFor="operation-content">{t("content")}</Label><Input id="operation-content" value={content} disabled={!editable} maxLength={OPERATION_LIMITS.content} onChange={(event) => onContent(event.target.value)} className="mt-1.5" data-testid="operation-content" autoComplete="off" /></div>
      <div><Label htmlFor="operation-sum">{t("sum")}</Label><Input id="operation-sum" value={amount} readOnly className="mt-1.5 bg-muted/40 text-right tabular-nums" data-testid="operation-sum" /></div>
    </div>
  )
}
export function SheetFoot({ saved, comment, editable, onComment }: { saved: OperationCard | null; comment: string; editable: boolean; onComment: (text: string) => void }) {
  const words = useTranslations("erpDocuments.head")
  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5">
      <div className="md:col-span-2"><Label htmlFor="operation-comment">{words("comment")}</Label><Input id="operation-comment" value={comment} disabled={!editable} maxLength={OPERATION_LIMITS.comment} onChange={(event) => onComment(event.target.value)} className="mt-1.5" data-testid="operation-comment" autoComplete="off" /></div>
      <div><Label htmlFor="operation-author">{words("responsible")}</Label><Input id="operation-author" value={saved?.authorName ?? ""} readOnly className="mt-1.5 bg-muted/40" data-testid="operation-author" /></div>
    </div>
  )
}
