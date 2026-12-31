"use client"

/**
 * «Kimə borcumuz var?», «Kim bizə borcludur?» (ERP card 042; rules A-79, A-80, A-83–A-85, CH-08): each unpaid invoice and each advance in a row of its own, for the
 * payments of the next months to find it. The VAT inside a debt is one tap; whether it is still to be taken — another.
 */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Plus, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { CurrencySums, CurrencyTags, RateChange, RateNote, RowCurrency } from "@/components/erp/opening-currency"
import { OpeningLoad } from "@/components/erp/opening-load"
import { BackToOpening, Next, Page, SectionFoot, SectionHead, StateTag, unbroken, useWholeDay, Writes } from "@/components/erp/opening-parts"
import { asksVat, newRow, typed, vatModeOf, type DraftRow, type OpeningWork, type VatMode } from "@/components/erp/opening-state"
import { sumIn } from "@/components/erp/currency-parts"
import { GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { erpRequest, warehouseRequest } from "@/components/erp/request"
import { Badge, BLOCK, Block, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import type { Contract } from "@/lib/erp/contracts"
import { accountInCurrency } from "@/lib/erp/currency"
import { ADVANCES_VAT_ACCOUNT, HELPER_ACCOUNT, totalOf, type DebtKind } from "@/lib/erp/opening-balances"
import type { WaitingPayment } from "@/lib/erp/opening-balances-store"
import { cn } from "@/lib/utils"

export function usePaperName(openingOn: string) {
  const t = useTranslations("erpWork.opening.debts")
  // The year is said when it is another than the day of the balances has; no day is «today» here.
  const { day: said } = useDays()
  const day = (iso: string) => (iso.slice(0, 4) === openingOn.slice(0, 4) ? said(iso) : `${said(iso)} ${iso.slice(0, 4)}`)
  return (row: Pick<DraftRow, "debtKind" | "paperNumber" | "paperDate">) => {
    const of = row.debtKind === "advance" ? "advance" : "invoice"
    const when = row.paperDate ? day(row.paperDate) : ""
    return row.paperNumber ? (when ? t(`paper.${of}NumberDay`, { number: row.paperNumber, day: when }) : t(`paper.${of}Number`, { number: row.paperNumber })) : when ? t(`paper.${of}Day`, { day: when }) : t(`paper.${of}`)
  }
}

export function OpeningDebts({ work, looks, file, card, onSaved }: { work: OpeningWork; looks: ReactNode; file: boolean; card: string; onSaved: () => void }) {
  const t = useTranslations("erpWork.opening.debts")
  const wholeDay = useWholeDay()
  const suppliers = work.section === "suppliers"
  const side = suppliers ? "suppliers" : "customers"
  const [open, setOpen] = useState<string | null>(null)
  const [loading, setLoading] = useState(file)
  const { rows, totals, editable, choice } = work
  const add = (debtKind: DebtKind) => { const row = newRow(work.section, { debtKind, includesVat: true, ...(asksVat(work.section, debtKind) ? { vatWaits: true } : {}) }); work.add(row); setOpen(row.key) }
  const group = (kind: DebtKind) => rows.filter((row) => row.debtKind === kind)
  const advances = group("advance")
  const list = (kind: DebtKind) => group(kind).map((row) => <DebtRow key={row.key} work={work} row={row} card={card} open={open === row.key} onOpen={(is) => setOpen(is ? row.key : null)} />)
  const first = group("debt")[0]
  const vatRow = work.linesOf("debt").find((one) => one.row.vatWaits && isSum(one.line.vat))
  const { accounts } = choice
  const inCurrency = work.linesOf("debt").find((one) => one.line.currency && isSum(one.line.currencyAmount)), foreign = rows.some((row) => row.currency)
  const sumOf = (kind: DebtKind, currency: boolean) => totalOf(work.linesOf(kind).filter((one) => Boolean(one.line.currency) === currency).map((one) => one.line.amount))
  const ahead = work.linesOf("advance")[0]?.line
  const given = ahead ? unbroken(ahead.currency ? sumIn(ahead.currencyAmount, ahead.currency) : manat(ahead.amount)) : ""
  return (
    <Page>
      <BackToOpening organization={work.legalEntityId} />
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <section className={cn(BLOCK, "space-y-4")} data-testid="opening-debts">
          <SectionHead picture={suppliers ? "party" : "sale"} title={t(`${side}.title`)} text={`${wholeDay(work.openingOn)} · ${t(`${side}.text`)}`} looks={looks} tag={<StateTag work={work} />} guide={suppliers ? "openingSuppliers" : "openingCustomers"} />
          {loading && editable && <OpeningLoad work={work} onClose={() => setLoading(false)} />}
          {!rows.length && !loading && <p className="rounded-2xl bg-muted/60 p-4 leading-snug" data-testid="opening-empty">{t(`${side}.empty`)}</p>}
          {group("debt").length > 0 && <div>{(advances.length > 0 || !suppliers) && <GroupHead name={t(`${side}.debts`)} sum={totals.debts} />}<ul className="divide-y border-t">{list("debt")}</ul></div>}
          {advances.length > 0 && <div className="pt-3"><GroupHead name={t(`${side}.advances`)} sum={totals.advances} /><ul className="divide-y border-t">{list("advance")}</ul></div>}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="min-h-11" onClick={() => add("debt")} data-testid="add-debt"><Plus className="size-4" aria-hidden /> {t(`${side}.addDebt`)}</Button>
              <Button variant="outline" className="min-h-11" onClick={() => add("advance")} data-testid="add-advance"><Plus className="size-4" aria-hidden /> {t(`${side}.addAdvance`)}</Button>
              {!loading && <Button variant="outline" className="min-h-11" onClick={() => setLoading(true)} data-testid="open-file">{t("file")}</Button>}
            </div>
          )}
          {!suppliers && editable && <CrmPayments work={work} />}
          <SectionFoot work={work} onSaved={onSaved} label={isSum(totals.debts) ? t("post", { sum: unbroken(manat(totals.debts)) }) : t("postPlain")}
            total={<><span className="text-muted-foreground">{t(`${side}.total`)}</span><b className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="total-debts">{manat(totals.debts)}</b><CurrencyTags lines={work.linesOf("debt").map((one) => one.line)} /></>} />
        </section>
        <div className="grid gap-4">
          <Next steps={suppliers ? [
            { id: "pay", picture: "bank", from: "accounting", name: t("suppliers.next.pay"), text: inCurrency ? t("suppliers.next.payCurrency") : first?.paperNumber ? t("suppliers.next.payText", { number: first.paperNumber }) : t("suppliers.next.payPlain") },
            ...(foreign ? [{ id: "currency", picture: "vat", name: t("suppliers.next.abroad"), text: t("suppliers.next.abroadText") }] : []),
            ...(foreign && !vatRow ? [] : [{ id: "vat", picture: "vat", name: t("suppliers.next.vat"), text: vatRow ? t("suppliers.next.vatText", { sum: unbroken(manat(vatRow.line.vat)) }) : t("suppliers.next.vatPlain") }]),
            ...(advances.length ? [{ id: "advance", picture: "receive", name: t("suppliers.next.advance"), text: t("suppliers.next.advanceText", { party: advances[0].counterpartyName || "—", sum: given }) }] : []),
          ] : [
            { id: "pay", picture: "receive", name: t("customers.next.pay"), text: t("customers.next.payText") },
            { id: "advance", picture: "own", name: t("customers.next.advance"), text: advances[0]?.counterpartyName ? t("customers.next.advanceText", { party: advances[0].counterpartyName, sum: unbroken(manat(work.linesOf("advance")[0].line.amount)) }) : t("customers.next.advancePlain") },
          ]} />
          <RateChange work={work} nameOf={(row) => row.counterpartyName || t("nobody")} />
          <Writes rows={suppliers ? [
            { id: "debts", name: t("suppliers.writes.debts"), sum: sumOf("debt", false), debit: HELPER_ACCOUNT, credit: accounts.supplier }, { id: "debts-currency", name: t("suppliers.writes.debtsCurrency"), sum: sumOf("debt", true), debit: HELPER_ACCOUNT, credit: accountInCurrency(accounts.supplier, "USD") },
            { id: "advances", name: t("suppliers.writes.advances"), sum: sumOf("advance", false), debit: accounts.advanceOut, credit: HELPER_ACCOUNT }, { id: "advances-currency", name: t("suppliers.writes.advancesCurrency"), sum: sumOf("advance", true), debit: accountInCurrency(accounts.advanceOut, "USD"), credit: HELPER_ACCOUNT },
            { id: "vat", name: t("suppliers.writes.vat"), sum: totals.vat, debit: choice.inputVat.goods, credit: HELPER_ACCOUNT },
          ] : [
            { id: "debts", name: t("customers.writes.debts"), sum: totals.debts, debit: accounts.customer, credit: HELPER_ACCOUNT }, { id: "advances", name: t("customers.writes.advances"), sum: totals.advances, debit: HELPER_ACCOUNT, credit: accounts.advanceIn },
            { id: "vat", name: t("customers.writes.vat"), sum: totals.vat, debit: ADVANCES_VAT_ACCOUNT, credit: HELPER_ACCOUNT },
          ]} />
        </div>
      </div>
    </Page>
  )
}
const GroupHead = ({ name, sum }: { name: string; sum: string }) => <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="text-xl font-extrabold leading-tight">{name}</h2><b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(sum)}</b></div>

