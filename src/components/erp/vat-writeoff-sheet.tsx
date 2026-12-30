"use client"

/**
 * «Списание НДС» in the program's form (ERP card 040a; rules P-14, P-14a): the head, the table «Поставщик, Документ-основание, Вид ценности,
 * Счет НДС, Сумма, % НДС, НДС, Дата оплаты» with its total, and «Счет списания» with the article.
 */
import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, NotebookText, Save, Trash2, Undo2, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { entriesAddress } from "@/components/erp/document-entries"
import { ChartChoice, figure, GO, manat } from "@/components/erp/payment-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import type { WriteoffWork } from "@/components/erp/vat-writeoff-state"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { VAT_RATES } from "@/lib/erp/document-math"
import { BOOK_PAGES, DOCUMENT_LIMITS, documentDateText } from "@/lib/erp/documents"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import { cn } from "@/lib/utils"

const SELECT = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm disabled:opacity-60"
const TH = "px-3 py-2 align-bottom"

export function VatWriteoffSheet({ work, looks, back, onWrite }: { work: WriteoffWork; looks: ReactNode; back: { href: string; label: string }; onWrite: (how: "write" | "post", then: "stay" | "close") => void }) {
  const t = useTranslations("erpWork.vatWriteoff")
  const s = useTranslations("erpWork.vatWriteoff.sheet")
  const words = useTranslations("erpDocuments")
  const kinds = useTranslations("erpWork.rules.kinds")
  const modules = useOrgModules()
  const { source, choice, saved, form, account, commands, busy, editable, posted, marked, total, has } = work
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const field = (name: string, id: string, content: ReactNode, wide = false) => <div className={cn(wide && "md:col-span-2")}><Label htmlFor={id}>{name}</Label>{content}</div>
  const read = (name: string, id: string, value: string) => field(name, id, <Input id={id} value={value} readOnly tabIndex={-1} className="mt-1.5 bg-muted/40" />)
  const receipt = `${words("kinds.receipt")} ${words("numberOfDate", { number: source.number, date: source.date ? documentDateText(source.date) : "" })}`
  const articles = account?.articles ? choice.articles[account.articles] : []
  const sum = (line: WriteoffWork["form"]["lines"][number], name: "amount" | "vat", no: number) => (
    <Input value={line[name]} inputMode="decimal" maxLength={20} disabled={!editable} aria-label={s(name)} onChange={(event) => work.changeLine(line.key, { [name]: event.target.value })} className={cn("ml-auto h-9 w-32 text-right tabular-nums", has(name, no) && PROBLEM_FIELD)} autoComplete="off" data-testid={`sheet-${name}-${no}`} />
  )
  return (
    <SettingsPage back={back} title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="writeoff-title">{saved ? `${words("kinds.vat_writeoff")} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating")}</span>} actions={(
      <div className="flex flex-wrap gap-2" data-testid="writeoff-commands">
        {can("post") && <Button disabled={busy} onClick={() => onWrite("post", "close")} data-testid="command-postAndClose">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {words("commands.postAndClose")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => onWrite("write", "stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("post") && <Button variant="outline" disabled={busy} onClick={() => onWrite("post", "stay")} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
        {(["unpost", "mark", "unmark"] as const).filter(can).map((one) => <Button key={one} variant="outline" disabled={busy} onClick={() => void work.press(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
        {posted && saved && <Button asChild variant="outline"><Link href={entriesAddress(saved.id!)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <Tag tone={posted ? "good" : marked ? "bad" : "plain"} testId="writeoff-state">{words(`states.${saved.state ?? "draft"}`)}</Tag> : <span />}{looks}</div>
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="writeoff-failed">{work.failed}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-4" data-testid="writeoff-sheet">
        {read(words("head.number"), "sheet-number", saved?.number ?? words("head.numberLater"))}
        {field(words("head.date"), "sheet-date", <Input id="sheet-date" type="datetime-local" step={1} value={form.date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) work.change({ date: next.length === 16 ? `${next}:00` : next.slice(0, 19) }) }} className="mt-1.5 tabular-nums" data-testid="sheet-date" />)}
        {read(words("head.organization"), "sheet-organization", source.legalEntityName)}
        {field(words("head.comment"), "sheet-comment", <Input id="sheet-comment" value={form.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} autoComplete="off" onChange={(event) => work.change({ comment: event.target.value })} className="mt-1.5" data-testid="sheet-comment" />)}
      </section>
      <section className="rounded-xl border bg-card" data-testid="writeoff-lines">
        <h2 className="border-b p-3 font-semibold">{s("table")}</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
            <th className={TH}>N</th>{(["counterparty", "source", "itemKind", "vatAccount"] as const).map((one) => <th key={one} className={TH}>{s(one)}</th>)}<th className={cn(TH, "text-right")}>{s("amount")}</th><th className={TH}>{s("vatRate")}</th><th className={cn(TH, "text-right")}>{s("vat")}</th><th className={TH}>{s("paidOn")}</th>{editable && <th className="w-10" />}
          </tr></thead>
          <tbody>
            {!form.lines.length && <tr><td colSpan={10} className="px-3 py-8 text-center text-muted-foreground" data-testid="sheet-no-lines">{t("nothing")}</td></tr>}
            {form.lines.map((line, index) => {
              const no = index + 1
              return (
                <tr key={line.key} className="border-b align-top last:border-b-0" data-testid={`sheet-line-${no}`}>
                  <td className="px-3 pt-4 tabular-nums text-muted-foreground">{no}</td>
                  <td className="min-w-40 px-3 pb-3 pt-4">{source.counterpartyName}</td>
                  <td className="min-w-44 px-3 pb-3 pt-4">{modules.has("warehouse") ? <Link href={`${BOOK_PAGES.receipt}/${source.id}`} className={cn("font-semibold hover:underline", GO)} data-testid={`sheet-source-${no}`}>{receipt}</Link> : receipt}</td>
                  <td className="min-w-36 px-3 py-2"><select value={line.itemKind} disabled={!editable} aria-label={s("itemKind")} onChange={(event) => work.changeLine(line.key, { itemKind: event.target.value as ItemKind })} className={SELECT} data-testid={`sheet-itemKind-${no}`}>{ITEM_KINDS.map((one) => <option key={one} value={one}>{kinds(`${one}.name`)}</option>)}</select></td>
                  <td className="min-w-28 px-3 py-2"><select value={line.vatAccount} disabled={!editable} aria-label={s("vatAccount")} title={choice.vat.find((one) => one.code === line.vatAccount)?.name} onChange={(event) => work.changeLine(line.key, { vatAccount: event.target.value })} className={SELECT} data-testid={`sheet-vatAccount-${no}`}>{choice.vat.map((one) => <option key={one.code} value={one.code}>{one.code}</option>)}</select></td>
                  <td className="px-3 py-2">{sum(line, "amount", no)}</td>
                  <td className="min-w-28 px-3 py-2"><select value={line.vatRate} disabled={!editable} aria-label={s("vatRate")} onChange={(event) => work.changeLine(line.key, { vatRate: event.target.value })} className={SELECT} data-testid={`sheet-vatRate-${no}`}>{VAT_RATES.map((one) => <option key={one} value={one}>{words(`rates.${one}`)}</option>)}</select></td>
                  <td className="px-3 py-2">{sum(line, "vat", no)}{has("vat", no) && <FieldProblem text={t("problems.vat")} testId={`problem-vat-${no}`} />}</td>
                  <td className="px-3 py-2"><Input type="date" value={line.paidOn} disabled={!editable} aria-label={s("paidOn")} onChange={(event) => work.changeLine(line.key, { paidOn: event.target.value })} className="h-9 w-40 tabular-nums" data-testid={`sheet-paidOn-${no}`} /></td>
                  {editable && <td className="px-2 py-2">{form.lines.length > 1 && <Button size="icon" variant="ghost" className="size-9" aria-label={words("lines.remove")} title={words("lines.remove")} onClick={() => work.removeLine(line.key)} data-testid={`sheet-remove-${no}`}><X className="size-4" aria-hidden /></Button>}</td>}
                </tr>
              )
            })}
          </tbody>
        </table></div>
        {has("lines") && <div className="px-3 pb-3"><FieldProblem text={t("problems.lines")} testId="problem-lines" /></div>}
        <p className="flex items-baseline justify-end gap-3 border-t p-3 text-sm"><span className="text-muted-foreground">{s("total")}</span><b className="text-lg tabular-nums" data-testid="sheet-total">{figure(total)}</b></p>
      </section>
      {work.over && <p className="rounded-xl bg-primary/10 px-4 py-3 text-sm leading-snug" data-testid="writeoff-over">{t("over", { left: manat(work.left) })}</p>}
      <section className="rounded-xl border bg-card p-4" data-testid="writeoff-account-tab">
        <h2 className="mb-3 font-semibold">{s("account")}</h2>
        <label className="mb-4 flex min-h-9 w-fit items-center gap-2.5 text-sm font-medium"><input type="checkbox" checked={form.vatInCost} disabled={!editable} onChange={(event) => (event.target.checked ? work.putInCost() : work.chooseAccount(choice.usual.account || null))} className="size-4 accent-primary" data-testid="sheet-inCost" />{s("inCost")}</label>
        <div className="grid gap-4 md:grid-cols-2">
          <div><Label>{s("debit")}</Label><div className="mt-1.5"><ChartChoice small work={{ start: { chart: choice.costs }, editable }} value={form.costAccount} onPick={work.chooseAccount} label={s("debit")} invalid={has("costAccount")} testId="sheet-costAccount" /></div>{has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}</div>
          {field(s("article"), "sheet-article", <select id="sheet-article" value={form.articleId ?? ""} disabled={!editable || !articles.length} onChange={(event) => work.change({ articleId: event.target.value || null })} className={cn(SELECT, "mt-1.5")} data-testid="sheet-article"><option value="" />{articles.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>)}
        </div>
        <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{words("head.responsible")}: <span className="text-foreground">{work.document.authorName}</span></p>
      </section>
    </SettingsPage>
  )
}
