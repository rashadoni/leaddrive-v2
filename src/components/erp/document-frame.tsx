"use client"

/**
 * The frame every document of the books shares: the form — organization, number, date with the time, «Цены и валюта»
 * with «НДС сверху» / «НДС в сумме», the lines with «% НДС», «НДС», «Всего», the comment — and the list (card 014).
 * A document names the fields of its own head (`fields`): «Накладная №» and «от», «Контрагент», «Договор», «Склад»
 * (card 015), «Счет на оплату», «Банковский счет», «Расчеты» (016), «Инвентаризация», «Тип цен», «Основание» (017),
 * «Получатель», «Ответственный» (018), «Подписан», «Оригинал получен» (019); its kind says what a line holds: a price with VAT, a price alone, nothing, a
 * warehouse and «Стоимость», or «Кол-во учет» beside «Кол-во факт». Commands come as the cards bring them: «Записать»,
 * «Провести», «Провести и закрыть», «Отменить проведение», «Создать на основании», «Пометить на удаление / Снять
 * пометку», «Связанные документы». No field «Статус»: a marked document is struck through, as in the program.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, CheckCheck, ChevronDown, CircleDashed, FileCheck, ListPlus, Network, NotebookText, Loader2, Plus, Save, Stamp, Trash2, Undo2, X } from "lucide-react"
import { PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { KeptForOthers } from "@/components/erp/kept-refusal"
import { DocumentRefusal } from "@/components/erp/document-refusal"
import { sumIn } from "@/components/erp/currency-parts"
import { RateField } from "@/components/erp/document-currency"
import { ScanStrip, useDocumentScan } from "@/components/erp/document-scan"
import { HeadFields } from "@/components/erp/document-head"
import { PlaceCell } from "@/components/erp/document-services"
import { ItemPicker, PickWindow } from "@/components/erp/document-pickers"
import { AccountCode, CostFields } from "@/components/erp/document-accounts"
import { entriesAddress } from "@/components/erp/document-entries"
import { PrintCommand } from "@/components/erp/print-parts"
import { ACCOUNT_CELL, shown, useDocument, type AccountColumn, type DocumentSource, type DocumentWork, type FormLine } from "@/components/erp/document-state"
import { VatTick } from "@/components/erp/document-vat"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { InvoiceDifference } from "@/components/erp/sale-invoice-field"
import { FillMenu } from "@/components/erp/fill-menu"
import { LinkedDocuments } from "@/components/erp/linked-documents"
import { useMayPay, useMayWriteKind, useMayWriteOff } from "@/components/erp/use-may-write"
import { writeoffOf } from "@/components/erp/vat-writeoff-state"
import { OpeningFile } from "@/components/erp/opening-file"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { fromUnits, PRICE_MODES, readNumber, SCALE, toUnits, VAT_RATES, type VatRate } from "@/lib/erp/document-math"
import { deviationOf, DOCUMENT_LIMITS, documentDateText, hasSums, paymentsOf, returnsOf, type DocumentKind } from "@/lib/erp/documents"
import type { DocumentHead } from "@/lib/erp/documents-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { printFormOf } from "@/lib/erp/print-forms"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export type { AccountColumn, HeadField } from "@/components/erp/document-state"

/** The kinds whose lines stand on a tab of their own name, beside the one of the account the document names (rules B-444, B-454, B-461, B-463). */
const TABS: readonly DocumentKind[] = ["surplus", "writeoff", "requisition"]
/** A long opening stock is drawn by parts: thousands of rows of fields at once would hold the page. */
const LINES_AT_ONCE = 100
/** The figures of a stocktaking's line: they stand to the right, as the other sums. */
const COUNT_SUMS: readonly AccountColumn[] = ["countPrice", "factAmount", "accountedAmount"]

const hasSum = (line: FormLine) => /[1-9]/.test(readNumber(line.cost) ?? "")
/** What one of them costs, for the eye: the books keep the sum. */
const oneCosts = (amount: string, quantity: string) => { const whole = toUnits(quantity, SCALE.quantity); return shown(fromUnits((2n * toUnits(amount, SCALE.money) * 1000n + whole) / (2n * whole), SCALE.money), SCALE.money) }