/** Who, by which paper, how much is left and what of it is VAT. Opened — whose it is and the paper, too. */
function DebtRow({ work, row, card, open, onOpen }: { work: OpeningWork; row: DraftRow; card: string; open: boolean; onOpen: (is: boolean) => void }) {
  const t = useTranslations("erpWork.opening.debts")
  const paper = usePaperName(work.openingOn)
  const { editable, wrongOf } = work
  const suppliers = work.section === "suppliers"
  const mode = vatModeOf(row)
  const vat = work.vatOfRow(row)
  const waits = !row.currency && asksVat(work.section, row.debtKind) && mode !== "none"
  const [who, contract, amount, date] = [wrongOf(row.key, "counterpartyId"), wrongOf(row.key, "contractId"), wrongOf(row.key, "amount"), wrongOf(row.key, "paperDate")]
  const opened = open || Boolean(who || contract || date)
  const id = `row-${row.key}`
  return (
    <li className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_2.25rem] items-start gap-x-3.5 gap-y-3 py-3.5 @[40rem]:grid-cols-[2.75rem_minmax(0,1fr)_minmax(0,10rem)_minmax(0,10rem)_2.25rem]", card && card === row.settlementDocumentId && "-mx-2 rounded-2xl bg-primary/8 px-2")} data-testid="debt-row" data-card={row.settlementDocumentId ?? undefined}>
      <Badge name={row.counterpartyName || "?"} />
      <div className="min-w-0">
        <b className="block break-words leading-snug" data-testid="debt-party">{row.counterpartyName || t("nobody")}</b><span className="block break-words text-sm leading-snug text-muted-foreground" data-testid="debt-paper">{paper(row)}</span>
        {editable && !opened && <button type="button" onClick={() => onOpen(true)} className={cn("mt-0.5 min-h-7 text-sm font-semibold hover:underline", GO)} data-testid="debt-edit">{t("edit")}</button>}
        {suppliers && editable && <RowCurrency row={row} disabled={row.used} onPick={(currency) => work.setCurrency(row, currency)} />}
        {row.used && <span className="mt-0.5 block text-sm text-muted-foreground" data-testid="debt-used">{t("used")}</span>}
      </div>
      {editable && !row.used ? <Button size="icon" variant="ghost" className="size-9 @[40rem]:col-start-5 @[40rem]:row-start-1 @[40rem]:mt-6" aria-label={t("remove")} title={t("remove")} onClick={() => work.remove(row.key)} data-testid="debt-remove"><X className="size-4" aria-hidden /></Button> : <span className="@[40rem]:col-start-5 @[40rem]:row-start-1" />}
      {row.currency ? <CurrencySums work={work} row={row} id={id} label={t(row.debtKind === "advance" ? "advanceSum" : "leftToPay")} disabled={!editable} className="col-span-3 @[40rem]:col-span-2 @[40rem]:col-start-3" /> : (
      <div className="col-span-3 grid grid-cols-2 gap-x-3 @[40rem]:contents"><div className="min-w-0">
        <Label htmlFor={`${id}-amount`} className="text-[0.82rem] font-normal text-muted-foreground">{t(row.debtKind === "advance" ? "advanceSum" : suppliers ? "leftToPay" : "leftToGet")}</Label>
        <Input id={`${id}-amount`} value={row.amount} inputMode="decimal" maxLength={20} autoComplete="off" disabled={!editable || Boolean(row.takesPaymentId)} onChange={(event) => work.change(row.key, { amount: event.target.value })} className={cn("mt-1 h-11 rounded-xl text-right font-bold tabular-nums", amount && PROBLEM_FIELD)} data-testid="debt-amount" />
        {amount && <FieldProblem text={t(amount.problem === "number" ? "problems.number" : "problems.amount")} testId="problem-amount" />}
      </div>
      <div className="min-w-0">
        <Label htmlFor={`${id}-vat`} className="text-[0.82rem] font-normal text-muted-foreground">{t("vatInside")}</Label>
        <select id={`${id}-vat`} value={mode} disabled={!editable} onChange={(event) => work.setVat(row, event.target.value as VatMode)} className="mt-1 h-11 w-full rounded-xl border border-input bg-card px-2.5 text-right font-bold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" data-testid="debt-vat">
          <option value="inside">{mode === "inside" && isSum(vat) ? typed(vat) : t("vat18Plain")}</option><option value="none">{t("vatNone")}</option>{mode === "whole" && <option value="whole">{t("vatWhole")}</option>}
        </select>
      </div></div>)}
      {row.currency && <RateNote work={work} row={row} className="col-span-full @[40rem]:col-start-2" />}
      {waits && (
        <label className="col-span-3 flex min-h-8 cursor-pointer items-center gap-2.5 text-[0.95rem] font-semibold leading-snug @[40rem]:col-span-2 @[40rem]:col-start-3">
          <Switch checked={row.vatWaits === true} disabled={!editable} onCheckedChange={(on) => work.change(row.key, { vatWaits: on, vatSaid: true })} data-testid="debt-waits" /> {t(suppliers ? "vatWaits" : "vatInBudget")}
        </label>
      )}
      {opened && editable && (
        <div className="col-span-full grid gap-3 rounded-2xl bg-muted/60 p-3.5 @[40rem]:grid-cols-3" data-testid="debt-form">
          <div className="@[40rem]:col-span-3"><Label htmlFor={`${id}-party`}>{t(suppliers ? "supplier" : "buyer")}</Label>
            <CounterpartyPicker id={`${id}-party`} form={{ counterpartyName: row.counterpartyName }} disabled={row.used || Boolean(row.takesPaymentId)} invalid={Boolean(who)} onPick={(party) => work.change(row.key, { counterpartyId: party.id, counterpartyName: party.name, contractId: null, contractName: "", asksContract: false })} />
            {who && <FieldProblem text={t(suppliers ? "problems.supplier" : "problems.buyer")} testId="problem-counterpartyId" />}
          </div>
          <div><Label htmlFor={`${id}-number`}>{t(row.debtKind === "advance" ? "advanceNumber" : "number")}</Label><Input id={`${id}-number`} value={row.paperNumber} maxLength={40} autoComplete="off" onChange={(event) => work.change(row.key, { paperNumber: event.target.value })} className="mt-1.5" data-testid="debt-number" /></div>
          <div><Label htmlFor={`${id}-date`}>{t("date")}</Label><Input id={`${id}-date`} type="date" value={row.paperDate ?? ""} max={work.openingOn} onChange={(event) => work.change(row.key, { paperDate: event.target.value || null })} className={cn("mt-1.5 tabular-nums", date && PROBLEM_FIELD)} data-testid="debt-date" />{date && <FieldProblem text={t("problems.later")} testId="problem-paperDate" />}</div>
          <ContractChoice work={work} row={row} />
          <div className="flex items-end @[40rem]:col-span-3"><Button variant="outline" className="min-h-10 bg-card" onClick={() => onOpen(false)} data-testid="debt-done">{t("done")}</Button></div>
        </div>
      )}
    </li>
  )
}

