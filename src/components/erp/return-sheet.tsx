"use client"

/**
 * The program's form of the three documents that follow an invoice (ERP card 040; rules V-01, V-04, V-04a, B-474, B-475): the head, the lines with
 * their accounts, «Заполнить по…». A line stands in the table when something of it goes back; the rest of the invoice is
 * offered by «Добавить».
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, ListPlus, NotebookText, Plus, Save, Trash2, Undo2, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { AccountCode, useAccountsShown, useTakenAccounts } from "@/components/erp/document-accounts"
import { entriesAddress } from "@/components/erp/document-entries"
import { figure, GO } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { PrintCommand } from "@/components/erp/print-parts"
import type { ReturnWork } from "@/components/erp/return-state"
import { SettingsPage } from "@/components/erp/settings-page"
import { useMayPay } from "@/components/erp/use-may-write"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { formatFigure, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, DOCUMENT_LIMITS, documentDateText, paymentsOf, RETURNS_PAGE } from "@/lib/erp/documents"
import { CLAIM_ACCOUNT } from "@/lib/erp/returns"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const FIELD = "mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const price = (text: string) => formatFigure(text, SCALE.price)

export function ReturnSheet({ work, looks, onWrite }: { work: ReturnWork; looks: ReactNode; onWrite: (how: "write" | "post", then: "stay" | "close") => void }) {
  const t = useTranslations("erpWork.returns")
  const s = useTranslations("erpWork.returns.sheet")
  const words = useTranslations("erpDocuments")
  const modules = useOrgModules()
  const mayPay = useMayPay()
  const { kind, goods, source, saved, form, commands, busy, editable, posted, marked, seesSums, totals, has } = work
  const [added, setAdded] = useState<readonly number[]>([])
  const [based, setBased] = useState(false)
  const [accountsShown] = useAccountsShown()
  const books = modules.has("accounting") && accountsShown
  const taken = useTakenAccounts({ kind: source.document.kind, open: books, organization: source.legalEntityId, day: source.document.date.slice(0, 10), itemIds: source.lines.map((line) => line.itemId) })
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const rows = work.lines.filter((one) => !goods || isSum(one.typed) || added.includes(one.line.lineNo) || one.problem !== null)
  const free = work.lines.filter((one) => !rows.includes(one) && isSum(one.line.quantity))
  const payments = posted && mayPay && saved ? paymentsOf(kind, saved.id) : []
  const field = (name: string, id: string, content: ReactNode) => <div><Label htmlFor={id}>{name}</Label>{content}</div>
  const read = (name: string, id: string, value: string) => field(name, id, <Input id={id} value={value} readOnly tabIndex={-1} className="mt-1.5 bg-muted/40" />)
  const costOf = (lineNo: number) => (posted ? saved?.lines.find((one) => one.lineNo === lineNo)?.cost ?? null : null)
  const showCost = posted && Boolean(saved?.lines.some((one) => one.cost !== null)) && goods !== null
  const cost = showCost ? money([...new Map(saved!.lines.map((one) => [one.itemId, one.cost ?? "0.00"])).values()].reduce((sum, one) => sum + toUnits(one, SCALE.money), 0n)) : ""
  const accounts: { key: string; of: (itemId: string) => string | null }[] = !books ? [] : [
    { key: "stock", of: (itemId) => taken.of({ itemId, account: "" }, "account") },
    ...(kind === "customer_return" ? [{ key: "income", of: (itemId: string) => taken.of({ itemId, account: "" }, "incomeAccount") }, { key: "expense", of: (itemId: string) => taken.rows(itemId)?.expense ?? null }] : []),
    ...(goods ? [] : [{ key: "vat", of: (itemId: string) => taken.of({ itemId, account: "" }, "vatAccount") }]),
  ]
  const TH = "px-3 py-2 align-bottom", NUMBER = "whitespace-nowrap px-3 py-1.5 text-right tabular-nums"
  const sum = (of: "amount" | "vat" | "total") => money(rows.reduce((all, one) => all + (one.figures ? toUnits(of === "vat" ? one.figures.vatEntry : one.figures[of], SCALE.money) : 0n), 0n))
  const title = saved ? `${words(`kinds.${kind}`)} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating", { kind: words(`kinds.${kind}`) })
  return (
    <SettingsPage back={{ href: RETURNS_PAGE, label: t("title") }} title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="return-title">{title}</span>} actions={(
      <div className="flex flex-wrap gap-2" data-testid="return-commands">
        {can("post") && <Button disabled={busy} onClick={() => onWrite("post", "close")} data-testid="command-postAndClose"><Check className="size-4" aria-hidden /> {words("commands.postAndClose")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => onWrite("write", "stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("post") && <Button variant="outline" disabled={busy} onClick={() => onWrite("post", "stay")} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
        {(["unpost", "mark", "unmark"] as const).filter(can).map((one) => <Button key={one} variant="outline" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
        {posted && books && <Button asChild variant="outline"><Link href={entriesAddress(saved!.id)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
        {saved && !marked && goods && <PrintCommand kind={kind} id={saved.id} />}
        {payments.length > 0 && <span className="relative inline-flex"><Button variant="outline" aria-expanded={based} onClick={() => setBased((before) => !before)} data-testid="command-basedOn">{words("commands.basedOn")} <ChevronDown className="size-4" aria-hidden /></Button>
          {based && <ul className="absolute right-0 top-full z-30 mt-1 min-w-56 rounded-lg border bg-popover p-1 shadow-md" data-testid="based-on-menu">{payments.map((one) => <li key={one.kind}><Link href={one.href} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" data-testid={`based-on-${one.kind}`}>{words(`kinds.${one.kind}`)}</Link></li>)}</ul>}</span>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <Tag tone={posted ? "good" : marked ? "bad" : "plain"}>{words(`states.${saved.state}`)}</Tag> : <span />}{looks}</div>
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="return-failed">{work.failed}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-4" data-testid="return-sheet">
        {read(words("head.number"), "sheet-number", saved?.number ?? words("head.numberLater"))}
        {field(words("head.date"), "sheet-date", <><Input id="sheet-date" type="datetime-local" step={1} value={form.date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) work.change({ date: next.length === 16 ? `${next}:00` : next }) }} className={cn("mt-1.5", has("date") && PROBLEM_FIELD)} data-testid="sheet-date" />{has("date") && <FieldProblem text={t("problems.date")} testId="problem-date" />}</>)}
        {read(words("head.organization"), "sheet-organization", source.legalEntityName)}
        {goods && field(words("head.warehouse"), "sheet-warehouse", <><select id="sheet-warehouse" value={form.warehouseId ?? ""} disabled={!editable} onChange={(event) => work.change({ warehouseId: event.target.value || null })} className={cn(FIELD, has("warehouseId") && PROBLEM_FIELD)} data-testid="sheet-warehouse"><option value="">{words("head.chooseWarehouse")}</option>{source.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{has("warehouseId") && <FieldProblem text={t("problems.warehouseId")} testId="problem-warehouseId" />}</>)}
        {read(words("head.counterparty"), "sheet-counterparty", source.counterpartyName)}
        {read(words("head.contract"), "sheet-contract", source.contractName)}
        <div><Label>{s(source.document.kind === "sale" ? "saleDocument" : "receiptDocument")}</Label><p className="mt-1.5 flex h-9 items-center"><Link href={`${BOOK_PAGES[source.document.kind]}/${source.document.id}`} className={cn("truncate text-sm font-semibold hover:underline", GO)} data-testid="sheet-source">{source.document.number}, {documentDateText(source.document.date).slice(0, 10)}</Link></p></div>
        {kind === "supplier_return" && read(s("claimAccount"), "sheet-claim", CLAIM_ACCOUNT)}
        {field(words("head.incomingNumber"), "sheet-eqaime", <><Input id="sheet-eqaime" value={form.incomingNumber} disabled={!editable} autoComplete="off" onChange={(event) => work.change({ incomingNumber: event.target.value })} className={cn("mt-1.5", has("incomingNumber") && PROBLEM_FIELD)} data-testid="sheet-eqaime" />{has("incomingNumber") && <FieldProblem text={words("problems.incomingNumber")} testId="problem-incomingNumber" />}</>)}
        {field(words("head.incomingDate"), "sheet-eqaime-date", <Input id="sheet-eqaime-date" type="date" value={form.incomingDate} disabled={!editable} onChange={(event) => work.change({ incomingDate: event.target.value })} className="mt-1.5" data-testid="sheet-eqaime-date" />)}
        {field(s("confirmedOn"), "sheet-confirmed", <Input id="sheet-confirmed" type="date" value={form.confirmedOn} disabled={!editable} onChange={(event) => work.change({ confirmedOn: event.target.value })} className="mt-1.5" data-testid="sheet-confirmed" />)}
        {goods && !source.vatInCost && field(s("vatAccount"), "sheet-vat-account", <><select id="sheet-vat-account" value={form.vatAccount ?? ""} disabled={!editable} onChange={(event) => work.change({ vatAccount: event.target.value || null })} className={cn(FIELD, has("vatAccount") && PROBLEM_FIELD)} data-testid="sheet-vat-account"><option value="" />{source.vatAccounts.map((one) => <option key={one.code} value={one.code}>{one.code} {one.name}</option>)}{form.vatAccount && !source.vatAccounts.some((one) => one.code === form.vatAccount) && <option value={form.vatAccount}>{form.vatAccount}</option>}</select>{has("vatAccount") && <FieldProblem text={s("vatAccountEmpty")} testId="problem-vatAccount" />}</>)}
        {!goods && <label className="flex items-center gap-2.5 self-end pb-2 text-sm"><input type="checkbox" className="size-4" checked={form.restoreVat} disabled={!editable} onChange={(event) => work.change({ restoreVat: event.target.checked })} data-testid="restore-vat" /> {s("restoreVat")}</label>}
        <div className="md:col-span-2">{field(words("head.comment"), "sheet-comment", <Input id="sheet-comment" value={form.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} autoComplete="off" onChange={(event) => work.change({ comment: event.target.value })} className="mt-1.5" data-testid="sheet-comment" />)}</div>
      </section>
      <section className="rounded-xl border bg-card" data-testid="return-lines">
        <div className="flex flex-wrap items-center gap-2 border-b p-3"><h2 className="mr-auto font-semibold">{s("goods")}</h2>
          {editable && goods && <Button variant="outline" size="sm" onClick={work.takeAll} data-testid="sheet-fill"><ListPlus className="size-4" aria-hidden /> {s(source.document.kind === "sale" ? "fillBySale" : "fillByReceipt")}</Button>}
          {editable && goods && free.length > 0 && <label className="flex items-center gap-1.5 text-sm"><Plus className="size-4" aria-hidden /><select value="" aria-label={s("add")} onChange={(event) => { const lineNo = Number(event.target.value); if (lineNo) setAdded((before) => [...before, lineNo]) }} className="h-9 max-w-64 rounded-lg border border-input bg-background px-2" data-testid="sheet-add"><option value="">{s("add")}</option>{free.map((one) => <option key={one.line.lineNo} value={one.line.lineNo}>{one.line.itemName}</option>)}</select></label>}
        </div>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
            <th className={TH}>N</th><th className={TH}>{s("item")}</th><th className={cn(TH, "text-right")}>{s("quantity")}</th>
            {seesSums && <>{!goods && <th className={cn(TH, "text-right")}>{s("priceBefore")}</th>}<th className={cn(TH, "text-right")}>{s(goods ? "price" : "priceAfter")}</th><th className={cn(TH, "text-right")}>{s("amount")}</th><th className={TH}>{s("rate")}</th><th className={cn(TH, "text-right")}>{s("vat")}</th>{!goods && <th className={cn(TH, "text-right")}>{s("totalBefore")}</th>}<th className={cn(TH, "text-right")}>{s(goods ? "total" : "totalAfter")}</th></>}
            {showCost && <th className={cn(TH, "text-right")}>{s("cost")}</th>}{accounts.map((one) => <th key={one.key} className={TH}>{s(`accounts.${one.key}` as never)}</th>)}{goods && editable && <th className="w-10" />}
          </tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={16} className="px-3 py-8 text-center text-muted-foreground" data-testid="sheet-no-lines">{s("noLines")}</td></tr>}
            {rows.map((one, index) => {
              const { line, figures } = one, problem = work.problemOf(line.lineNo)?.problem ?? one.problem
              return (
                <tr key={line.lineNo} className="border-b last:border-b-0" data-testid={`sheet-line-${line.lineNo}`}>
                  <td className="px-3 py-1.5 tabular-nums">{index + 1}</td><td className="min-w-44 px-3 py-1.5 font-medium">{line.itemName}{problem && <span className="block text-xs font-semibold text-red-700 dark:text-red-300" role="alert" data-testid={`problem-line-${line.lineNo}`}>{t(`problems.${problem}`, { left: plainQuantity(line.quantity), unit: line.unit })}</span>}</td>
                  <td className="px-3 py-1.5 text-right">{goods ? <span className="inline-flex items-center gap-1.5"><Input value={one.typed} inputMode="decimal" disabled={!editable} aria-label={`${s("quantity")}: ${line.itemName}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => work.type(line.lineNo, event.target.value)} className={cn("h-9 w-24 text-right tabular-nums", problem && PROBLEM_FIELD)} data-testid={`sheet-quantity-${line.lineNo}`} />{line.unit}</span> : <span className="whitespace-nowrap tabular-nums">{plainQuantity(line.quantity)} {line.unit}</span>}</td>
                  {seesSums && <>
                    {!goods && <td className={NUMBER}>{price(line.price)}</td>}
                    <td className={NUMBER}>{goods ? price(line.price) : <Input value={one.typed} inputMode="decimal" disabled={!editable} aria-label={`${s("priceAfter")}: ${line.itemName}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => work.type(line.lineNo, event.target.value)} className={cn("ml-auto h-9 w-28 text-right tabular-nums", problem && PROBLEM_FIELD)} data-testid={`sheet-price-${line.lineNo}`} />}</td>
                    <td className={NUMBER}>{figures ? figure(figures.amount) : ""}</td><td className="whitespace-nowrap px-3 py-1.5">{words(`rates.${line.vatRate}` as never)}</td><td className={NUMBER}>{figures ? figure(figures.vatEntry) : ""}</td>
                    {!goods && <td className={NUMBER}>{figure(line.total)}</td>}<td className={cn(NUMBER, "font-semibold")}>{figures ? figure(figures.total) : ""}</td>
                  </>}
                  {showCost && <td className={NUMBER}>{costOf(line.lineNo) === null ? "" : figure(costOf(line.lineNo)!)}</td>}
                  {accounts.map((account) => <td key={account.key} className="px-3 py-1.5"><AccountCode code={account.of(line.itemId)} name={taken.names[account.of(line.itemId) ?? ""]} testId={`sheet-${account.key}-${line.lineNo}`} /></td>)}
                  {goods && editable && <td className="px-2 text-right"><Button variant="ghost" size="sm" aria-label={s("remove", { item: line.itemName })} title={s("remove", { item: line.itemName })} onClick={() => { setAdded((before) => before.filter((no) => no !== line.lineNo)); work.type(line.lineNo, "0") }} data-testid={`sheet-remove-${line.lineNo}`}><X className="size-4" aria-hidden /></Button></td>}
                </tr>
              )
            })}
          </tbody>
          {rows.length > 0 && seesSums && <tfoot><tr className="border-t bg-muted/30 font-semibold"><td /><td className="px-3 py-2">{s("whole")}</td><td />{!goods && <td />}<td /><td className={NUMBER}>{figure(sum("amount"))}</td><td /><td className={NUMBER}>{figure(sum("vat"))}</td>{!goods && <td className={NUMBER}>{figure(money(rows.reduce((all, one) => all + toUnits(one.line.total, SCALE.money), 0n)))}</td>}<td className={NUMBER} data-testid="sheet-total">{figure(sum("total"))}</td>{showCost && <td className={NUMBER}>{figure(cost)}</td>}{accounts.map((one) => <td key={one.key} />)}{goods && editable && <td />}</tr></tfoot>}
        </table></div>
        {has("lines") && <div className="px-3 pb-3"><FieldProblem text={t("problems.lines")} testId="problem-lines" /></div>}
        {!goods && seesSums && <p className="flex items-baseline justify-end gap-3 border-t p-3 text-sm"><span className="text-muted-foreground">{t("difference")}</span><b className="text-lg tabular-nums" data-testid="sheet-difference">{figure(totals.total)}</b></p>}
      </section>
    </SettingsPage>
  )
}