/** The opening stock at a glance (rule A-81): how many goods, for how much, and how many still have no sum (rule B-485). */
function OpeningSums({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.openingSums")
  const lines = (work.form?.lines ?? []).filter((line) => line.itemId)
  const without = lines.filter((line) => !hasSum(line)).length
  const figure = (key: "goods" | "sum" | "without", value: string, hot = false) => (
    <div className={cn("rounded-2xl p-3.5", hot ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "bg-muted/60")} data-testid={`opening-${key}`}><p className={cn("text-sm leading-snug", !hot && "text-muted-foreground")}>{t(key)}</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{value}</p></div>
  )
  return (
    <section className="@container rounded-xl border bg-card p-4" data-testid="opening-sums">
      <div className="grid grid-cols-2 gap-2.5 @[34rem]:grid-cols-3">{figure("goods", String(lines.length))}{figure("sum", `${shown(work.totals.total, SCALE.money)} ₼`)}{without > 0 && figure("without", String(without), true)}</div>
      {without > 0 && <p className="mt-3 text-sm leading-snug text-muted-foreground">{t("text")}</p>}
    </section>
  )
}

/** The accountant's sheet: every field of the head and every column of the lines at once, as the program shows them. */
export function DocumentSheet({ work, title, extra, looks }: {
  work: DocumentWork; title: ReactNode
  /** More of the document's own, under the head. */
  extra?: ReactNode
  /** The switch of looks, where the document has another one. */
  looks?: ReactNode
}) {
  const t = useTranslations("erpDocuments")
  const words = useTranslations("erpWork.accounts")
  const opening = useTranslations("erpWork.openingSums")
  const own = useTranslations("erpWork.own")
  const mixedWords = useTranslations("erpWork.mixed")
  const {
    kind, back, card, form, commands, failed, busy, marked, posted, editable, has, lineForm, byWarehouse, counting, accountColumns, figures, totals, accountedSum, accountedTotal, sums, accountsOpen, accountsShown, showAccounts, taken,
    isProblem, shownProblem, problemLine, change, changeLine, addLine, removeLine, priceAfter, rateOf, takePicked, takeOpening, canPick, fillings, warehouses, invoice, left, write, pressOn, basedOn,
  } = work
  const mayPay = useMayPay()
  const mayWriteOff = useMayWriteOff()
  const writesOff = kind === "receipt" && posted && mayWriteOff && Boolean(card?.lines.some((line) => /[1-9]/.test(line.vat ?? "")))
  const payments = mayPay && card && posted ? paymentsOf(kind, card.id, card.currency) : []
  const mayWrite = useMayWriteKind()
  const returns = card && posted && !work.services && commands.includes("write") ? returnsOf(kind, card.id, card.currency).filter((one) => mayWrite(one.kind)) : []
  const [picking, setPicking] = useState(false)
  const [basedOpen, setBasedOpen] = useState(false)
  const [linkedOpen, setLinkedOpen] = useState(false)
  const [linesShown, setLinesShown] = useState(LINES_AT_ONCE)
  const [onAccounts, setOnAccounts] = useState(false)
  /** The lines drawn: the first parts, and always as far as the line that has a problem. */
  const drawn = Math.max(linesShown, shownProblem?.line ?? 0)
  /** The opening stock is loaded from a table: nobody scans it (card 047e). */
  const scan = useDocumentScan(work, { add: work.addScanned, live: !byWarehouse && !work.services })
  /** «Mallar» and «Xidmətlər» of a sale and a receipt stand on tabs of their own (card 047p). */
  const problemOnServices = shownProblem?.line ? form?.lines[shownProblem.line - 1]?.service : undefined
  const problemAt = problemOnServices === undefined ? "" : `${shownProblem?.line}|${shownProblem?.field}`
  /** The tab a person opened, and the problem that stood then: a new one opens the tab it is on. */
  const [tab, setTab] = useState({ services: false, problem: "" })
  if (problemAt && problemAt !== tab.problem) setTab({ services: problemOnServices === true, problem: problemAt })
  const onServices = work.mixed && tab.services
  const setOnServices = (services: boolean) => setTab({ services, problem: problemAt })
  const rows = (form?.lines ?? []).map((line, index) => ({ line, index })).filter(({ line }) => !work.mixed || line.service === onServices)
  const columns = accountColumns.filter((column) => !(onServices && column === "account"))
  const placed = onServices && kind === "receipt" && accountsOpen
  const primaryIs = commands.includes("postAndClose") ? "postAndClose" : "write"
  /** An account of a line: read, from the rules of the day; «Счёт затрат» alone is chosen here (rules A-46, A-46a). */
  const accountCell = (line: FormLine, column: AccountColumn, no: number) => {
    const one = figures[no - 1]
    if (column === "countPrice") {
      return (
        <td key={column} className="px-3 py-1.5">
          <Input value={line.price} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { price: event.target.value })}
            onBlur={() => one && !("problem" in one) && line.price.trim() && changeLine(line.key, { price: shown(one.price, SCALE.price) })}
            aria-label={t("lines.countPrice")} className={cn("ml-auto h-8 w-28 text-right tabular-nums", isProblem("price", no) && PROBLEM_FIELD)} data-testid={`line-count-price-${no}`} />
          {problemLine("price", no)}
        </td>
      )
    }
    if (column === "factAmount" || column === "accountedAmount") {
      const amount = !line.price.trim() || !one || "problem" in one ? "" : column === "factAmount" ? one.amount : accountedSum(line)
      return <td key={column} className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-${ACCOUNT_CELL[column]}-${no}`}>{amount ? shown(amount, SCALE.money) : "—"}</td>
    }
    const code = taken.of(line, column)
    return (
      <td key={column} className="px-3 pb-2 pt-2.5 text-muted-foreground" data-testid={`line-${ACCOUNT_CELL[column]}-${no}`}>
        {column === "costAccount" ? <CostFields narrow work={work} value={line} idPrefix={`line-cost-${no}`} onChange={(next) => changeLine(line.key, next)} /> : code !== null && <AccountCode code={code} name={taken.names[code]} />}
      </td>
    )
  }
  /** «Реализация» says them in its own line «Расчеты» (rule B-412). */
  const party = kind === "receipt" ? (["supplier", "advanceOut"] as const) : null
  /** «Gəlirlər hesabı», «Xərclər hesabı»: with the tick of «Требование-накладная» the accounts stand in the lines instead. */
  const ownTab = TABS.includes(kind) && accountsOpen && Boolean(form) && !form?.costAccountsInLines
  const accountsTab = ownTab && onAccounts

  return (
    <SettingsPage title={<span className={cn(marked && "text-muted-foreground line-through")}>{title}{card && <> <span className="sm:whitespace-nowrap">{t("numberOfDate", { number: card.number, date: documentDateText(card.date) })}</span></>}</span>} back={back}
      actions={(
        <div className="flex flex-wrap gap-2" data-testid="document-commands">
          {commands.includes("postAndClose") && (
            <Button onClick={() => void write("postAndClose")} disabled={busy || !form} data-testid="command-postAndClose">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCheck className="size-4" aria-hidden />} {t("commands.postAndClose")}
            </Button>
          )}
          {commands.includes("write") && (
            <Button variant={primaryIs === "write" ? "default" : "outline"} onClick={() => void write("write")} disabled={busy || !form} data-testid="command-write">
              {busy && primaryIs === "write" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} {t("commands.write")}
            </Button>
          )}
          {commands.includes("post") && (
            <Button variant="outline" onClick={() => void write("post")} disabled={busy || !form} data-testid="command-post">
              <Stamp className="size-4" aria-hidden /> {t("commands.post")}
            </Button>
          )}
          {commands.includes("unpost") && (
            <Button variant="outline" onClick={() => void pressOn("unpost")} disabled={busy} data-testid="command-unpost">
              <Undo2 className="size-4" aria-hidden /> {t("commands.unpost")}
            </Button>
          )}
          {(commands.includes("basedOn") || payments.length > 0 || returns.length > 0 || writesOff) && card && (
            <div className="relative">
              <Button variant="outline" onClick={() => setBasedOpen((open) => !open)} disabled={busy} aria-expanded={basedOpen} data-testid="command-basedOn">
                {t("commands.basedOn")} <ChevronDown className="size-4" aria-hidden />
              </Button>
              {basedOpen && (
                <ul className="absolute right-0 z-30 mt-1 min-w-56 rounded-lg border bg-popover p-1 shadow-md" data-testid="based-on-menu">
                  {(commands.includes("basedOn") ? card.basedOn : []).map((target) => (
                    <li key={target}>
                      <button type="button" className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => { setBasedOpen(false); void basedOn(target) }} data-testid={`based-on-${target}`}>
                        {t(`kinds.${target}`)}
                      </button>
                    </li>
                  ))}
                  {payments.map((one) => <li key={one.kind}><Link href={one.href} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" data-testid={`based-on-${one.kind}`}>{t(`kinds.${one.kind}`)}</Link></li>)}
                  {writesOff && <li><Link href={writeoffOf(card.id)} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" data-testid="based-on-vat_writeoff">{t("kinds.vat_writeoff")}</Link></li>}
                  {returns.map((one) => <li key={one.kind}><Link href={one.href} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" data-testid={`based-on-${one.kind}`}>{t(`kinds.${one.kind}`)}</Link></li>)}
                </ul>
              )}
            </div>
          )}
          {card && (
            <Button variant="outline" onClick={() => setLinkedOpen((open) => !open)} aria-expanded={linkedOpen} data-testid="command-linked">
              <Network className="size-4" aria-hidden /> {t("commands.linked")}
            </Button>
          )}
          {/* «Печать» (rule D-1.1): the sheet of a receipt and of a sale. */}
          {card && !marked && <PrintCommand kind={kind} id={card.id} operation={card.operation} />}
          {/* «ДтКт» (rule D-1.1): of a posted document, for whoever reads the books. */}
          {card && posted && accountsOpen && <Button asChild variant="outline" data-testid="command-entries"><Link href={entriesAddress(card.id)}><NotebookText className="size-4" aria-hidden /> {t("commands.entries")}</Link></Button>}
          {commands.includes("mark") && (
            <Button variant="outline" onClick={() => void pressOn("mark")} disabled={busy} data-testid="command-mark">
              <Trash2 className="size-4" aria-hidden /> {t("commands.mark")}
            </Button>
          )}
          {commands.includes("unmark") && (
            <Button variant="outline" onClick={() => void pressOn("unmark")} disabled={busy} data-testid="command-unmark">
              <Undo2 className="size-4" aria-hidden /> {t("commands.unmark")}
            </Button>
          )}
        </div>
      )}>
      {looks && <div className="flex justify-end">{looks}</div>}
      <DocumentRefusal text={failed} invoiceId={form?.invoiceId ?? ""} className="rounded-lg px-3 py-2 text-sm" />
      <KeptForOthers work={work} />
      {marked && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="document-marked">{t("markedHint")}</p>}
      {posted && <p className="flex items-center gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300" data-testid="document-posted"><Check className="size-4" aria-hidden /> {t(`postedHints.${kind}` as never)}</p>}
      {linkedOpen && card && <LinkedDocuments kind={kind} id={card.id} version={card.updatedAt} onClose={() => setLinkedOpen(false)} />}
      {!form ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="space-y-5">
          <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5" data-testid="document-head">
            <HeadFields work={work} />
            {extra}
            {/* The block «Расчеты» of the head (rule A-46). */}
            {party && accountsOpen && accountsShown && taken.settlement && (
              <div className="md:col-span-3" data-testid="document-settlement-accounts">
                <span className="text-sm font-medium">{words("settlements")}</span>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
                  {party.map((role) => <span key={role} className="inline-flex items-center gap-2">{words(`settlement.${role}`)} <AccountCode code={taken.settlement?.[role] ?? ""} name={taken.names[taken.settlement?.[role] ?? ""]} testId={`settlement-${role}`} /></span>)}
                </p>
              </div>
            )}
          </div>

          {work.currency && <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5" data-testid="sheet-currency"><div><span className="text-sm font-medium">{t("head.currency")}</span><p className="mt-1.5 text-lg font-bold">{work.currency.code}</p></div><div><span className="text-sm font-medium">{t("head.rate")}</span><RateField work={work} /></div><div><span className="text-sm font-medium">{t("head.sumInManats")}</span><p className="mt-1.5 text-lg font-bold tabular-nums">{work.currency.manats === null ? "—" : `${shown(work.currency.manats, SCALE.money)} ₼`}</p></div></div>}
          {lineForm === "vat" && !work.currency && (
            <fieldset className="rounded-xl border bg-card p-4 md:p-5" data-testid="document-prices">
              <legend className="px-1 text-sm font-semibold">{t("prices.title")}</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("prices.mode")}>
                {PRICE_MODES.map((mode) => (
                  <label key={mode} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", form.priceMode === mode && "border-primary bg-primary/5 font-medium", !editable && "cursor-default opacity-70")}>
                    <input type="radio" name="price-mode" value={mode} checked={form.priceMode === mode} disabled={!editable} onChange={() => change({ priceMode: mode })} data-testid={`price-mode-${mode}`} />
                    {t(`prices.modes.${mode}`)}
                  </label>
                ))}
              </div>
              <VatTick work={work} />
            </fieldset>
          )}

          {byWarehouse && editable && <OpeningFile replaces={form.lines.length > 0} onTake={takeOpening} />}
          {byWarehouse && sums && form.lines.length > 0 && <OpeningSums work={work} />}

          <div className="rounded-xl border bg-card">
            {(TABS.includes(kind) || accountsOpen || work.mixed) && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-2.5">
                {work.mixed ? (
                  <div className="flex gap-1" role="tablist">
                    {([false, true] as const).map((service) => (
                      <button key={String(service)} type="button" role="tab" aria-selected={onServices === service} onClick={() => setOnServices(service)} data-testid={service ? "tab-services" : "tab-goods"}
                        className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold", onServices === service ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "text-muted-foreground hover:bg-muted")}>{mixedWords(service ? "tabServices" : "tabGoods", { count: form.lines.filter((line) => line.service === service).length })}</button>
                    ))}
                  </div>
                ) : !TABS.includes(kind) ? <span /> : !ownTab ? <h2 className="text-sm font-semibold" data-testid="document-tab">{t(`tabs.${kind}` as never)}</h2> : (
                  <div className="flex gap-1" role="tablist">
                    {([[false, t(`tabs.${kind}` as never), "document-tab"], [true, own(`tab.${kind}` as never), "document-tab-accounts"]] as const).map(([open, name, testId]) => (
                      <button key={testId} type="button" role="tab" aria-selected={accountsTab === open} onClick={() => setOnAccounts(open)} data-testid={testId}
                        className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold", accountsTab === open ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "text-muted-foreground hover:bg-muted")}>{name}</button>
                    ))}
                  </div>
                )}
                {/* «Счета учёта в документах: Показывать» (rule A-46). */}
                {accountsOpen && !accountsTab && <button type="button" className="text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300" aria-pressed={accountsShown} onClick={() => showAccounts(!accountsShown)} data-testid="accounts-toggle">{words(accountsShown ? "hide" : "show")}</button>}
              </div>
            )}
            {accountsTab && <div className="p-4 md:p-5" data-testid="document-own-account"><CostFields work={work} value={form} idPrefix="document-cost" onChange={(next) => change(next)} /></div>}
            {!accountsTab && !onServices && scan.listening && <ScanStrip className="px-4 pt-4" work={work} scan={scan} held={(itemId) => plainQuantity(readNumber(form.lines.find((line) => line.itemId === itemId)?.quantity ?? "") ?? "0")} />}
            <div className={cn("relative overflow-x-auto", accountsTab && "hidden")}>
              <table className="w-full text-sm" data-testid="document-lines">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="w-10 px-3 py-2.5">{t("lines.no")}</th>
                    {byWarehouse && accountColumns.map((column) => <th key={column} className="px-3 py-2.5" data-account={column}>{t("lines.openingAccount")}</th>)}
                    <th className="px-3 py-2.5">{onServices ? mixedWords("service") : t("lines.item")}</th>
                    {byWarehouse && <th className="px-3 py-2.5">{t("lines.warehouse")}</th>}
                    <th className="px-3 py-2.5 text-right">{t(counting ? "lines.fact" : "lines.quantity")}</th>
                    {counting && (
                      <>
                        <th className="px-3 py-2.5 text-right">{t("lines.accounted")}</th>
                        <th className="px-3 py-2.5 text-right">{t("lines.deviation")}</th>
                      </>
                    )}
                    {(lineForm === "vat" || lineForm === "price") && (
                      <>
                        <th className="px-3 py-2.5 text-right">{t("lines.price")}</th>
                        <th className="px-3 py-2.5 text-right">{t("lines.amount")}</th>
                      </>
                    )}
                    {lineForm === "vat" && (
                      <>
                        <th className="px-3 py-2.5">{t("lines.vatRate")}</th>
                        <th className="px-3 py-2.5 text-right">{t("lines.vat")}</th>
                        <th className="px-3 py-2.5 text-right">{t("lines.total")}</th>
                      </>
                    )}
                    {byWarehouse && sums && <th className="px-3 py-2.5 text-right">{t("lines.cost")}</th>}
                    {placed && <th className="px-3 py-2.5" data-account="place">{mixedWords("where")}</th>}
                    {!byWarehouse && columns.map((column) => <th key={column} className={cn("px-3 py-2.5", COUNT_SUMS.includes(column) && "text-right")} data-account={column}>{t(`lines.${column}`)}</th>)}
                    <th className="w-10 px-2 py-2.5"><span className="sr-only">{t("lines.remove")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr><td colSpan={10 + accountColumns.length} className="px-3 py-6 text-center text-muted-foreground" data-testid="lines-empty">{onServices ? mixedWords("noServices") : t("lines.empty")}</td></tr>
                  )}
                  {rows.slice(0, drawn).map(({ line, index }, at) => {
                    const one = figures[index]
                    const ok = one && !("problem" in one) ? one : null
                    const no = index + 1
                    return (
                      <tr key={line.key} className={cn("border-b align-top last:border-b-0", byWarehouse && sums && line.itemId && !hasSum(line) && "bg-primary/8")} data-line={no}>
                        <td className="px-3 pb-2 pt-3 tabular-nums text-muted-foreground">{at + 1}</td>
                        {byWarehouse && accountColumns.map((column) => accountCell(line, column, no))}
                        <td className="px-3 py-1.5">
                          <ItemPicker kind={kind} organization={form.legalEntityId} counterpartyId={form.counterpartyId} service={work.mixed ? line.service : undefined} line={line} disabled={!editable} invalid={isProblem("itemId", no)}
                            onPick={(item) => changeLine(line.key, { itemId: item.id, itemName: item.name, unit: item.unit, vatRate: rateOf(item), price: priceAfter(line, item), accounted: "", account: "" })} />
                          {problemLine("itemId", no)}
                        </td>
                        {byWarehouse && (
                          <td className="px-3 py-1.5">
                            <select value={line.warehouseId} disabled={!editable} onChange={(event) => changeLine(line.key, { warehouseId: event.target.value })} aria-label={t("lines.warehouse")}
                              className={cn("h-8 min-w-[9rem] rounded-lg border border-input bg-background px-2 text-sm", isProblem("warehouseId", no) && PROBLEM_FIELD)} data-testid={`line-warehouse-${no}`}>
                              <option value="">{t("head.chooseWarehouse")}</option>
                              {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                              {line.warehouseId && line.warehouseName && !warehouses.some((one) => one.id === line.warehouseId) && <option value={line.warehouseId}>{line.warehouseName}</option>}
                            </select>
                            {problemLine("warehouseId", no)}
                          </td>
                        )}
                        <td className="px-3 py-1.5">
                          <Input value={line.quantity} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { quantity: event.target.value })}
                            onBlur={() => ok && changeLine(line.key, { quantity: shown(ok.quantity, SCALE.quantity) })}
                            aria-label={t("lines.quantity")} className={cn("ml-auto h-8 w-28 text-right tabular-nums", isProblem("quantity", no) && PROBLEM_FIELD)} data-testid={`line-quantity-${no}`} />
                          {problemLine("quantity", no)}
                        </td>
                        {counting && (
                          <>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-accounted-${no}`}>{line.accounted ? shown(line.accounted, SCALE.quantity) : "—"}</td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right font-medium tabular-nums" data-testid={`line-deviation-${no}`}>{ok && line.accounted ? shown(deviationOf(ok.quantity, line.accounted), SCALE.quantity) : "—"}</td>
                          </>
                        )}
                        {(lineForm === "vat" || lineForm === "price") && (
                          <>
                            <td className="px-3 py-1.5">
                              <Input value={line.price} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { price: event.target.value })}
                                onBlur={() => ok && line.price.trim() && changeLine(line.key, { price: shown(ok.price, SCALE.price) })}
                                aria-label={t("lines.price")} className={cn("ml-auto h-8 w-28 text-right tabular-nums", (isProblem("price", no) || isProblem("priceNeeded", no)) && PROBLEM_FIELD)} data-testid={`line-price-${no}`} />
                              {problemLine("price", no)}{problemLine("priceNeeded", no)}
                            </td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-amount-${no}`}>{ok ? shown(ok.amount, SCALE.money) : "—"}</td>
                          </>
                        )}
                        {lineForm === "vat" && (
                          <>
                            <td className="px-3 py-1.5">
                              <select value={work.currency ? "none" : line.vatRate} disabled={!editable || Boolean(work.currency)} onChange={(event) => changeLine(line.key, { vatRate: event.target.value as VatRate })}
                                aria-label={t("lines.vatRate")} className="h-8 rounded-lg border border-input bg-background px-2 text-sm" data-testid={`line-rate-${no}`}>
                                {VAT_RATES.map((rate) => <option key={rate} value={rate}>{t(`rates.${rate}`)}</option>)}
                              </select>
                            </td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-vat-${no}`}>{ok ? shown(ok.vat, SCALE.lineVat) : "—"}</td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right font-medium tabular-nums" data-testid={`line-total-${no}`}>{ok ? shown(ok.total, SCALE.money) : "—"}</td>
                          </>
                        )}
                        {byWarehouse && sums && (
                          <td className="px-3 py-1.5">
                            <Input value={line.cost} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { cost: event.target.value })}
                              onBlur={() => ok && line.cost.trim() && changeLine(line.key, { cost: shown(ok.amount, SCALE.money) })}
                              aria-label={t("lines.cost")} className={cn("ml-auto h-8 w-32 text-right tabular-nums", isProblem("cost", no) && PROBLEM_FIELD)} data-testid={`line-cost-${no}`} />
                            {problemLine("cost", no)}
                            {line.itemId && ok && !isProblem("cost", no) && <p className="mt-1 text-right text-xs leading-snug text-muted-foreground" data-testid={`line-one-costs-${no}`}>{hasSum(line) ? /[1-9]/.test(ok.quantity) ? opening("each", { price: oneCosts(ok.amount, ok.quantity), unit: line.unit }) : "" : opening("lastPrice")}</p>}
                          </td>
                        )}
                        {placed && <td className="px-3 py-1.5"><PlaceCell work={work} line={line} no={no} /></td>}
                        {!byWarehouse && columns.map((column) => accountCell(line, column, no))}
                        <td className="px-2 py-1.5 text-right">
                          {editable && (
                            <Button size="icon" variant="ghost" className="size-8" onClick={() => removeLine(line.key)} title={t("lines.remove")} data-testid={`line-remove-${no}`}>
                              <X className="size-4" aria-hidden /><span className="sr-only">{t("lines.remove")}</span>
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!accountsTab && rows.length > drawn && (
              <div className="border-t p-3 text-center">
                <Button variant="outline" size="sm" onClick={() => setLinesShown(drawn + LINES_AT_ONCE)} data-testid="lines-more">{t("lines.more", { shown: drawn, all: rows.length })}</Button>
              </div>
            )}
            <div className={cn("flex flex-wrap items-start justify-between gap-4 border-t p-3 md:p-4", accountsTab && "hidden")}>
              {editable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => addLine(onServices)} data-testid="line-add"><Plus className="size-4" aria-hidden /> {t("lines.add")}</Button>
                  {!onServices && fillings.length > 0 && <FillMenu fillings={fillings} busy={busy} />}
                  {has("warehouse") && !onServices && (
                    <Button variant="outline" size="sm" onClick={() => setPicking(true)} disabled={!canPick} title={canPick ? undefined : t("pick.needsWarehouse")} data-testid="line-pick">
                      <ListPlus className="size-4" aria-hidden /> {t("pick.open")}
                    </Button>
                  )}
                  {has("warehouse") && !onServices && !canPick && <span className="text-xs text-muted-foreground">{t("pick.needsWarehouse")}</span>}
                </div>
              ) : <span />}
              {/* The foot of a stocktaking names its two sums (rule B-432). */}
              {counting && sums && (
                <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" data-testid="count-totals">
                  <dt className="text-muted-foreground">{t("totals.fact")}</dt><dd className="text-right tabular-nums" data-testid="count-total-fact">{shown(totals.total, SCALE.money)}</dd>
                  <dt className="text-muted-foreground">{t("totals.accounted")}</dt><dd className="text-right tabular-nums" data-testid="count-total-accounted">{shown(accountedTotal, SCALE.money)}</dd>
                </dl>
              )}
              {hasSums(kind) && (
                <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" data-testid="document-totals">
                  {lineForm === "vat" && <><dt className="text-muted-foreground">{t("totals.vat")}</dt><dd className="text-right tabular-nums" data-testid="total-vat">{shown(totals.vat, SCALE.money)}</dd></>}
                  <dt className="font-semibold">{t("totals.total")}</dt><dd className="text-right font-semibold tabular-nums" data-testid="total-total">{work.currency ? sumIn(totals.total, work.currency.code) : shown(totals.total, SCALE.money)}</dd>
                </dl>
              )}
            </div>
          </div>

          {/* The program's columns of an import: named as not there, as the first version leaves them out. */}
          {TABS.includes(kind) && <p className="text-xs text-muted-foreground" data-testid="lines-import-later">{t("lines.importLater")}</p>}

          {invoice && <InvoiceDifference invoice={invoice} total={totals.total} left={left} />}

          {picking && <PickWindow kind={kind} form={form} onClose={() => setPicking(false)} onTake={(lines) => { takePicked(lines); setPicking(false) }} />}

          <div className="space-y-4 rounded-xl border bg-card p-4 md:p-5">
            {(has("signed") || has("original")) && (
              <label className="flex w-fit items-center gap-2 text-sm">
                <input type="checkbox" checked={has("signed") ? form.signed : form.originalReceived} disabled={!editable} className="size-4" data-testid={has("signed") ? "document-signed" : "document-original"}
                  onChange={(event) => change(has("signed") ? { signed: event.target.checked } : { originalReceived: event.target.checked })} />
                {t(has("signed") ? "head.signed" : "head.originalReceived")}
              </label>
            )}
            {has("basis") && (
              <div>
                <Label htmlFor="document-basis">{t("head.basis")}</Label>
                <Input id="document-basis" value={form.basis} disabled={!editable} maxLength={DOCUMENT_LIMITS.basis} onChange={(event) => change({ basis: event.target.value })} className="mt-1.5" data-testid="document-basis" autoComplete="off" />
              </div>
            )}
            <div>
              <Label htmlFor="document-comment">{t("head.comment")}</Label>
              <Textarea id="document-comment" value={form.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} onChange={(event) => change({ comment: event.target.value })} className="mt-1.5" rows={2} data-testid="document-comment" />
            </div>
          </div>
        </div>
      )}
    </SettingsPage>
  )
}

