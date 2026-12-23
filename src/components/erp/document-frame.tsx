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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, CheckCheck, ChevronDown, CircleDashed, FileCheck, ListPlus, Network, Loader2, Plus, Save, Stamp, Trash2, Undo2, X } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { SettingsPage } from "@/components/erp/settings-page"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { InvoiceField, InvoiceDifference } from "@/components/erp/sale-invoice-field"
import { FillMenu, type Filling } from "@/components/erp/fill-menu"
import { StocktakingField } from "@/components/erp/stocktaking-field"
import { LinkedDocuments } from "@/components/erp/linked-documents"
import { OpeningFile } from "@/components/erp/opening-file"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  documentTotals, formatFigure, fromUnits, lineFigures, PRICE_MODES, SCALE, toUnits, VAT_RATES,
  type LineFigures, type PriceMode, type VatRate,
} from "@/lib/erp/document-math"
import {
  deviationOf, DOCUMENT_LIMITS, DOCUMENT_PAGES, documentDateText, figuresOf, hasSums, incomingNumberOf, LINE_FORM,
  type DocumentCommand, type DocumentKind, type Operation,
} from "@/lib/erp/documents"
import type { DocumentCard, DocumentHead } from "@/lib/erp/documents-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { FilledLine, InvoiceGlance, LeftLine } from "@/lib/erp/sale-invoice"
import type { OpeningLine } from "@/lib/erp/opening-stock"
import { cn } from "@/lib/utils"

interface Entity { id: string; name: string; bankAccount?: string }
interface FormLine {
  key: string; itemId: string; itemName: string; unit: string; quantity: string; price: string; vatRate: VatRate
  /** «Склад» and «Стоимость» of a line of the opening stock (rule A-81). */
  warehouseId: string; warehouseName: string; cost: string
  /** «Кол-во учет» of a stocktaking's line, as the books say it; "" — not read yet (rule B-432). */
  accounted: string
}
interface Form {
  legalEntityId: string; date: string; priceMode: PriceMode; comment: string; lines: FormLine[]
  operation: Operation | null; counterpartyId: string; counterpartyName: string; warehouseId: string
  incomingNumber: string; incomingDate: string; invoiceId: string; basis: string; costAccountsInLines: boolean
  toWarehouseId: string; responsible: string; stocktakingId: string; signed: boolean; originalReceived: boolean
}
/** The fields of a document's own head, in the order the program shows them. */
export type HeadField = "operation" | "incoming" | "counterparty" | "contract" | "invoice" | "warehouse" | "bank" | "settlement"
  | "inventory" | "priceKind" | "costAccounts" | "basis" | "toWarehouse" | "responsible" | "signed" | "original"
/** The accounts of a line (rules B-403, B-413): columns that stay empty until the accounts come (cards 023–026). */
export type AccountColumn = "account" | "vatAccount" | "incomeAccount" | "costAccount" | "senderAccount" | "recipientAccount"
  // The value of a stocktaking's line comes with them (rules B-432, B-435).
  | "countPrice" | "factAmount" | "accountedAmount"
const ACCOUNT_CELL: Record<AccountColumn, string> = {
  account: "account", vatAccount: "vat-account", incomeAccount: "income-account", costAccount: "cost-account", senderAccount: "sender-account", recipientAccount: "recipient-account",
  countPrice: "count-price", factAmount: "fact-amount", accountedAmount: "accounted-amount",
}
/** The kinds whose lines stand on a tab of their own name (rules B-444, B-454, B-461); its neighbour, the accounts, comes with card 026. */
const TABS: readonly DocumentKind[] = ["surplus", "writeoff", "requisition"]
/** A long opening stock is drawn by parts: thousands of rows of fields at once would hold the page. */
const LINES_AT_ONCE = 100
/** The fields a document must have to be posted: said at their place before anything is sent. */
const POSTING_NEEDS: readonly { field: HeadField; id: "counterpartyId" | "warehouseId" | "toWarehouseId" }[] = [
  { field: "counterparty", id: "counterpartyId" }, { field: "warehouse", id: "warehouseId" }, { field: "toWarehouse", id: "toWarehouseId" },
]
const pressKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `press-${Date.now()}-${Math.random().toString(36).slice(2)}`)

let keys = 0
const nextKey = () => `line-${++keys}`
/** «15.25» as the screen shows it: «15,25» (rule A-69). */
const shown = (decimal: string, scale: number) => formatFigure(decimal, scale)

const toForm = (card: DocumentCard): Form => ({
  legalEntityId: card.legalEntityId, date: card.date, priceMode: card.priceMode, comment: card.comment,
  operation: card.operation ?? null, counterpartyId: card.counterpartyId ?? "", counterpartyName: card.counterpartyName ?? "",
  warehouseId: card.warehouseId ?? "", incomingNumber: card.incomingNumber ?? "", incomingDate: card.incomingDate ?? "",
  invoiceId: card.invoiceId ?? "", basis: card.basis ?? "", costAccountsInLines: card.costAccountsInLines === true,
  toWarehouseId: card.toWarehouseId ?? "", responsible: card.responsible ?? "", stocktakingId: card.stocktaking?.id ?? "",
  signed: card.signed === true, originalReceived: card.originalReceived === true,
  lines: card.lines.map((line) => ({
    key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
    quantity: shown(line.quantity, SCALE.quantity), price: optionalFigure(card.kind, "price", line.price), vatRate: line.vatRate,
    warehouseId: line.warehouseId ?? "", warehouseName: line.warehouseName ?? "", cost: optionalFigure(card.kind, "cost", line.amount),
    accounted: line.accounted ?? "",
  })),
})
/** A price or a cost that may be left empty is shown empty when it is nothing. */
function optionalFigure(kind: DocumentKind, field: "price" | "cost", value: string): string {
  if (field === "cost" && LINE_FORM[kind] !== "cost") return ""
  const nothing = !/[1-9]/.test(value)
  return nothing && LINE_FORM[kind] !== "vat" ? "" : shown(value, field === "price" ? SCALE.price : SCALE.money)
}
const NEW_LINE = { price: "", vatRate: "18" as VatRate, warehouseId: "", warehouseName: "", cost: "", accounted: "" }

