"use client"

/**
 * «Ввод остатков» of one section in the program's form (ERP card 042; rules A-79, A-81, A-83–A-85): the head and every column of its table. The VAT of the debts is
 * written here in its own section; the number of the document of settlement is the program's.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, NotebookText, Plus, Save, Trash2, Undo2, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { entriesAddress } from "@/components/erp/document-entries"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { rateText } from "@/components/erp/currency-parts"
import { useContractsOf } from "@/components/erp/opening-debts"
import { OpeningLoad } from "@/components/erp/opening-load"
import { homePage, newRow, typed, useSectionStart, type DraftRow, type OpeningWork } from "@/components/erp/opening-state"
import { figure } from "@/components/erp/payment-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { CURRENCIES, fromCurrency } from "@/lib/erp/currency"
import { VAT_RATES } from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, documentDateText } from "@/lib/erp/documents"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import { BUDGET_ACCOUNT, BUDGET_KINDS, enteredSide, isDebtSection, openingMoment, sideOfSection, vatOfBalance, type BudgetKind, type LineField, type OpeningSection } from "@/lib/erp/opening-balances"
import type { ShownLine } from "@/lib/erp/opening-balances-store"
import { VAT_KINDS, type VatKind } from "@/lib/erp/payments"
import { cn } from "@/lib/utils"

/** A row of the VAT stands on the document of settlement of its debt (rules A-83–A-85): of a supplier's invoice, of a buyer's advance, of a buyer's debt. */
const DEBTS_OF: Partial<Record<OpeningSection, { section: "suppliers" | "customers"; kind: "debt" | "advance" }>> = { vat: { section: "suppliers", kind: "debt" }, advances_vat: { section: "customers", kind: "advance" }, sales_vat: { section: "customers", kind: "debt" } }
const SELECT = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm disabled:opacity-60"
const TH = "px-3 py-2 align-bottom"
const TD = "px-3 py-2 align-top"
type Column = "account" | "counterparty" | "contract" | "settlement" | "paperNumber" | "paperDate" | "vatKind" | "debit" | "credit" | "includesVat" | "wholeVat" | "itemKind" | "vatAccount" | "net" | "vatRate" | "vat" | "advance" | "advanceVat" | "place" | "currency" | "currencyAmount" | "rate" | "sum" | "budgetKind" | "way"
const PARTY: readonly Column[] = ["counterparty", "contract", "settlement", "paperNumber", "paperDate"]
const COLUMNS: Readonly<Record<OpeningSection, readonly Column[]>> = {
  suppliers: ["account", ...PARTY, "vatKind", "currency", "currencyAmount", "rate", "debit", "credit", "includesVat", "wholeVat"], customers: ["account", ...PARTY, "vatKind", "debit", "credit", "includesVat", "wholeVat"],
  vat: [...PARTY, "itemKind", "vatAccount", "net", "vatRate", "vat"], advances_vat: [...PARTY, "vatAccount", "advance", "advanceVat"], sales_vat: [...PARTY, "itemKind", "net", "vatRate", "vat"],
  money: ["account", "place", "currency", "currencyAmount", "rate", "sum"], budget: ["account", "budgetKind", "way", "sum"],
}
const RIGHT: ReadonlySet<Column> = new Set(["currencyAmount", "rate", "debit", "credit", "net", "vat", "advance", "advanceVat", "sum"])
const WIDE: Partial<Record<Column, string>> = { counterparty: "min-w-52", contract: "min-w-44", settlement: "min-w-52", paperNumber: "min-w-28", vatKind: "min-w-44", itemKind: "min-w-36", vatAccount: "min-w-28", vatRate: "min-w-28", place: "min-w-56", currency: "min-w-24", budgetKind: "min-w-44", way: "min-w-36" }