/**
 * A document's form. `id` null — a new one: it gets its number when it is first written. `pathOf` gives the address of
 * a written document, so the page moves to it.
 */
export function DocumentForm({ title, extra, ...source }: DocumentSource & { title: ReactNode; extra?: ReactNode }) {
  return <DocumentSheet work={useDocument(source)} title={title} extra={extra} />
}

const STATE_ICON = { draft: CircleDashed, posted: Check, marked: Trash2 } as const

/** The columns of a list. The frame's own (card 014) and «Поступление»'s (rules B-401, E-02). */
export type ListColumn = "date" | "number" | "counterparty" | "total" | "vat" | "net" | "warehouse" | "sender" | "recipient" | "responsible" | "operation" | "organization" | "incomingDate" | "incomingNumber" | "author" | "comment"
const FRAME_COLUMNS: readonly ListColumn[] = ["date", "number", "organization", "total", "author", "comment"]
const RIGHT: readonly ListColumn[] = ["total", "vat", "net"]
const NARROW_HIDDEN: Partial<Record<ListColumn, string>> = {
  organization: "max-md:hidden", author: "max-lg:hidden", comment: "max-lg:hidden", vat: "max-lg:hidden", net: "max-lg:hidden",
  warehouse: "max-md:hidden", responsible: "max-lg:hidden", operation: "max-xl:hidden", incomingDate: "max-lg:hidden", incomingNumber: "max-lg:hidden",
}
/** «Сумма без НДС»: what is left of «Сумма» without the VAT. */
const netOf = (totals: DocumentHead["totals"]) => fromUnits(toUnits(totals.total, SCALE.money) - toUnits(totals.vat, SCALE.money), SCALE.money)