/** The lines an invoice gives, as the form holds them. */
const filledLines = (lines: readonly FilledLine[]): FormLine[] => lines.map((line) => ({
  ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
  quantity: shown(line.quantity, SCALE.quantity), price: shown(line.price, SCALE.price), vatRate: line.vatRate,
}))

/** An item as a line takes it; `price` — the price of its card for this kind of document (rule B-205), empty where there is none. */
interface FoundItem { id: string; name: string; unit: string; vatRate: VatRate | null; price?: string }
const linePrice = (item: { price?: string }) => (item.price ? shown(item.price, SCALE.price) : "")

/** The item of a line: a search through «Номенклатура». */
function ItemPicker({ kind, line, disabled, invalid, onPick }: { kind: DocumentKind; line: FormLine; disabled: boolean; invalid: boolean; onPick: (item: FoundItem) => void }) {
  const t = useTranslations("erpDocuments")
  const [query, setQuery] = useState(line.itemName)
  const [found, setFound] = useState<FoundItem[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { setQuery(line.itemName) }, [line.itemName])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        const answer = await warehouseRequest<{ items: FoundItem[] }>(`/nomenclature?search=${encodeURIComponent(text.trim())}&document=${kind}`)
        setFound(answer.items.slice(0, 20))
      } catch {
        setFound([])
      }
    }, 250)
  }
  return (
    <div className="relative min-w-[12rem]">
      <Input value={query} disabled={disabled} onChange={(event) => search(event.target.value)} placeholder={t("lines.pickItem")}
        aria-label={t("lines.item")} className={cn("h-8", invalid && PROBLEM_FIELD)} data-testid={`line-item-${line.key}`} autoComplete="off" />
      {found && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="item-results">
          {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("lines.nothingFound")}</li>}
          {found.map((item) => (
            <li key={item.id}>
              <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => { onPick(item); setQuery(item.name); setFound(null) }}>
                {item.name}{item.unit ? <span className="ml-1 text-muted-foreground">· {item.unit}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** «Контрагент»: a search through the companies, as «Контрагенты» finds them — by name or VÖEN. */
function CounterpartyPicker({ form, disabled, invalid, onPick }: { form: Form; disabled: boolean; invalid: boolean; onPick: (party: { id: string; name: string }) => void }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [query, setQuery] = useState(form.counterpartyName)
  const [found, setFound] = useState<{ id: string; name: string; voen: string }[] | null>(null)
  const [failed, setFailed] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { setQuery(form.counterpartyName) }, [form.counterpartyName])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        const answer = await warehouseRequest<{ counterparties: { id: string; name: string; voen: string }[] }>(`/counterparties?search=${encodeURIComponent(text.trim())}`)
        setFound(answer.counterparties.slice(0, 20))
        setFailed("")
      } catch (error) {
        setFound(null)
        setFailed(problemText(error))
      }
    }, 250)
  }
  return (
    <div className="relative mt-1.5">
      <Input id="document-counterparty" value={query} disabled={disabled} onChange={(event) => search(event.target.value)} placeholder={t("head.pickCounterparty")}
        className={cn(invalid && PROBLEM_FIELD)} data-testid="document-counterparty" autoComplete="off" />
      {found && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="counterparty-results">
          {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("lines.nothingFound")}</li>}
          {found.map((party) => (
            <li key={party.id}>
              <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => { onPick(party); setQuery(party.name); setFound(null) }}>
                {party.name}{party.voen ? <span className="ml-1 text-muted-foreground tabular-nums">· {party.voen}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="mt-1 text-xs text-destructive">{failed}</p>}
    </div>
  )
}

interface Pickable extends FoundItem { stock: string }

/**
 * «Подбор» («Seçmə», rule B-306): the goods with what is on the document's warehouse at its date; a quantity typed next
 * to an item, «Sənədə köçür» adds the lines.
 */
function PickWindow({ kind, form, onClose, onTake }: { kind: DocumentKind; form: Form; onClose: () => void; onTake: (lines: { item: Pickable; quantity: string }[]) => void }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [search, setSearch] = useState("")
  const [items, setItems] = useState<Pickable[] | null>(null)
  const [failed, setFailed] = useState("")
  const [chosen, setChosen] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ organization: form.legalEntityId, warehouse: form.warehouseId, at: form.date, search: search.trim() })
      warehouseRequest<{ items: Pickable[] }>(`/documents/${kind}/pick?${query.toString()}`)
        .then((answer) => { if (live) { setItems(answer.items); setFailed("") } })
        .catch((error) => { if (live) setFailed(problemText(error)) })
    }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [form.date, form.legalEntityId, form.warehouseId, kind, problemText, search])
  /** An item is taken with a quantity above zero. */
  const taken = (items ?? []).filter((item) => {
    const counted = chosen[item.id] ? lineFigures({ quantity: chosen[item.id], price: "0", vatRate: "none" }, "on_top") : null
    return counted !== null && !("problem" in counted) && toUnits(counted.quantity, SCALE.quantity) > 0n
  })
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 md:p-5" role="dialog" aria-label={t("pick.title")} data-testid="pick-window">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("pick.title")}</h2>
        <Button variant="ghost" size="sm" onClick={onClose} data-testid="pick-close"><X className="size-4" aria-hidden /> {t("pick.close")}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("pick.hint", { date: documentDateText(form.date) })}</p>
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("pick.search")} aria-label={t("pick.search")} data-testid="pick-search" autoComplete="off" />
      {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
      {!items ? <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="max-h-80 overflow-auto rounded-lg border">
          <table className="w-full text-sm" data-testid="pick-items">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2">{t("lines.item")}</th>
                <th className="px-3 py-2 text-right">{t("pick.stock")}</th>
                <th className="px-3 py-2 text-right">{t("lines.quantity")}</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && <tr><td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">{t("lines.nothingFound")}</td></tr>}
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-b-0" data-pick={item.id}>
                  <td className="px-3 py-1.5">{item.name}{item.unit ? <span className="ml-1 text-muted-foreground">· {item.unit}</span> : null}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums" data-testid={`pick-stock-${item.id}`}>{shown(item.stock, SCALE.quantity)}</td>
                  <td className="px-3 py-1">
                    <Input value={chosen[item.id] ?? ""} inputMode="decimal" onChange={(event) => setChosen((before) => ({ ...before, [item.id]: event.target.value }))}
                      aria-label={`${t("lines.quantity")}: ${item.name}`} className="ml-auto h-8 w-28 text-right tabular-nums" data-testid={`pick-quantity-${item.id}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end">
        <Button onClick={() => onTake(taken.map((item) => ({ item, quantity: chosen[item.id] })))} disabled={!taken.length} data-testid="pick-take">
          <ListPlus className="size-4" aria-hidden /> {t("pick.take", { count: taken.length })}
        </Button>
      </div>
    </div>
  )
}

/**
 * A document's form. `id` null — a new one: it gets its number when it is first written. `pathOf` gives the address of
 * a written document, so the page moves to it.
 */
export function DocumentForm({ kind, id, title, back, pathOf, extra, fields = [], accounts = [] }: {
  kind: DocumentKind
  id: string | null
  title: ReactNode
  back: { href: string; label: string }
  pathOf?: (id: string) => string
  /** More of the document's own, under the head. */
  extra?: ReactNode
  /** The fields of the document's own head (card 015 on). */
  fields?: readonly HeadField[]
  accounts?: readonly AccountColumn[]
}) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const router = useRouter()
  const [card, setCard] = useState<DocumentCard | null>(null)
  const [entities, setEntities] = useState<Entity[]>([])
  const [commands, setCommands] = useState<DocumentCommand[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [tried, setTried] = useState(false)
  const [triedPosting, setTriedPosting] = useState(false)
  const [failed, setFailed] = useState("")
  const [lineProblem, setLineProblem] = useState<{ line: number; field: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [basedOpen, setBasedOpen] = useState(false)
  const [warehouses, setWarehouses] = useState<(Entity & { responsible?: string | null })[]>([])
  const [invoice, setInvoice] = useState<InvoiceGlance | null>(null)
  const [invoicesOpen, setInvoicesOpen] = useState(false)
  /** The lines of the invoice this document does not take, said until the page is left. */
  const [left, setLeft] = useState<LeftLine[]>([])
  const [linkedOpen, setLinkedOpen] = useState(false)
  const [linesShown, setLinesShown] = useState(LINES_AT_ONCE)
  /** «Создать на основании» of a CRM invoice opens the new sale with it in the address. */
  const fromInvoice = useSearchParams().get("invoice") ?? ""
  const base = `/documents/${kind}`
  const has = (field: HeadField) => fields.includes(field)
  const lineForm = LINE_FORM[kind]
  /** The opening stock names a warehouse in each line, the program's column «Hesab» standing first (rule A-81). */
  const byWarehouse = lineForm === "cost"
  const counting = lineForm === "count"

  const take = useCallback((next: DocumentCard) => {
    setCard(next)
    setCommands(next.commands)
    setForm(toForm(next))
    setInvoice(next.invoice ?? null)
  }, [])
  const load = useCallback(async () => {
    try {
      if (!id) {
        const answer = await warehouseRequest<{ document: {
          legalEntityId: string | null; date: string; priceMode: PriceMode; warehouseId?: string | null; operation?: Operation | null; commands: DocumentCommand[]
          counterpartyId?: string | null; counterpartyName?: string; invoice?: InvoiceGlance | null; lines?: FilledLine[]; left?: LeftLine[]
          responsible?: string
        }; legalEntities: Entity[]; invoicesOpen?: boolean }>(`${base}/new${fromInvoice ? `?invoice=${encodeURIComponent(fromInvoice)}` : ""}`)
        setEntities(answer.legalEntities)
        setCommands(answer.document.commands)
        setForm({
          legalEntityId: answer.document.legalEntityId ?? "", date: answer.document.date, priceMode: answer.document.priceMode, comment: "", lines: filledLines(answer.document.lines ?? []),
          operation: answer.document.operation ?? null, counterpartyId: answer.document.counterpartyId ?? "", counterpartyName: answer.document.counterpartyName ?? "",
          warehouseId: answer.document.warehouseId ?? "", incomingNumber: "", incomingDate: "", invoiceId: answer.document.invoice?.id ?? "",
          basis: "", costAccountsInLines: false, toWarehouseId: "", responsible: answer.document.responsible ?? "", stocktakingId: "", signed: false, originalReceived: false,
        })
        setInvoice(answer.document.invoice ?? null)
        setLeft(answer.document.left ?? [])
        setInvoicesOpen(answer.invoicesOpen === true)
      } else {
        const answer = await warehouseRequest<{ document: DocumentCard; legalEntities: Entity[]; invoicesOpen?: boolean }>(`${base}/${id}`)
        setEntities(answer.legalEntities)
        setInvoicesOpen(answer.invoicesOpen === true)
        take(answer.document)
      }
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [base, fromInvoice, id, problemText, take])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!has("warehouse") && !byWarehouse) return
    let live = true
    warehouseRequest<{ warehouses: (Entity & { responsible: string | null })[] }>("/warehouses")
      .then((answer) => { if (live) setWarehouses(answer.warehouses.map(({ id: one, name, responsible }) => ({ id: one, name, responsible }))) })
      .catch(() => { if (live) setWarehouses([]) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the head's fields do not change on a page
  }, [])

  const figures = useMemo(() => (form ? form.lines.map((line) => figuresOf(kind, line, form.priceMode)) : []), [form, kind])
  const totals = useMemo(() => documentTotals(figures.filter((one): one is LineFigures => !("problem" in one))), [figures])
  const editable = commands.includes("write")
  const marked = card?.state === "marked"
  const posted = card?.state === "posted"

  const change = (patch: Partial<Form>) => setForm((before) => (before ? { ...before, ...patch } : before))
  /** «Məsul şəxs» goes with the warehouse while it is the warehouse's own; a name written by hand stays. */
  const chooseWarehouse = (warehouseId: string) => setForm((before) => {
    if (!before) return before
    const inCharge = (one: string) => warehouses.find((warehouse) => warehouse.id === one)?.responsible ?? ""
    const own = has("responsible") && (!before.responsible.trim() || before.responsible === inCharge(before.warehouseId))
    return { ...before, warehouseId, ...(own ? { responsible: inCharge(warehouseId) } : {}) }
  })
  const changeLine = (key: string, patch: Partial<FormLine>) => setForm((before) => before && ({ ...before, lines: before.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }))
  const addLine = () => setForm((before) => before && ({ ...before, lines: [...before.lines, { ...NEW_LINE, key: nextKey(), itemId: "", itemName: "", unit: "", quantity: "1", warehouseId: byWarehouse ? before.lines.at(-1)?.warehouseId || before.warehouseId : "" }] }))
  const removeLine = (key: string) => setForm((before) => before && ({ ...before, lines: before.lines.filter((line) => line.key !== key) }))

  /** The first thing that keeps «Записать» — or «Провести» — from going: said at its own field. */
  const problemFor = (posting: boolean) => {
    if (!form) return null
    if (!form.legalEntityId) return { field: "legalEntityId", line: 0 }
    if (has("incoming") && incomingNumberOf(form.incomingNumber) === null) return { field: "incomingNumber", line: 0 }
    if (posting) {
      for (const { field, id: needed } of POSTING_NEEDS) if (has(field) && !form[needed]) return { field: needed, line: 0 }
    }
    for (const [index, line] of form.lines.entries()) {
      if (!line.itemId) return { field: "itemId", line: index + 1 }
      if (byWarehouse && !line.warehouseId) return { field: "warehouseId", line: index + 1 }
      const one = figures[index]
      if (one && "problem" in one) return { field: one.problem === "tooBig" ? (byWarehouse ? "cost" : "price") : one.problem, line: index + 1 }
    }
    return null
  }
  const problem = problemFor(triedPosting)
  const shownProblem = tried ? (problem ?? lineProblem) : lineProblem
  const isProblem = (field: string, line = 0) => shownProblem?.field === field && shownProblem.line === line
  /** The lines drawn: the first parts, and always as far as the line that has a problem. */
  const drawn = Math.max(linesShown, shownProblem?.line ?? 0)

  /** «Записать», «Провести», «Провести и закрыть»: the form as it is on the screen, posted when asked. */
  const write = async (how: "write" | "post" | "postAndClose" = "write") => {
    if (!form) return
    const posting = how !== "write"
    setTried(true)
    setTriedPosting(posting)
    if (problemFor(posting)) return
    setBusy(true)
    setLineProblem(null)
    try {
      const body = {
        legalEntityId: form.legalEntityId, date: form.date, priceMode: form.priceMode, comment: form.comment,
        lines: form.lines.map((line) => ({
          itemId: line.itemId, quantity: line.quantity,
          ...(lineForm === "vat" ? { price: line.price, vatRate: line.vatRate } : {}),
          ...(lineForm === "price" && line.price.trim() ? { price: line.price } : {}),
          ...(byWarehouse ? { warehouseId: line.warehouseId, ...(line.cost.trim() ? { cost: line.cost } : {}) } : {}),
          ...(counting && line.accounted ? { accounted: line.accounted } : {}),
        })),
        ...(has("operation") && form.operation ? { operation: form.operation } : {}),
        ...(has("counterparty") ? { counterpartyId: form.counterpartyId || null } : {}),
        ...(has("warehouse") ? { warehouseId: form.warehouseId || null } : {}),
        ...(has("incoming") ? { incomingNumber: form.incomingNumber, incomingDate: form.incomingDate || null } : {}),
        ...(has("invoice") ? { invoiceId: form.invoiceId || null } : {}),
        ...(has("basis") ? { basis: form.basis } : {}),
        ...(has("costAccounts") ? { costAccountsInLines: form.costAccountsInLines } : {}),
        ...(has("toWarehouse") ? { toWarehouseId: form.toWarehouseId || null } : {}),
        ...(has("responsible") ? { responsible: form.responsible } : {}),
        ...(has("inventory") ? { stocktakingId: form.stocktakingId || null } : {}),
        ...(has("signed") ? { signed: form.signed } : {}),
        ...(has("original") ? { originalReceived: form.originalReceived } : {}),
        ...(posting ? { post: true, key: pressKey() } : {}),
      }
      const answer = card
        ? await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}`, { method: "PATCH", body: { ...body, updatedAt: card.updatedAt } })
        : await warehouseRequest<{ document: DocumentCard }>(base, { method: "POST", body })
      take(answer.document)
      setTried(false)
      setTriedPosting(false)
      setFailed("")
      toast.success(t(posting ? "posted" : "written", { number: answer.document.number }))
      if (how === "postAndClose") router.push(back.href)
      else if (!card && pathOf) router.replace(pathOf(answer.document.id))
    } catch (error) {
      if (error instanceof ErpError && error.code === "LINE_PROBLEM") {
        setLineProblem({ line: Number(error.more.line) || 0, field: String(error.more.field ?? "") })
      } else if (error instanceof ErpError && error.code === "REQUIRED" && typeof error.more.field === "string") {
        setLineProblem({ line: 0, field: error.more.field })
      }
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Отменить проведение», «Пометить на удаление», «Снять пометку»: a press on the document as it is written. */
  const pressOn = async (action: "unpost" | "mark" | "unmark") => {
    if (!card) return
    setBusy(true)
    try {
      take((await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}/${action}`, { method: "POST", body: action === "unmark" ? {} : { key: pressKey() } })).document)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Создать на основании»: the new document opens, not posted. */
  const basedOn = async (target: DocumentKind) => {
    if (!card) return
    setBusy(true)
    setBasedOpen(false)
    try {
      const made = (await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}/based-on`, { method: "POST", body: { kind: target } })).document
      router.push(`${DOCUMENT_PAGES[target]}/${made.id}`)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Заполнить по счёту покупателя» (rule B-316): the invoice's lines take the place of the document's; the invoice is not touched. */
  const fillByInvoice = async () => {
    if (!form?.invoiceId) return
    setBusy(true)
    try {
      const { fill } = await warehouseRequest<{ fill: { invoice: InvoiceGlance; priceMode: PriceMode; lines: FilledLine[]; left: LeftLine[] } }>(`/invoices/${encodeURIComponent(form.invoiceId)}?fill=1`)
      setInvoice(fill.invoice)
      setLeft(fill.left)
      change({
        priceMode: fill.priceMode, lines: filledLines(fill.lines),
        ...(form.counterpartyId || !fill.invoice.counterpartyId ? {} : { counterpartyId: fill.invoice.counterpartyId, counterpartyName: fill.invoice.counterpartyName }),
      })
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** What the warehouse of a stocktaking holds at its date (rule B-435). */
  const readStock = () => {
    const query = new URLSearchParams({ organization: form!.legalEntityId, warehouse: form!.warehouseId, at: form!.date })
    return warehouseRequest<{ lines: { itemId: string; itemName: string; unit: string; quantity: string }[] }>(`${base}/fill?${query.toString()}`)
  }
  const filling = async (run: () => Promise<void>) => {
    setBusy(true)
    try {
      await run()
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Anbarda qalıqlar üzrə doldurmaq»: a line for each item the warehouse holds; the count starts from what the books say. */
  const fillByStock = () => filling(async () => {
    const { lines } = await readStock()
    change({ lines: lines.map((line) => ({ ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, quantity: shown(line.quantity, SCALE.quantity), accounted: line.quantity })) })
  })
  /** The second item of the menu: «Кол-во учет» of the lines read again; «Кол-во факт» stays as counted. */
  const refillAccounted = () => filling(async () => {
    const held = new Map((await readStock()).lines.map((line) => [line.itemId, line.quantity]))
    setForm((before) => before && ({ ...before, lines: before.lines.map((line) => (line.itemId ? { ...line, accounted: held.get(line.itemId) ?? "0.000" } : line)) }))
  })
  /** «İnventarizasiya üzrə doldurmaq» (rule B-444): what the chosen stocktaking found over. */
  const fillByStocktaking = () => filling(async () => {
    const { lines } = await warehouseRequest<{ lines: { itemId: string; itemName: string; unit: string; quantity: string }[] }>(`${base}/fill?stocktaking=${encodeURIComponent(form!.stocktakingId)}`)
    change({ lines: lines.map((line) => ({ ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, quantity: shown(line.quantity, SCALE.quantity) })) })
  })
  /** The price of a line whose item was just chosen: the card's; without one, another item's price does not stay. */
  const priceAfter = (line: FormLine, item: FoundItem) => (lineForm !== "vat" ? line.price : linePrice(item) || (line.itemId ? "" : line.price))
  /** «Подбор» hands its lines over: a line for each item taken, with the price of its card. */
  const takePicked = (picked: { item: Pickable; quantity: string }[]) => {
    setForm((before) => {
      if (!before) return before
      const lines = [...before.lines]
      for (const { item, quantity } of picked) {
        lines.push({ ...NEW_LINE, key: nextKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity, price: linePrice(item), vatRate: item.vatRate ?? "18", accounted: counting ? item.stock : "" })
      }
      return { ...before, lines }
    })
    setPicking(false)
  }
  /** The rows of a table take the place of the lines (rule A-82). */
  const takeOpening = (loaded: OpeningLine[]) => change({ lines: loaded.map((line) => ({
    ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, warehouseId: line.warehouseId, warehouseName: line.warehouseName,
    quantity: shown(line.quantity, SCALE.quantity), cost: line.cost ? shown(line.cost, SCALE.money) : "",
  })) })

  const problemLine = (field: string, line = 0) => (isProblem(field, line) ? <FieldProblem text={t(`problems.${field}` as never)} testId={`problem-${field}-${line}`} /> : null)
  const primaryIs = commands.includes("postAndClose") ? "postAndClose" : "write"
  const canPick = editable && Boolean(form?.legalEntityId && form?.warehouseId)
  const typed = Boolean(form?.lines.length)
  const fillings: Filling[] = !form ? [] : [
    ...(has("invoice") && invoicesOpen ? [{ key: "by-invoice", label: t("fill.byInvoice"), needs: form.invoiceId ? "" : t("fill.needsInvoice"), asks: typed ? t("fill.replaces") : "", onFill: () => void fillByInvoice() }] : []),
    ...(counting ? [
      { key: "by-stock", label: t("fill.byStock"), needs: canPick ? "" : t("pick.needsWarehouse"), asks: typed ? t("fill.replacesByStock") : "", onFill: () => void fillByStock() },
      { key: "accounted", label: t("fill.accounted"), needs: canPick ? "" : t("pick.needsWarehouse"), asks: "", onFill: () => void refillAccounted() },
    ] : []),
    ...(kind === "surplus" ? [{ key: "by-stocktaking", label: t("fill.byStocktaking"), needs: form.stocktakingId ? "" : t("fill.needsStocktaking"), asks: typed ? t("fill.replacesByStocktaking") : "", onFill: () => void fillByStocktaking() }] : []),
  ]
  /** «Счета затрат на закладке «Материалы»»: the tick opens its column in the lines (rule B-461). */
  const accountColumns = form?.costAccountsInLines ? [...accounts, "costAccount" as const] : accounts
  const bankAccount = entities.find((one) => one.id === form?.legalEntityId)?.bankAccount ?? ""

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
          {commands.includes("basedOn") && card && (
            <div className="relative">
              <Button variant="outline" onClick={() => setBasedOpen((open) => !open)} disabled={busy} aria-expanded={basedOpen} data-testid="command-basedOn">
                {t("commands.basedOn")} <ChevronDown className="size-4" aria-hidden />
              </Button>
              {basedOpen && (
                <ul className="absolute right-0 z-30 mt-1 min-w-56 rounded-lg border bg-popover p-1 shadow-md" data-testid="based-on-menu">
                  {card.basedOn.map((target) => (
                    <li key={target}>
                      <button type="button" className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => void basedOn(target)} data-testid={`based-on-${target}`}>
                        {t(`kinds.${target}`)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {card && (
            <Button variant="outline" onClick={() => setLinkedOpen((open) => !open)} aria-expanded={linkedOpen} data-testid="command-linked">
              <Network className="size-4" aria-hidden /> {t("commands.linked")}
            </Button>
          )}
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
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
      {marked && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="document-marked">{t("markedHint")}</p>}
      {posted && <p className="flex items-center gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300" data-testid="document-posted"><Check className="size-4" aria-hidden /> {t(`postedHints.${kind}` as never)}</p>}
      {linkedOpen && card && <LinkedDocuments kind={kind} id={card.id} version={card.updatedAt} onClose={() => setLinkedOpen(false)} />}
      {!form ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="space-y-5">
          <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5" data-testid="document-head">
            {has("operation") && form.operation && (
              <div className="md:col-span-3">
                <span className="text-sm font-medium">{t("head.operation")}</span>
                <p className="mt-1 text-sm" data-testid="document-operation">{t(`operations.${form.operation}`)}</p>
              </div>
            )}
            {has("incoming") && (
              <>
                <div>
                  <Label htmlFor="document-incoming-number">{t("head.incomingNumber")}</Label>
                  <Input id="document-incoming-number" value={form.incomingNumber} disabled={!editable} maxLength={40} onChange={(event) => change({ incomingNumber: event.target.value })}
                    onBlur={() => { const kept = incomingNumberOf(form.incomingNumber); if (kept !== null) change({ incomingNumber: kept }) }}
                    placeholder="MT000000000000" className={cn("mt-1.5 tabular-nums", isProblem("incomingNumber") && PROBLEM_FIELD)} data-testid="document-incoming-number" autoComplete="off" />
                  {problemLine("incomingNumber")}
                  {/* Who gave the number and when: on a posted document it is the only trace of the change (rule E-06). */}
                  {card?.eqaimeEntry && (
                    <p className="mt-1 text-xs text-muted-foreground" data-testid="document-eqaime-entry">{t("head.eqaimeEntry", { name: card.eqaimeEntry.authorName, at: documentDateText(card.eqaimeEntry.at).slice(0, 16) })}</p>
                  )}
                </div>
                <div>
                  <Label htmlFor="document-incoming-date">{t("head.incomingDate")}</Label>
                  <Input id="document-incoming-date" type="date" value={form.incomingDate} disabled={!editable} onChange={(event) => change({ incomingDate: event.target.value })}
                    className="mt-1.5 tabular-nums" data-testid="document-incoming-date" />
                </div>
                <div className="max-md:hidden" />
              </>
            )}
            <div>
              <Label htmlFor="document-number">{t("head.number")}</Label>
              <Input id="document-number" value={card?.number ?? ""} readOnly placeholder={t("head.numberLater")} className="mt-1.5 bg-muted/40 tabular-nums" data-testid="document-number" />
            </div>
            <div>
              <Label htmlFor="document-date">{t("head.date")}</Label>
              <Input id="document-date" type="datetime-local" step={1} value={form.date} disabled={!editable}
                onChange={(event) => event.target.value && change({ date: event.target.value.length === 16 ? `${event.target.value}:00` : event.target.value.slice(0, 19) })}
                className="mt-1.5 tabular-nums" data-testid="document-date" />
            </div>
            <div>
              <Label htmlFor="document-organization">{t("head.organization")}</Label>
              <select id="document-organization" value={form.legalEntityId} disabled={!editable} onChange={(event) => change({ legalEntityId: event.target.value })}
                className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("legalEntityId") && PROBLEM_FIELD)} data-testid="document-organization">
                <option value="">{t("head.chooseOrganization")}</option>
                {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
              </select>
              {problemLine("legalEntityId")}
            </div>
            {has("counterparty") && (
              <div>
                <Label htmlFor="document-counterparty">{t("head.counterparty")}</Label>
                <CounterpartyPicker form={form} disabled={!editable} invalid={isProblem("counterpartyId")} onPick={(party) => change({ counterpartyId: party.id, counterpartyName: party.name })} />
                {problemLine("counterpartyId")}
              </div>
            )}
            {has("contract") && (
              <div>
                <Label htmlFor="document-contract">{t("head.contract")}</Label>
                <Input id="document-contract" value="" readOnly placeholder={t("head.noContract")} className="mt-1.5 bg-muted/40" data-testid="document-contract" />
              </div>
            )}
            {/* The CRM's invoice: for who sees invoices; the one that stands stays with everyone's change. */}
            {has("invoice") && invoicesOpen && (
              <InvoiceField chosen={invoice} counterpartyId={form.counterpartyId} disabled={!editable}
                onPick={(one) => { setInvoice(one); setLeft([]); change({ invoiceId: one?.id ?? "" }) }} />
            )}
            {has("warehouse") && (
              <div>
                <Label htmlFor="document-warehouse">{t(has("toWarehouse") ? "head.sender" : "head.warehouse")}</Label>
                <select id="document-warehouse" value={form.warehouseId} disabled={!editable} onChange={(event) => chooseWarehouse(event.target.value)}
                  className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("warehouseId") && PROBLEM_FIELD)} data-testid="document-warehouse">
                  <option value="">{t("head.chooseWarehouse")}</option>
                  {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  {form.warehouseId && !warehouses.some((one) => one.id === form.warehouseId) && card?.warehouseName && <option value={form.warehouseId}>{card.warehouseName}</option>}
                </select>
                {problemLine("warehouseId")}
              </div>
            )}
            {has("toWarehouse") && (
              <div>
                <Label htmlFor="document-to-warehouse">{t("head.recipient")}</Label>
                <select id="document-to-warehouse" value={form.toWarehouseId} disabled={!editable} onChange={(event) => change({ toWarehouseId: event.target.value })}
                  className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("toWarehouseId") && PROBLEM_FIELD)} data-testid="document-to-warehouse">
                  <option value="">{t("head.chooseWarehouse")}</option>
                  {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  {form.toWarehouseId && !warehouses.some((one) => one.id === form.toWarehouseId) && card?.toWarehouseName && <option value={form.toWarehouseId}>{card.toWarehouseName}</option>}
                </select>
                {problemLine("toWarehouseId")}
              </div>
            )}
            {has("responsible") && (
              <div>
                <Label htmlFor="document-responsible">{t("head.responsible")}</Label>
                <Input id="document-responsible" value={form.responsible} disabled={!editable} maxLength={DOCUMENT_LIMITS.responsible} onChange={(event) => change({ responsible: event.target.value })} className="mt-1.5" data-testid="document-responsible" autoComplete="off" />
              </div>
            )}
            {has("inventory") && (
              <StocktakingField chosen={card?.stocktaking ?? null} value={form.stocktakingId} legalEntityId={form.legalEntityId} warehouseId={form.warehouseId} disabled={!editable}
                onPick={(one) => change({ stocktakingId: one })} />
            )}
            {has("priceKind") && (
              <div>
                <span className="text-sm font-medium">{t("head.priceKind")}</span>
                <p className="mt-2.5 text-sm text-muted-foreground" data-testid="document-price-kind">{t("head.noPriceKind")}</p>
              </div>
            )}
            {has("costAccounts") && (
              <label className="flex items-start gap-2 text-sm md:col-span-3">
                <input type="checkbox" checked={form.costAccountsInLines} disabled={!editable} onChange={(event) => change({ costAccountsInLines: event.target.checked })}
                  className="mt-0.5 size-4" data-testid="document-cost-accounts" />
                {t("head.costAccounts")}
              </label>
            )}
            {/* As in the program: an organization without a bank account has no such field. */}
            {has("bank") && bankAccount && (
              <div>
                <Label htmlFor="document-bank">{t("head.bank")}</Label>
                <Input id="document-bank" value={bankAccount} readOnly className="mt-1.5 bg-muted/40 tabular-nums" data-testid="document-bank" />
              </div>
            )}
            {has("settlement") && (
              <div className="md:col-span-2">
                <span className="text-sm font-medium">{t("head.settlement")}</span>
                <p className="mt-2.5 text-sm text-muted-foreground" data-testid="document-settlement">{t("head.settlementText", { date: documentDateText(form.date).slice(0, 10) })}</p>
              </div>
            )}
            {extra}
          </div>

          {lineForm === "vat" && (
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
            </fieldset>
          )}

          {byWarehouse && editable && <OpeningFile replaces={form.lines.length > 0} onTake={takeOpening} />}

          <div className="rounded-xl border bg-card">
            {TABS.includes(kind) && <h2 className="border-b px-4 py-2.5 text-sm font-semibold" data-testid="document-tab">{t(`tabs.${kind}` as never)}</h2>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="document-lines">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="w-10 px-3 py-2.5">{t("lines.no")}</th>
                    {byWarehouse && accountColumns.map((column) => <th key={column} className="px-3 py-2.5" data-account={column}>{t("lines.openingAccount")}</th>)}
                    <th className="px-3 py-2.5">{t("lines.item")}</th>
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
                    {byWarehouse && <th className="px-3 py-2.5 text-right">{t("lines.cost")}</th>}
                    {!byWarehouse && accountColumns.map((column) => <th key={column} className="px-3 py-2.5" data-account={column}>{t(`lines.${column}`)}</th>)}
                    <th className="w-10 px-2 py-2.5"><span className="sr-only">{t("lines.remove")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {form.lines.length === 0 && (
                    <tr><td colSpan={9 + accountColumns.length} className="px-3 py-6 text-center text-muted-foreground" data-testid="lines-empty">{t("lines.empty")}</td></tr>
                  )}
                  {form.lines.slice(0, drawn).map((line, index) => {
                    const one = figures[index]
                    const ok = one && !("problem" in one) ? one : null
                    const no = index + 1
                    return (
                      <tr key={line.key} className="border-b align-top last:border-b-0" data-line={no}>
                        <td className="px-3 pb-2 pt-3 tabular-nums text-muted-foreground">{no}</td>
                        {byWarehouse && accountColumns.map((column) => <td key={column} className="px-3 pb-2 pt-3 text-muted-foreground" data-testid={`line-${ACCOUNT_CELL[column]}-${no}`} />)}
                        <td className="px-3 py-1.5">
                          <ItemPicker kind={kind} line={line} disabled={!editable} invalid={isProblem("itemId", no)}
                            onPick={(item) => changeLine(line.key, { itemId: item.id, itemName: item.name, unit: item.unit, vatRate: item.vatRate ?? "18", price: priceAfter(line, item), accounted: "" })} />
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
                                aria-label={t("lines.price")} className={cn("ml-auto h-8 w-28 text-right tabular-nums", isProblem("price", no) && PROBLEM_FIELD)} data-testid={`line-price-${no}`} />
                              {problemLine("price", no)}
                            </td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-amount-${no}`}>{ok ? shown(ok.amount, SCALE.money) : "—"}</td>
                          </>
                        )}
                        {lineForm === "vat" && (
                          <>
                            <td className="px-3 py-1.5">
                              <select value={line.vatRate} disabled={!editable} onChange={(event) => changeLine(line.key, { vatRate: event.target.value as VatRate })}
                                aria-label={t("lines.vatRate")} className="h-8 rounded-lg border border-input bg-background px-2 text-sm" data-testid={`line-rate-${no}`}>
                                {VAT_RATES.map((rate) => <option key={rate} value={rate}>{t(`rates.${rate}`)}</option>)}
                              </select>
                            </td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right tabular-nums" data-testid={`line-vat-${no}`}>{ok ? shown(ok.vat, SCALE.lineVat) : "—"}</td>
                            <td className="whitespace-nowrap px-3 pb-2 pt-3 text-right font-medium tabular-nums" data-testid={`line-total-${no}`}>{ok ? shown(ok.total, SCALE.money) : "—"}</td>
                          </>
                        )}
                        {byWarehouse && (
                          <td className="px-3 py-1.5">
                            <Input value={line.cost} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { cost: event.target.value })}
                              onBlur={() => ok && line.cost.trim() && changeLine(line.key, { cost: shown(ok.amount, SCALE.money) })}
                              aria-label={t("lines.cost")} className={cn("ml-auto h-8 w-32 text-right tabular-nums", isProblem("cost", no) && PROBLEM_FIELD)} data-testid={`line-cost-${no}`} />
                            {problemLine("cost", no)}
                          </td>
                        )}
                        {/* The accounts come with the slice of value (cards 023–026): empty, not made up. */}
                        {!byWarehouse && accountColumns.map((column) => <td key={column} className="px-3 pb-2 pt-3 text-muted-foreground" data-testid={`line-${ACCOUNT_CELL[column]}-${no}`} />)}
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
            {form.lines.length > drawn && (
              <div className="border-t p-3 text-center">
                <Button variant="outline" size="sm" onClick={() => setLinesShown(drawn + LINES_AT_ONCE)} data-testid="lines-more">{t("lines.more", { shown: drawn, all: form.lines.length })}</Button>
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-4 border-t p-3 md:p-4">
              {editable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={addLine} data-testid="line-add"><Plus className="size-4" aria-hidden /> {t("lines.add")}</Button>
                  {fillings.length > 0 && <FillMenu fillings={fillings} busy={busy} />}
                  {has("warehouse") && (
                    <Button variant="outline" size="sm" onClick={() => setPicking(true)} disabled={!canPick} title={canPick ? undefined : t("pick.needsWarehouse")} data-testid="line-pick">
                      <ListPlus className="size-4" aria-hidden /> {t("pick.open")}
                    </Button>
                  )}
                  {has("warehouse") && !canPick && <span className="text-xs text-muted-foreground">{t("pick.needsWarehouse")}</span>}
                </div>
              ) : <span />}
              {/* The value of what was counted comes with the accounts: the foot of a stocktaking names its two sums (rule B-432). */}
              {counting && (
                <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" data-testid="count-totals">
                  <dt className="text-muted-foreground">{t("totals.fact")}</dt><dd className="text-right">—</dd>
                  <dt className="text-muted-foreground">{t("totals.accounted")}</dt><dd className="text-right">—</dd>
                </dl>
              )}
              {hasSums(kind) && (
                <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" data-testid="document-totals">
                  {lineForm === "vat" && <><dt className="text-muted-foreground">{t("totals.vat")}</dt><dd className="text-right tabular-nums" data-testid="total-vat">{shown(totals.vat, SCALE.money)}</dd></>}
                  <dt className="font-semibold">{t("totals.total")}</dt><dd className="text-right font-semibold tabular-nums" data-testid="total-total">{shown(totals.total, SCALE.money)}</dd>
                </dl>
              )}
            </div>
          </div>

          {/* The program's columns of an import: named as not there, as the first version leaves them out. */}
          {TABS.includes(kind) && <p className="text-xs text-muted-foreground" data-testid="lines-import-later">{t("lines.importLater")}</p>}

          {invoice && <InvoiceDifference invoice={invoice} total={totals.total} left={left} />}

          {picking && <PickWindow kind={kind} form={form} onClose={() => setPicking(false)} onTake={takePicked} />}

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
export function DocumentList({ kind, title, back, pathOf, columns = FRAME_COLUMNS, filter }: {
  kind: DocumentKind; title: ReactNode; back: { href: string; label: string }; pathOf: (id: string) => string; columns?: readonly ListColumn[]
  /** «Организация:» over the list (rule A-04): the page puts `LegalEntityFilter` here; the list reads what it chose. */
  filter?: ReactNode
}) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [chosen] = useLegalEntityFilter()
  const [data, setData] = useState<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean }>(`/documents/${kind}${chosen ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(chosen)}` : ""}`)
      .then((answer) => { if (live) setData(answer) })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [chosen, kind, problemText])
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
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="documents-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="w-10 px-3 py-2.5"><span className="sr-only">{t("list.state")}</span></th>
                {columns.map((column) => (
                  <th key={column} className={cn("px-3 py-2.5", RIGHT.includes(column) && "text-right", NARROW_HIDDEN[column])} data-column={column}>{t(`list.${column}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.documents.length === 0 && <tr><td colSpan={columns.length + 1} className="px-3 py-8 text-center text-muted-foreground" data-testid="documents-empty">{t("list.empty")}</td></tr>}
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