export function OpeningSheet({ work, looks, card, onSaved }: { work: OpeningWork; looks: ReactNode; card: string; onSaved: () => void }) {
  const t = useTranslations("erpWork.opening")
  const s = useTranslations("erpWork.opening.sheet")
  const words = useTranslations("erpDocuments")
  const { section, document, rows, editable, commands, busy, posted, totals } = work
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const columns = COLUMNS[section]
  const debtsOf = DEBTS_OF[section]
  const others = useSectionStart(debtsOf?.section ?? "suppliers", debtsOf ? work.legalEntityId : "")
  const cards = (others.start?.document.lines ?? []).filter((one) => one.debtKind === debtsOf?.kind && one.settlementDocumentId)
  const [loading, setLoading] = useState(false)
  const write = async (how: "write" | "post") => { if (await work.write(how)) onSaved() }
  const press = async (action: "unpost" | "mark") => { if (await work.press(action)) onSaved() }
  const name = s(`sections.${section}`)
  const read = (label: string, id: string, value: string) => <div><Label htmlFor={id}>{label}</Label><Input id={id} value={value} readOnly tabIndex={-1} className="mt-1.5 bg-muted/40 tabular-nums" /></div>
  const debts = isDebtSection(section)
  const sideTotal = (side: "debit" | "credit") => (debts && enteredSide(section, "debt") === side ? totals.debts : totals.advances)
  return (
    <SettingsPage back={{ href: homePage(work.legalEntityId), label: t("assistant.title") }} title={<span data-testid="opening-title">{`${words("kinds.opening_balance")}: ${name}`}</span>} actions={editable && (
      <div className="flex flex-wrap gap-2" data-testid="opening-commands">
        {can("post") && <Button disabled={busy} onClick={() => void write("post")} data-testid="command-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {words("commands.post")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => void write("write")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("unpost") && <Button variant="outline" disabled={busy} onClick={() => void press("unpost")} data-testid="command-unpost"><Undo2 className="size-4" aria-hidden /> {words("commands.unpost")}</Button>}
        {can("mark") && <Button variant="outline" disabled={busy} onClick={() => void press("mark")} data-testid="command-mark"><Trash2 className="size-4" aria-hidden /> {words("commands.mark")}</Button>}
        {posted && document.id && <Button asChild variant="outline"><Link href={entriesAddress(document.id)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{document.id ? <Tag tone={posted ? "good" : "plain"} testId="opening-state">{words(`states.${document.state ?? "draft"}`)}</Tag> : <span />}{looks}</div>
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="opening-failed">{work.failed}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-4" data-testid="opening-head">
        {read(words("head.number"), "sheet-number", document.number || words("head.numberLater"))}{read(words("head.date"), "sheet-date", documentDateText(openingMoment(work.openingOn)))}{read(words("head.organization"), "sheet-organization", document.legalEntityName)}
        <div><Label htmlFor="sheet-comment">{words("head.comment")}</Label><Input id="sheet-comment" value={work.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} autoComplete="off" onChange={(event) => work.setComment(event.target.value)} className="mt-1.5" data-testid="sheet-comment" /></div>
      </section>
      {(section === "sales_vat" || section === "advances_vat") && <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm leading-snug" data-testid="sheet-note">{s(`notes.${section}`)}</p>}
      <section className="rounded-xl border bg-card" data-testid="opening-lines">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3"><h2 className="font-semibold">{name}</h2>
          {editable && (debts ? (
            <div className="flex flex-wrap gap-2">{(["debt", "advance"] as const).map((kind) => <Button key={kind} size="sm" variant="outline" onClick={() => work.add(newRow(section, { debtKind: kind, vatKind: null }))} data-testid={`sheet-add-${kind}`}><Plus className="size-4" aria-hidden /> {s(`add.${section}.${kind}`)}</Button>)}{!loading && <Button size="sm" variant="outline" onClick={() => setLoading(true)} data-testid="open-file">{t("debts.file")}</Button>}</div>
          ) : <Button size="sm" variant="outline" onClick={() => work.add(newRow(section, section === "vat" ? { vatAccount: work.choice.inputVat.goods } : {}))} data-testid="sheet-add"><Plus className="size-4" aria-hidden /> {words("lines.add")}</Button>)}
        </div>
        {loading && editable && <div className="border-b p-3"><OpeningLoad work={work} onClose={() => setLoading(false)} /></div>}
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground"><th className={TH}>N</th>{columns.map((one) => <th key={one} className={cn(TH, RIGHT.has(one) && "text-right")}>{s(`columns.${one}`)}</th>)}{editable && <th className="w-10" />}</tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={columns.length + 2} className="px-3 py-8 text-center text-muted-foreground" data-testid="sheet-no-lines">{s("nothing")}</td></tr>}
            {rows.map((row, index) => <SheetRow key={row.key} work={work} row={row} no={index + 1} columns={columns} card={card} cards={cards} />)}
          </tbody>
        </table></div>
        <div className="flex flex-wrap justify-end gap-x-8 gap-y-1 border-t p-3 text-sm" data-testid="sheet-totals">
          {debts ? (["debit", "credit"] as const).map((side) => <p key={side} className="flex items-baseline gap-3"><span className="text-muted-foreground">{s(`total.${side}`)}</span><b className="text-lg tabular-nums" data-testid={`total-${side}`}>{figure(sideTotal(side))}</b></p>)
            : <p className="flex items-baseline gap-3"><span className="text-muted-foreground">{s("total.sum")}</span><b className="text-lg tabular-nums" data-testid="total-sum">{figure(totals.all)}</b></p>}
        </div>
      </section>
      <p className="text-sm text-muted-foreground">{words("head.responsible")}: <span className="text-foreground">{document.authorName}</span></p>
    </SettingsPage>
  )
}

function SheetRow({ work, row, no, columns, card, cards }: { work: OpeningWork; row: DraftRow; no: number; columns: readonly Column[]; card: string; /** The debts this row may be the VAT of. */ cards: readonly ShownLine[] }) {
  const s = useTranslations("erpWork.opening.sheet")
  const words = useTranslations("erpDocuments")
  const kinds = useTranslations("erpWork.rules.kinds")
  const { section, choice, editable } = work
  const change = (next: Partial<DraftRow>) => work.change(row.key, next)
  const problem = (field: LineField) => {
    const wrong = work.wrongOf(row.key, field)
    return wrong ? <FieldProblem text={s(`problems.${wrong.problem}`)} testId={`problem-${field}-${no}`} /> : null
  }
  const bad = (field: LineField) => cn(work.wrongOf(row.key, field) && PROBLEM_FIELD)
  const debts = isDebtSection(section)
  const side = debts ? enteredSide(section, row.debtKind ?? "debt") : null
  const fixed = Boolean(row.takesPaymentId)
  const sum = (field: "amount" | "vat", label: Column, testId: string, onType?: (text: string) => Partial<DraftRow>, disabled = false) => (
    <><Input value={row[field]} inputMode="decimal" maxLength={20} autoComplete="off" disabled={!editable || fixed || disabled} aria-label={s(`columns.${label}`)} onChange={(event) => change(onType?.(event.target.value) ?? { [field]: event.target.value })} className={cn("ml-auto h-9 w-32 text-right tabular-nums", bad(field))} data-testid={`sheet-${testId}-${no}`} />{problem(field)}</>
  )
  /** The manats of a row in currency follow the rate until a person writes his own. */
  const manats = (label: Column, testId: string) => !row.currency ? sum("amount", label, testId) : <><Input value={work.manatsOf(row)} inputMode="decimal" maxLength={20} autoComplete="off" disabled={!editable} aria-label={s(`columns.${label}`)} onChange={(event) => work.typeManats(row, event.target.value)} className={cn("ml-auto h-9 w-32 text-right tabular-nums", bad("amount"))} data-testid={`sheet-${testId}-${no}`} />{problem("amount")}</>
  const accountOf = () => {
    if (section === "suppliers") return work.accountOfRow(row)
    if (section === "customers") return row.debtKind === "advance" ? choice.accounts.advanceIn : choice.accounts.customer
    if (section === "budget") return BUDGET_ACCOUNT
    return row.place === "cash" ? choice.accounts.cash : row.bankAccountId ? choice.bankAccountCodes[row.bankAccountId] ?? "" : ""
  }
  const withVat = (vatRate: string | null, text = row.amount): Partial<DraftRow> => ({ amount: text, vatRate, vat: work.vatOn(text, vatRate) })
  /** The debt named brings whose it is, its paper and — into empty sums — the VAT inside it. */
  const take = (id: string) => {
    const debt = cards.find((one) => one.settlementDocumentId === id)
    if (!debt) { change({ settlementDocumentId: null, cardNumber: "" }); return }
    const { net, vat } = vatOfBalance({ amount: debt.amount, includesVat: true, wholeVat: false })
    change({
      settlementDocumentId: id, cardNumber: debt.cardNumber, counterpartyId: debt.counterpartyId, counterpartyName: debt.counterpartyName, contractId: debt.contractId, contractName: debt.contractName, paperNumber: debt.paperNumber, paperDate: debt.paperDate,
      ...(row.amount.trim() ? {} : section === "advances_vat" ? { amount: typed(debt.amount) } : { amount: typed(net), vat: typed(vat), vatRate: "18" }),
    })
  }
  const tick = (field: "includesVat" | "wholeVat") => (
    <input type="checkbox" checked={row[field]} disabled={!editable || Boolean(row.currency)} aria-label={s(`columns.${field}`)} onChange={(event) => change({ includesVat: false, wholeVat: false, [field]: event.target.checked })} className="mt-2.5 size-4 accent-primary" data-testid={`sheet-${field}-${no}`} />
  )
  const cell = (column: Column): ReactNode => {
    switch (column) {
      case "account": return <span className="inline-block pt-2 font-semibold tabular-nums" data-testid={`sheet-account-${no}`}>{accountOf()}</span>
      case "counterparty": return <div className="-mt-1.5"><CounterpartyPicker id={`party-${row.key}`} label={s("columns.counterparty")} form={{ counterpartyName: row.counterpartyName }} disabled={!editable || row.used || fixed} invalid={Boolean(work.wrongOf(row.key, "counterpartyId"))} onPick={(party) => change({ counterpartyId: party.id, counterpartyName: party.name, contractId: null, contractName: "", asksContract: false })} />{problem("counterpartyId")}</div>
      case "contract": return <><Contract work={work} row={row} no={no} className={bad("contractId")} />{problem("contractId")}</>
      case "settlement": if (DEBTS_OF[section]) return (
        <select value={row.settlementDocumentId ?? ""} disabled={!editable} aria-label={s("columns.settlement")} onChange={(event) => take(event.target.value)} className={SELECT} data-testid={`sheet-settlement-${no}`}>
          <option value="">{s("cardLater")}</option>{row.settlementDocumentId && !cards.some((one) => one.settlementDocumentId === row.settlementDocumentId) && <option value={row.settlementDocumentId}>{row.cardNumber}</option>}
          {cards.map((one) => <option key={one.settlementDocumentId} value={one.settlementDocumentId ?? ""}>{[one.paperNumber ? `№ ${one.paperNumber}` : one.cardNumber, one.counterpartyName, typed(one.amount)].join(" · ")}</option>)}
        </select>
      ); return <span className="inline-block break-words pt-2 text-muted-foreground tabular-nums">{row.cardNumber || s("cardLater")}</span>
      case "paperNumber": return <><Input value={row.paperNumber} maxLength={40} autoComplete="off" disabled={!editable} aria-label={s("columns.paperNumber")} onChange={(event) => change({ paperNumber: event.target.value })} className={cn("h-9", bad("paperNumber"))} data-testid={`sheet-paperNumber-${no}`} />{problem("paperNumber")}</>
      case "paperDate": return <><Input type="date" value={row.paperDate ?? ""} max={work.openingOn} disabled={!editable} aria-label={s("columns.paperDate")} onChange={(event) => change({ paperDate: event.target.value || null })} className={cn("h-9 w-40 tabular-nums", bad("paperDate"))} data-testid={`sheet-paperDate-${no}`} />{problem("paperDate")}</>
      case "vatKind": return <><select value={row.vatKind ?? ""} disabled={!editable || Boolean(row.currency)} aria-label={s("columns.vatKind")} onChange={(event) => change({ vatKind: (event.target.value || null) as VatKind | null })} className={cn(SELECT, bad("vatKind"))} data-testid={`sheet-vatKind-${no}`}><option value="" />{VAT_KINDS.map((one) => <option key={one} value={one}>{s(`vatKinds.${one}`)}</option>)}</select>{problem("vatKind")}</>
      case "debit": case "credit": return side === column ? manats(column, column) : <span className="block pt-2 text-right text-muted-foreground">—</span>
      case "includesVat": case "wholeVat": return tick(column)
      case "itemKind": return <><select value={row.itemKind ?? ""} disabled={!editable} aria-label={s("columns.itemKind")} onChange={(event) => { const itemKind = event.target.value as ItemKind; change({ itemKind, ...(section === "vat" ? { vatAccount: choice.inputVat[itemKind] ?? row.vatAccount } : {}) }) }} className={cn(SELECT, bad("itemKind"))} data-testid={`sheet-itemKind-${no}`}>{!row.itemKind && <option value="" />}{ITEM_KINDS.map((one) => <option key={one} value={one}>{kinds(`${one}.name`)}</option>)}</select>{problem("itemKind")}</>
      case "vatAccount":
        if (section === "advances_vat") return <span className="inline-block pt-2 font-semibold">{row.vatAccount}</span>
        return <><select value={row.vatAccount ?? ""} disabled={!editable} aria-label={s("columns.vatAccount")} title={choice.vatAccounts.find((one) => one.code === row.vatAccount)?.name} onChange={(event) => change({ vatAccount: event.target.value || null })} className={cn(SELECT, bad("vatAccount"))} data-testid={`sheet-vatAccount-${no}`}>{!row.vatAccount && <option value="" />}{choice.vatAccounts.map((one) => <option key={one.code} value={one.code}>{one.code}</option>)}</select>{problem("vatAccount")}</>
      case "net": return sum("amount", column, "net", (text) => withVat(row.vatRate, text))
      case "vatRate": return <select value={row.vatRate ?? "18"} disabled={!editable} aria-label={s("columns.vatRate")} onChange={(event) => change(withVat(event.target.value))} className={SELECT} data-testid={`sheet-vatRate-${no}`}>{VAT_RATES.map((one) => <option key={one} value={one}>{words(`rates.${one}`)}</option>)}</select>
      case "vat": return sum("vat", column, "vat")
      case "advance": return sum("amount", column, "advance")
      case "advanceVat": return <span className="block pt-2 text-right tabular-nums" data-testid={`sheet-advanceVat-${no}`}>{typed(work.vatOfRow(row)) || "0,00"}</span>
      case "place": return <><select value={row.place === "cash" ? "cash" : row.bankAccountId ?? ""} disabled={!editable} aria-label={s("columns.place")} onChange={(event) => { const currency = choice.bankAccounts.find((one) => one.id === event.target.value)?.currency ?? ""; change({ place: event.target.value === "cash" ? "cash" : "bank", bankAccountId: event.target.value === "cash" ? null : event.target.value || null, ...(currency === row.currency ? {} : { currency, currencyAmount: "", own: undefined }) }) }} className={cn(SELECT, bad("place"), bad("bankAccountId"))} data-testid={`sheet-place-${no}`}><option value="" />{choice.bankAccounts.map((one) => <option key={one.id} value={one.id}>{[one.name, one.number].filter(Boolean).join(" · ")}</option>)}<option value="cash">{s("cash")}</option></select>{problem("bankAccountId") ?? problem("place")}</>
      case "sum": return manats(column, "sum")
      case "currency": return section === "money" ? <span className="inline-block pt-2" data-testid={`sheet-currency-${no}`}>{row.currency || BOOKS_CURRENCY}</span>
        : <select value={row.currency} disabled={!editable || row.used} aria-label={s("columns.currency")} onChange={(event) => work.setCurrency(row, event.target.value)} className={SELECT} data-testid={`sheet-currency-${no}`}><option value="">{BOOKS_CURRENCY}</option>{CURRENCIES.map((one) => <option key={one} value={one}>{one}</option>)}</select>
      case "currencyAmount": return row.currency ? <><Input value={row.currencyAmount} inputMode="decimal" maxLength={20} autoComplete="off" disabled={!editable} aria-label={s("columns.currencyAmount")} onChange={(event) => work.typeCurrency(row, event.target.value)} className={cn("ml-auto h-9 w-32 text-right tabular-nums", bad("currencyAmount"))} data-testid={`sheet-currencyAmount-${no}`} />{problem("currencyAmount")}</> : <span className="block pt-2 text-right text-muted-foreground">—</span>
      case "rate": { const rate = row.currency ? fromCurrency(work.lineOf(row)) : null; return <span className="block pt-2 text-right tabular-nums text-muted-foreground" data-testid={`sheet-rate-${no}`}>{rate ? rateText(rate).slice(0, 7) : "—"}</span> }
      case "budgetKind": return <select value={row.budgetKind ?? "tax"} disabled={!editable} aria-label={s("columns.budgetKind")} onChange={(event) => change({ budgetKind: event.target.value as BudgetKind })} className={SELECT} data-testid={`sheet-budgetKind-${no}`}>{BUDGET_KINDS.map((one) => <option key={one} value={one}>{s(`budgetKinds.${one}`)}</option>)}</select>
      case "way": return <select value={row.place === "overpaid" ? "overpaid" : "owed"} disabled={!editable} aria-label={s("columns.way")} onChange={(event) => change({ place: event.target.value as "owed" | "overpaid" })} className={SELECT} data-testid={`sheet-way-${no}`}>{(["owed", "overpaid"] as const).map((one) => <option key={one} value={one}>{s(`ways.${one}`)}</option>)}</select>
    }
  }
  return (
    <tr className={cn("border-b align-top last:border-b-0", card && card === row.settlementDocumentId && "bg-primary/8")} data-testid={`sheet-line-${no}`} data-card={row.settlementDocumentId ?? undefined}>
      <td className="px-3 pt-4 tabular-nums text-muted-foreground">{no}</td>
      {columns.map((column) => <td key={column} className={cn(TD, WIDE[column])}>{cell(column)}</td>)}
      {editable && <td className="px-2 py-2">{!row.used && <Button size="icon" variant="ghost" className="size-9" aria-label={words("lines.remove")} title={words("lines.remove")} onClick={() => work.remove(row.key)} data-testid={`sheet-remove-${no}`}><X className="size-4" aria-hidden /></Button>}</td>}
    </tr>
  )
}

/** «Договор»: the open contracts of the counterparty; with none the program puts «Без договора» itself. */
function Contract({ work, row, no, className }: { work: OpeningWork; row: DraftRow; no: number; className: string }) {
  const s = useTranslations("erpWork.opening.sheet")
  const contracts = useContractsOf(sideOfSection(work.section), work.legalEntityId, row.counterpartyId)
  const open = (contracts ?? []).filter((one) => (one.currency ?? BOOKS_CURRENCY) === (row.currency || BOOKS_CURRENCY) && (!one.closed || one.id === row.contractId))
  return (
    <select value={row.contractId ?? ""} disabled={!work.editable || row.used || !row.counterpartyId} aria-label={s("columns.contract")} onChange={(event) => work.change(row.key, { contractId: event.target.value || null })} className={cn(SELECT, className)} data-testid={`sheet-contract-${no}`}>
      <option value="">{row.counterpartyId && contracts && !open.length ? s("noContract") : ""}</option>{!contracts && row.contractId && <option value={row.contractId}>{row.contractName}</option>}{open.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
    </select>
  )
}