/** A kind's list of documents: the newest first; a marked one struck through. */
export function DocumentList({ kind, title, back, pathOf, columns: named = FRAME_COLUMNS, filter }: {
  kind: DocumentKind; title: ReactNode; back: { href: string; label: string }; pathOf: (id: string) => string; columns?: readonly ListColumn[]
  /** «Организация:» over the list (rule A-04): the page puts `LegalEntityFilter` here; the list reads what it chose. */
  filter?: ReactNode
}) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [chosen] = useLegalEntityFilter()
  const [data, setData] = useState<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean; sums?: boolean; accountsOpen?: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean; sums?: boolean; accountsOpen?: boolean }>(`/documents/${kind}${chosen ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(chosen)}` : ""}`)
      .then((answer) => { if (live) setData(answer) })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [chosen, kind, problemText])
  // Someone whose profile shows no sums gets none: their columns do not stand empty.
  const columns = data?.sums === false ? named.filter((column) => !RIGHT.includes(column)) : named
  /** «ДтКт» in the list (rule D-1.1); a count writes nothing. */
  const entries = data?.accountsOpen === true && kind !== "stocktaking"
  /** «Печать» in the list (rule D-1.1): of the kinds that have a sheet. */
  const prints = printFormOf(kind) !== null
  const cell = (row: DocumentHead, column: ListColumn): ReactNode => {
    switch (column) {
      case "date": return <Link href={pathOf(row.id)} className="hover:underline">{documentDateText(row.date)}</Link>
      case "number": return (
        <span className="inline-flex items-center gap-1.5">
          <Link href={pathOf(row.id)} className="font-medium hover:underline">{row.number}</Link>
          {/* «Подписан» and «Оригинал получен» (rule E-08). */}
          {(row.signed || row.originalReceived) && <FileCheck className="size-4 text-emerald-600" aria-label={t(row.signed ? "head.signed" : "head.originalReceived")} data-testid="list-mark" />}
        </span>
      )
      case "counterparty": return row.counterpartyName
      case "total": return shown(row.totals.total, SCALE.money)
      case "vat": return shown(row.totals.vat, SCALE.money)
      case "net": return shown(netOf(row.totals), SCALE.money)
      case "warehouse": case "sender": return row.warehouseName
      case "recipient": return row.toWarehouseName
      case "responsible": return row.responsible
      case "operation": return row.operation ? t(`operations.${row.operation}`) : ""
      case "organization": return row.legalEntityName
      case "incomingDate": return row.incomingDate ? row.incomingDate.split("-").reverse().join(".") : ""
      // An empty number says «Отсутствует» (rule E-02).
      case "incomingNumber": return row.incomingNumber || <span className="text-muted-foreground">{t("list.missing")}</span>
      case "author": return row.authorName
      case "comment": return <span className="line-clamp-1">{row.comment}</span>
    }
  }
  return (
    <SettingsPage title={title} back={back}
      actions={data?.mayWrite ? <Button asChild data-testid="document-create"><Link href={pathOf("new")}><Plus className="size-4" aria-hidden /> {t("commands.create")}</Link></Button> : undefined}>
      {filter && <div className="flex flex-wrap items-center gap-3" data-testid="documents-filter">{filter}</div>}
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="documents-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="w-10 px-3 py-2.5"><span className="sr-only">{t("list.state")}</span></th>
                {columns.map((column) => (
                  <th key={column} className={cn("px-3 py-2.5", RIGHT.includes(column) && "text-right", NARROW_HIDDEN[column])} data-column={column}>{t(`list.${column}`)}</th>
                ))}
                {(entries || prints) && <th className="px-3 py-2.5"><span className="sr-only">{t("commands.entries")}</span></th>}
              </tr>
            </thead>
            <tbody>
              {data.documents.length === 0 && <tr><td colSpan={columns.length + (entries || prints ? 2 : 1)} className="px-3 py-8 text-center text-muted-foreground" data-testid="documents-empty">{t("list.empty")}</td></tr>}
              {data.documents.map((row) => {
                const Icon = STATE_ICON[row.state]
                const marked = row.state === "marked"
                return (
                  <tr key={row.id} className={cn("border-b last:border-b-0", marked && "text-muted-foreground line-through")} data-document={row.number} data-state={row.state}>
                    <td className="px-3 py-2.5"><Icon className={cn("size-4", row.state === "posted" ? "text-emerald-600" : "text-muted-foreground")} aria-label={t(`states.${row.state}`)} /></td>
                    {columns.map((column) => (
                      <td key={column} className={cn("px-3 py-2.5", RIGHT.includes(column) && "whitespace-nowrap text-right tabular-nums", (column === "date" || column === "number" || column === "incomingDate") && "whitespace-nowrap tabular-nums", NARROW_HIDDEN[column])}
                        data-cell={column}>{cell(row, column)}</td>
                    ))}
                    {(entries || prints) && <td className="whitespace-nowrap px-3 py-2.5 text-right"><span className="inline-flex gap-4">{prints && !marked && <PrintCommand kind={kind} id={row.id} operation={row.operation} plain />}{entries && row.state === "posted" && <Link href={entriesAddress(row.id)} className="font-semibold text-orange-800 hover:underline dark:text-orange-300" data-testid={`entries-of-${row.number}`}>{t("commands.entries")}</Link>}</span></td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {data?.more && <p className="text-xs text-muted-foreground">{t("list.more")}</p>}
    </SettingsPage>
  )
}