/** «Договор»: the only one stands by itself, and nobody is asked; of several a person chooses (rule A-59). */
export function useContractsOf(side: "supplier" | "customer", organization: string, party: string | null) {
  const [read, setRead] = useState<{ of: string; contracts: Contract[] } | null>(null)
  const of = `${side}|${organization}|${party ?? ""}`
  useEffect(() => {
    if (!party) return
    let live = true
    warehouseRequest<{ contracts: Contract[] }>(`/contracts?${new URLSearchParams({ kind: side, organization, counterparty: party }).toString()}`).then((answer) => { if (live) setRead({ of, contracts: answer.contracts }) }).catch(() => { if (live) setRead({ of, contracts: [] }) })
    return () => { live = false }
  }, [of, organization, party, side])
  return party && read?.of === of ? read.contracts : null
}
function ContractChoice({ work, row }: { work: OpeningWork; row: DraftRow }) {
  const t = useTranslations("erpWork.opening.debts")
  const contracts = useContractsOf(work.section === "suppliers" ? "supplier" : "customer", work.legalEntityId, row.counterpartyId)
  const open = (contracts ?? []).filter((one) => (one.currency ?? BOOKS_CURRENCY) === (row.currency || BOOKS_CURRENCY) && (!one.closed || one.id === row.contractId))
  const wrong = work.wrongOf(row.key, "contractId")
  if (open.length < 2 && !wrong) return null
  return (
    <div><Label htmlFor={`row-${row.key}-contract`}>{t("contract")}</Label>
      <select id={`row-${row.key}-contract`} value={row.contractId ?? ""} disabled={row.used} onChange={(event) => work.change(row.key, { contractId: event.target.value || null })} className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm", wrong && PROBLEM_FIELD)} data-testid="debt-contract"><option value="">{t("pickContract")}</option>{open.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
      {wrong && <FieldProblem text={t("problems.contract")} testId="problem-contractId" />}
    </div>
  )
}

