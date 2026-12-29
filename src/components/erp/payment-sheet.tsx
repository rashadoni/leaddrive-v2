"use client"

/**
 * A document of money as the program's own form (ERP card 032, rules D-04–D-08, D-10–D-12): «Реквизиты платежа» on the left,
 * the accounts and «Погашение задолженности» on the right, «Разбить платеж» as a table of lines, every kind of operation
 * of the first version in its list.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, NotebookText, Plus, Save, Split, Trash2, Undo2, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { useContractText } from "@/components/erp/document-contract"
import { entriesAddress } from "@/components/erp/document-entries"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { InvoiceField } from "@/components/erp/sale-invoice-field"
import { ChartChoice, figure, useGlance, useOperationName, usePlaceName } from "@/components/erp/payment-parts"
import type { DraftLine, FormField, PaymentWork } from "@/components/erp/payment-state"
import { PrintCommand } from "@/components/erp/print-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CASH_DESK } from "@/lib/erp/account-rules"
import { VAT_RATES, type VatRate } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { cashItemOf, comesIn, type MoneyOperation } from "@/lib/erp/money-documents"
import { asksParty, DEPOSIT_VAT_ACCOUNT, isBank, PURPOSE_MAX, REPAY_WAYS, VAT_KINDS, type RepayWay, type VatKind } from "@/lib/erp/payments"
import { cn } from "@/lib/utils"

const SELECT = "mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-60"
type Lead = "write" | "post"

export function PaymentSheet({ work, looks, back, onWrite, onPress }: {
  work: PaymentWork; looks: ReactNode; back: { href: string; label: string }; onWrite: (how: Lead, then: "stay" | "close") => void; onPress: (action: "unpost" | "mark" | "unmark") => void
}) {
  const t = useTranslations("erpWork.payment")
  const s = useTranslations("erpWork.payment.sheet")
  const words = useTranslations("erpDocuments")
  const operationName = useOperationName()
  const { kind, start, saved, form, operation, op, settles, editable, busy, failed, marked, posted, commands, change, changeLine, has, total } = work
  const into = comesIn(kind), bank = isBank(kind)
  const placeName = usePlaceName(start.accounts)
  const [divided, setDivided] = useState(form.lines.length > 1)
  const table = Boolean(settles) && (divided || form.lines.length > 1)
  const line = form.lines[0]
  const ours = start.accounts.filter((one) => (one.legalEntityId ?? form.legalEntityId) === form.legalEntityId || one.id === form.bankAccountId)
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const said = (field: FormField, at?: number) => (has(field, at) ? <FieldProblem text={t(problemKey(work, field, at))} testId={`problem-${field}`} /> : null)
  const field = (name: string, id: string, content: ReactNode, wide = false) => <div className={cn(wide && "@[34rem]:col-span-2")}><Label htmlFor={id}>{name}</Label>{content}</div>
  const tick = (name: "vatFromDeposit" | "vatPayment" | "vatDue" | "bankConfirmed", testId: string) => (
    <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={form[name]} disabled={!editable} onChange={(event) => (name === "vatFromDeposit" ? work.takeFromDeposit(event.target.checked) : change({ [name]: event.target.checked }))} className="size-4 shrink-0" data-testid={testId} />{s(name === "vatFromDeposit" && into ? "vatToDeposit" : name)}</label>
  )
  const usualArticle = operation ? cashItemOf(operation) : null
  const article = form.cashFlowItemId === undefined ? (usualArticle ? `supplied:${usualArticle}` : "") : form.cashFlowItemId ?? ""
  const moneyRule = start.rules.money[bank ? form.bankAccountId ?? "" : CASH_DESK] ?? ""
  return (
    <SettingsPage back={back} title={saved
      ? <span className={cn(marked && "text-muted-foreground line-through")} data-testid="payment-title">{t(`documents.${kind}`)} <span className="sm:whitespace-nowrap">{words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}</span></span>
      : <span data-testid="payment-title">{s("creating", { document: t(`documents.${kind}`) })}</span>} actions={(
      <div className="flex flex-wrap gap-2" data-testid="payment-sheet-commands">
        {can("post") && <Button disabled={busy} onClick={() => onWrite("post", "close")} data-testid="command-postAndClose">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {words("commands.postAndClose")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => onWrite("write", "stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("post") && <Button variant="outline" disabled={busy} onClick={() => onWrite("post", "stay")} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
        {can("unpost") && <Button variant="outline" disabled={busy} onClick={() => onPress("unpost")} data-testid="command-unpost"><Undo2 className="size-4" aria-hidden /> {words("commands.unpost")}</Button>}
        {can("mark") && <Button variant="outline" disabled={busy} onClick={() => onPress("mark")} data-testid="command-mark"><Trash2 className="size-4" aria-hidden /> {words("commands.mark")}</Button>}
        {can("unmark") && <Button variant="outline" disabled={busy} onClick={() => onPress("unmark")} data-testid="command-unmark"><Undo2 className="size-4" aria-hidden /> {words("commands.unmark")}</Button>}
        {saved && !marked && <PrintCommand kind={kind} id={saved.id} />}
        {saved && posted && <Button asChild variant="outline" data-testid="command-entries"><Link href={entriesAddress(saved.id)}><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <span className={cn("rounded-full px-2.5 py-0.5 text-sm font-semibold", posted ? "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300" : "bg-muted text-muted-foreground")} data-testid="payment-state">{words(`states.${saved.state}`)}</span> : <span />}{looks}</div>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="payment-failed">{failed}</p>}
      {operation && !op?.moves && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="moves-nothing">{t(`twins.${operation}` as never)}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" data-testid="payment-sheet">
        <section className="@container rounded-xl border bg-card p-4 md:p-5">
          <h2 className="mb-3 font-semibold">{s("details")}</h2>
          <div className="grid gap-4 @[34rem]:grid-cols-2">
            {!bank && field(s("number"), "sheet-number", <Input id="sheet-number" value={saved?.number ?? ""} placeholder={words("head.numberLater")} readOnly className="mt-1.5 bg-muted/40 tabular-nums" data-testid="sheet-number" />)}
            {field(s("date"), "sheet-date", <Input id="sheet-date" type="datetime-local" step={1} value={form.date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) change({ date: next.length === 16 ? `${next}:00` : next.slice(0, 19) }) }} className="mt-1.5 tabular-nums" data-testid="sheet-date" />)}
            {field(s("operation"), "sheet-operation", <><select id="sheet-operation" value={operation ?? ""} disabled={!editable} onChange={(event) => event.target.value && work.chooseOperation(event.target.value as MoneyOperation)} className={cn(SELECT, has("operation") && PROBLEM_FIELD)} data-testid="sheet-operation"><option value="">{s("chooseOperation")}</option>{work.operations.map((one) => <option key={one} value={one}>{operationName(kind, one)}</option>)}</select>{said("operation")}</>)}
            {bank && <>{field(s("paperNumber"), "sheet-paper", <Input id="sheet-paper" value={form.paperNumber} disabled={!editable} maxLength={40} onChange={(event) => change({ paperNumber: event.target.value })} className="mt-1.5" autoComplete="off" data-testid="sheet-paperNumber" />)}
              {field(s("paperDate"), "sheet-paper-date", <Input id="sheet-paper-date" type="date" value={form.paperDate} disabled={!editable} onChange={(event) => change({ paperDate: event.target.value })} className="mt-1.5 tabular-nums" data-testid="sheet-paperDate" />)}</>}
            {operation && asksParty(operation) && field(s(into ? (bank ? "payer" : "party") : "payee"), "document-counterparty", <><CounterpartyPicker form={{ counterpartyName: form.counterpartyName }} disabled={!editable} invalid={has("counterpartyId")} onPick={(one) => work.chooseParty({ id: one.id, name: one.name })} />{said("counterpartyId")}</>)}
            {op?.person && field(s("employee"), "sheet-person", <><select id="sheet-person" value={form.personId ?? ""} disabled={!editable} onChange={(event) => { const one = start.people.find((own) => own.id === event.target.value); change({ personId: one?.id ?? null, personName: one?.name ?? "" }) }} className={cn(SELECT, has("personId") && PROBLEM_FIELD)} data-testid="sheet-personId"><option value="">{s("chooseEmployee")}</option>{form.personId && !start.people.some((one) => one.id === form.personId) && <option value={form.personId}>{form.personName}</option>}{start.people.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{said("personId")}</>)}
            {table && operation === "customer_payment" && <InvoiceOfPayment work={work} />}
            {op?.other && field(s(op.other === "ourBank" ? "accountTo" : "bankAccount"), "sheet-other", <><select id="sheet-other" value={form.otherBankAccountId ?? ""} disabled={!editable} onChange={(event) => change({ otherBankAccountId: event.target.value || null })} className={cn(SELECT, has("otherBankAccountId") && PROBLEM_FIELD)} data-testid="sheet-otherBankAccountId"><option value="">{s("chooseAccount")}</option>{ours.filter((one) => op.other !== "ourBank" || one.id !== form.bankAccountId).map((one) => <option key={one.id} value={one.id}>{placeName(one.id, true)}</option>)}</select>{said("otherBankAccountId")}</>)}
            {field(s("sum"), "sheet-sum", <>
              {table ? <Input id="sheet-sum" value={total === null ? "" : figure(total)} readOnly className="mt-1.5 bg-muted/40 text-right tabular-nums" data-testid="sheet-amount" />
                : <Input id="sheet-sum" value={settles ? line.amount : form.amount} inputMode="decimal" maxLength={20} disabled={!editable} onChange={(event) => (settles ? changeLine(line.key, { amount: event.target.value }) : change({ amount: event.target.value }))} className={cn("mt-1.5 text-right tabular-nums", has("amount", 1) && PROBLEM_FIELD)} autoComplete="off" data-testid="sheet-amount" />}
              {!table && said("amount", 1)}
              {settles && editable && <button type="button" onClick={() => { if (table) { if (form.lines.length === 1) setDivided(false) } else { setDivided(true); work.addLine() } }} disabled={table && form.lines.length > 1} className="mt-1 inline-flex min-h-7 items-center gap-1.5 text-sm font-medium text-orange-800 hover:underline disabled:text-muted-foreground disabled:no-underline dark:text-orange-300" data-testid="divide-payment"><Split className="size-3.5" aria-hidden /> {s("divide")}</button>}
            </>)}
            {settles && !table && <LineFields work={work} line={line} no={1} part="details" />}
            {op?.counter && <>
              {field(s(into ? "credit" : "debit"), "sheet-counter", <div className="mt-1.5"><ChartChoice small work={work} value={form.costAccount} onPick={(costAccount) => change({ costAccount })} label={s(into ? "credit" : "debit")} invalid={has("costAccount")} testId="sheet-costAccount" />{said("costAccount")}</div>)}
              {field(s("costItem"), "sheet-costItem", <select id="sheet-costItem" value={form.costItemId ?? ""} disabled={!editable} onChange={(event) => change({ costItemId: event.target.value || null })} className={SELECT} data-testid="sheet-costItemId"><option value="" />{start.costItems.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>)}
            </>}
            {field(s(into ? "articleIn" : "articleOut"), "sheet-article", <select id="sheet-article" value={article} disabled={!editable} onChange={(event) => change({ cashFlowItemId: event.target.value || null })} className={SELECT} data-testid="sheet-article"><option value="" />{start.items.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>)}
            {bank ? field(s("purpose"), "sheet-purpose", <Input id="sheet-purpose" value={work.purpose} disabled={!editable} maxLength={PURPOSE_MAX} onChange={(event) => change({ purpose: event.target.value })} className="mt-1.5" autoComplete="off" data-testid="sheet-purpose" />, true) : (
              <fieldset className="grid gap-4 rounded-lg border p-3 @[34rem]:col-span-2 @[34rem]:grid-cols-3"><legend className="px-1 text-sm font-medium">{s("printed")}</legend>
                {(["person", "basis", "attached"] as const).map((one) => <div key={one}><Label htmlFor={`sheet-${one}`}>{s(one === "person" ? (into ? "from" : "to") : one)}</Label><Input id={`sheet-${one}`} value={form.orderWords[one]} disabled={!editable} maxLength={200} onChange={(event) => change({ orderWords: { ...form.orderWords, [one]: event.target.value } })} className="mt-1.5" autoComplete="off" data-testid={`sheet-${one}`} /></div>)}
              </fieldset>
            )}
            {field(s("comment"), "sheet-comment", <Input id="sheet-comment" value={form.comment} disabled={!editable} maxLength={1000} onChange={(event) => change({ comment: event.target.value })} className="mt-1.5" autoComplete="off" data-testid="sheet-comment" />, true)}
          </div>
        </section>
        <section className="@container rounded-xl border bg-card p-4 md:p-5">
          <h2 className="mb-3 font-semibold">{s("accounts")}</h2>
          <div className="grid gap-4 @[34rem]:grid-cols-2">
            {field(s("moneyAccount"), "sheet-money", <div className="mt-1.5"><ChartChoice small work={work} value={form.moneyAccount} usual={moneyRule} onPick={(moneyAccount) => change({ moneyAccount })} label={s("moneyAccount")} testId="sheet-moneyAccount" /></div>)}
            {field(s("organization"), "sheet-organization", <><select id="sheet-organization" value={form.legalEntityId} disabled={!editable} onChange={(event) => work.chooseOrganization(event.target.value)} className={cn(SELECT, has("legalEntityId") && PROBLEM_FIELD)} data-testid="sheet-organization"><option value="">{words("head.chooseOrganization")}</option>{start.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{has("legalEntityId") && <FieldProblem text={words("problems.legalEntityId")} />}</>)}
            {bank && field(s("bankAccount"), "sheet-bank", <><select id="sheet-bank" value={form.bankAccountId ?? ""} disabled={!editable} onChange={(event) => change({ bankAccountId: event.target.value || null })} className={cn(SELECT, has("bankAccountId") && PROBLEM_FIELD)} data-testid="sheet-bankAccountId"><option value="">{s("chooseAccount")}</option>{ours.map((one) => <option key={one.id} value={one.id}>{placeName(one.id, true)}</option>)}</select>{said("bankAccountId")}</>, true)}
            {settles && !table && <LineFields work={work} line={line} no={1} part="accounts" />}
          </div>
          {bank && <div className="mt-4 grid gap-1 border-t pt-3">{tick("vatFromDeposit", "sheet-vatFromDeposit")}{work.divided && <DepositOfSheet work={work} />}{tick("vatPayment", "sheet-vatPayment")}{tick("vatDue", "sheet-vatDue")}{tick("bankConfirmed", "sheet-bankConfirmed")}</div>}
          <div className="mt-4 border-t pt-3 text-sm text-muted-foreground">{words("head.responsible")}: <span className="text-foreground">{saved?.authorName ?? ""}</span></div>
        </section>
        {table && (
          <section className="rounded-xl border bg-card xl:col-span-2" data-testid="payment-lines">
            <div className="relative overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"><th className="w-10 px-3 py-2.5">{words("lines.no")}</th>{(["contract", "sum", "vatRate", "vatKind", "vatAmount", "repay", "document", "debtAccount", "advanceAccount"] as const).map((one) => <th key={one} className="px-2 py-2.5">{s(one)}</th>)}<th /></tr></thead>
              <tbody>{form.lines.map((one, index) => (
                <tr key={one.key} className="border-b align-top last:border-b-0" data-line={index + 1}><td className="px-3 pb-2 pt-4 tabular-nums text-muted-foreground">{index + 1}</td><LineFields work={work} line={one} no={index + 1} part="row" /><td className="px-2 py-2">{editable && form.lines.length > 1 && <Button size="icon" variant="ghost" className="size-9" onClick={() => work.removeLine(one.key)} title={words("lines.remove")} data-testid={`line-remove-${index + 1}`}><X className="size-4" aria-hidden /><span className="sr-only">{words("lines.remove")}</span></Button>}</td></tr>
              ))}</tbody>
            </table></div>
            {editable && <div className="border-t p-3"><Button variant="outline" size="sm" className="min-h-9" onClick={work.addLine} data-testid="line-add"><Plus className="size-4" aria-hidden /> {words("lines.add")}</Button></div>}
          </section>
        )}
      </div>
    </SettingsPage>
  )
}

const PROBLEM_KEYS: Partial<Record<FormField, string>> = { counterpartyId: "counterpartyId", contractId: "contractId", vatKind: "vatKind", settlementDocumentId: "settlementDocumentId", bankAccountId: "bankAccountId", otherBankAccountId: "otherBankAccountId", costAccount: "costAccount", vatAmount: "vatAmount", operation: "operation" }
function problemKey(work: PaymentWork, field: FormField, line?: number) {
  const problem = work.problemOf(field, line)
  if (problem === "number") return "problems.number" as never
  if (problem === "same") return "problems.sameAccount" as never
  return `problems.${field === "amount" ? "amount" : PROBLEM_KEYS[field] ?? "amount"}` as never
}

/** Under the tick: which deposit account it is, when there is a choice, and how much of the payment goes through 224.04.1 (rules D-31, D-31a, D-31b). */
function DepositOfSheet({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const s = useTranslations("erpWork.payment.sheet")
  const { form, deposits, editable, places, has } = work
  const share = places.find((one) => one.id === form.otherBankAccountId)?.amount
  return (
    <div className="mb-1.5 ml-6 grid gap-1.5 text-sm" data-testid="sheet-deposit">
      {deposits.length === 0 && !form.otherBankAccountId ? <p className="text-muted-foreground">{t("noDeposit")} <Link href="/accounting/settings/money" className="font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("addAccount")}</Link></p>
        : <select aria-label={s("depositAccount")} value={form.otherBankAccountId ?? ""} disabled={!editable || deposits.length < 2} onChange={(event) => work.change({ otherBankAccountId: event.target.value || null })} className={cn(SELECT, "mt-0", has("otherBankAccountId") && PROBLEM_FIELD)} data-testid="sheet-depositAccount">
          <option value="">{s("chooseAccount")}</option>{deposits.map((one) => <option key={one.id} value={one.id}>{`${one.bankName}, ${one.accountNumber}`}</option>)}
        </select>}
      {share && <p className="text-muted-foreground" data-testid="sheet-deposit-share">{t(comesIn(work.kind) ? "toDepositAccount" : "fromDepositAccount", { account: DEPOSIT_VAT_ACCOUNT, sum: `${figure(share)} ₼` })}</p>}
      {has("otherBankAccountId") && <FieldProblem text={t("problems.depositAccount")} testId="problem-otherBankAccountId" />}
    </div>
  )
}

/** «Счет на оплату» of money that came (rule CH-04): of the CRM's invoices of this buyer; of a payment the CRM has taken already it is not changed. */
function InvoiceOfPayment({ work }: { work: PaymentWork }) {
  const { form, saved, start, editable, change } = work
  const taken = Boolean(saved ? saved.invoice?.takes : start.crm?.takes)
  return <InvoiceField chosen={form.invoice} counterpartyId={form.counterpartyId ?? ""} disabled={!editable || taken} onPick={(invoice) => change({ invoice, ...(invoice?.counterpartyId && !form.counterpartyId ? { counterpartyId: invoice.counterpartyId, counterpartyName: invoice.counterpartyName } : {}) })} />
}

/** The fields of one line: of an undivided payment they stand in the two halves of the form, of a divided one — in a row. */
function LineFields({ work, line, no, part }: { work: PaymentWork; line: DraftLine; no: number; part: "details" | "accounts" | "row" }) {
  const t = useTranslations("erpWork.payment")
  const s = useTranslations("erpWork.payment.sheet")
  const say = useContractText()
  const { start, op, side, open, contracts, editable, changeLine, has, lineVat } = work
  const glance = useGlance(start.now.slice(0, 10))
  const row = part === "row"
  const put = (next: Partial<DraftLine>) => changeLine(line.key, next)
  const said = (field: FormField) => (has(field, no) ? <FieldProblem text={t(problemKey(work, field, no))} testId={`problem-${field}-${no}`} /> : null)
  const box = (key: string, content: ReactNode, wide = false) => (row ? <td key={key} className={cn("px-2 pb-2", key === "contract" || key === "document" ? "min-w-44" : key === "repay" || key === "vatKind" ? "min-w-40" : "min-w-28")}>{content}</td> : <div key={key} className={cn(wide && "@[34rem]:col-span-2")}><Label htmlFor={`line-${key}-${no}`}>{s(key as never)}</Label>{content}</div>)
  const documents = [...(op?.back ? [...(open?.advances ?? []), ...(open?.paid ?? [])] : open?.debts ?? [])].filter((one) => !line.contractId || one.contractId === line.contractId)
  const rules = start.rules.settlements
  const contract = box("contract", <><select id={`line-contract-${no}`} aria-label={s("contract")} value={line.contractId ?? ""} disabled={!editable} onChange={(event) => put({ contractId: event.target.value || null, settlementDocumentId: null })} className={cn(SELECT, has("contractId", no) && PROBLEM_FIELD)} data-testid={`line-contractId-${no}`}><option value="">{s("chooseContract")}</option>{contracts.map((one) => <option key={one.id} value={one.id}>{say(one)}</option>)}</select>{said("contractId")}</>)
  const sum = row && box("sum", <><Input value={line.amount} aria-label={s("sum")} inputMode="decimal" maxLength={20} disabled={!editable} onChange={(event) => put({ amount: event.target.value })} className={cn("mt-1.5 text-right tabular-nums", has("amount", no) && PROBLEM_FIELD)} autoComplete="off" data-testid={`line-amount-${no}`} />{said("amount")}</>)
  const invoice = !row && work.form.operation === "customer_payment" ? <InvoiceOfPayment key="invoice" work={work} /> : !row && box("invoice", <Input id={`line-invoice-${no}`} value="" placeholder={s("invoiceLater")} disabled className="mt-1.5" data-testid="sheet-invoice" />)
  const rate = box("vatRate", <select id={`line-vatRate-${no}`} aria-label={s("vatRate")} value={line.vatRate} disabled={!editable} onChange={(event) => put({ vatRate: event.target.value as VatRate, vatAmount: null })} className={SELECT} data-testid={`line-vatRate-${no}`}>{VAT_RATES.map((one) => <option key={one} value={one}>{one === "none" ? s("noVat") : `${one}%`}</option>)}</select>)
  const vatKind = box("vatKind", <><select id={`line-vatKind-${no}`} aria-label={s("vatKind")} value={line.vatKind ?? ""} disabled={!editable} onChange={(event) => put({ vatKind: (event.target.value || null) as VatKind | null })} className={cn(SELECT, has("vatKind", no) && PROBLEM_FIELD)} data-testid={`line-vatKind-${no}`}><option value="" />{VAT_KINDS.map((one) => <option key={one} value={one}>{s(`vatKinds.${one}`)}</option>)}</select>{said("vatKind")}</>)
  const vatAmount = box("vatAmount", <><Input id={`line-vatAmount-${no}`} aria-label={s("vatAmount")} value={line.vatAmount ?? figure(lineVat(line) ?? "0")} inputMode="decimal" maxLength={20} disabled={!editable || line.vatRate === "none"} onChange={(event) => put({ vatAmount: event.target.value })} className={cn("mt-1.5 text-right tabular-nums", has("vatAmount", no) && PROBLEM_FIELD)} autoComplete="off" data-testid={`line-vatAmount-${no}`} />{said("vatAmount")}</>)
  const debt = box("debtAccount", <div className="mt-1.5"><ChartChoice small codeOnly={row} work={work} value={line.debtAccount} usual={side === "customer" ? rules.customer : rules.supplier} onPick={(debtAccount) => put({ debtAccount })} label={s("debtAccount")} testId={`line-debtAccount-${no}`} /></div>)
  const advance = box("advanceAccount", <div className="mt-1.5"><ChartChoice small codeOnly={row} work={work} value={line.advanceAccount} usual={side === "customer" ? rules.advanceIn : rules.advanceOut} onPick={(advanceAccount) => put({ advanceAccount })} label={s("advanceAccount")} testId={`line-advanceAccount-${no}`} /></div>)
  const repay = box("repay", <select id={`line-repay-${no}`} aria-label={s("repay")} value={line.repay} disabled={!editable} onChange={(event) => put({ repay: event.target.value as RepayWay, settlementDocumentId: null })} className={SELECT} data-testid={`line-repay-${no}`}>{REPAY_WAYS.map((one) => <option key={one} value={one}>{s(`repays.${one}`)}</option>)}</select>)
  const document = (row || line.repay === "document") && box("document", line.repay !== "document" ? null : <><select id={`line-document-${no}`} aria-label={s("document")} value={line.settlementDocumentId ?? ""} disabled={!editable} onChange={(event) => { const one = documents.find((other) => other.documentId === event.target.value); put({ settlementDocumentId: one?.documentId ?? null, ...(one ? { contractId: one.contractId } : {}) }) }} className={cn(SELECT, has("settlementDocumentId", no) && PROBLEM_FIELD)} data-testid={`line-document-${no}`}><option value="">{s("chooseDocument")}</option>{documents.map((one) => <option key={one.documentId} value={one.documentId}>{glance(one.document)} · {figure("left" in one ? one.left : one.paid)}</option>)}</select>{said("settlementDocumentId")}</>)
  if (row) return <>{contract}{sum}{rate}{vatKind}{vatAmount}{repay}{document}{debt}{advance}</>
  return part === "details" ? <>{contract}{invoice}{rate}{vatKind}{vatAmount}</> : <>{debt}{advance}{repay}{document}</>
}