/** «Оплаты, принятые в CRM до этого дня» (rule CH-08): one pressed becomes the buyer's advance; without it the first sale by the invoice waits. */
function CrmPayments({ work }: { work: OpeningWork }) {
  const t = useTranslations("erpWork.opening.crm")
  const { day } = useDays()
  const [payments, setPayments] = useState<WaitingPayment[]>([])
  useEffect(() => {
    let live = true
    erpRequest<{ payments: WaitingPayment[] }>(`/opening/payments?on=${work.openingOn}`).then((answer) => { if (live) setPayments(answer.payments) }).catch(() => { /* the screen works without the offer */ })
    return () => { live = false }
  }, [work.openingOn])
  const waits = payments.filter((one) => !work.rows.some((row) => row.takesPaymentId === one.id))
  if (!waits.length) return null
  const take = (one: WaitingPayment) => work.add(newRow("customers", { debtKind: "advance", counterpartyId: one.counterpartyId, counterpartyName: one.counterpartyName, amount: typed(one.amount), paperNumber: one.invoiceNumber.slice(0, 40), paperDate: one.date, includesVat: one.includesVat, vatKind: one.includesVat ? "vat18" : "exempt", vatWaits: one.includesVat, takesPaymentId: one.id }))
  return (
    <Block title={t("title")} className="bg-muted/40 shadow-none" testId="opening-crm">
      <p className="mb-2 text-sm leading-snug text-muted-foreground">{t("text")}</p>
      <ul className="divide-y">{waits.map((one) => (
        <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5" data-testid="crm-payment"><span className="min-w-0 flex-1 basis-48"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className="block text-sm text-muted-foreground">{t("of", { number: one.invoiceNumber, day: day(one.date) })}</span></span><b className="whitespace-nowrap tabular-nums">{manat(one.amount)}</b><Button variant="outline" className="min-h-10 bg-card" onClick={() => take(one)} data-testid="crm-take">{t("take")}</Button></li>
      ))}</ul>
    </Block>
  )
}
