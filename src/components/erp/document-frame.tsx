"use client"

/**
 * The frame every document of the books shares (ERP card 014): the form — organization, number, date with the time,
 * «Цены и валюта» with «НДС сверху» / «НДС в сумме», the lines with «% НДС», «НДС», «Всего», the comment — and the
 * list. Commands come as the cards bring them; here «Записать» and «Пометить на удаление / Снять пометку». No field
 * «Статус»: a marked document is struck through, as in the program. Each document (card 015 on) puts it on its page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, CircleDashed, Loader2, Plus, Save, Trash2, Undo2, X } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { SettingsPage } from "@/components/erp/settings-page"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  documentTotals, formatFigure, lineFigures, PRICE_MODES, SCALE, VAT_RATES,
  type LineFigures, type PriceMode, type VatRate,
} from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, documentDateText, type DocumentCommand, type DocumentKind } from "@/lib/erp/documents"
import type { DocumentCard, DocumentHead } from "@/lib/erp/documents-store"
import { cn } from "@/lib/utils"

interface Entity { id: string; name: string }
interface FormLine { key: string; itemId: string; itemName: string; unit: string; quantity: string; price: string; vatRate: VatRate }
interface Form { legalEntityId: string; date: string; priceMode: PriceMode; comment: string; lines: FormLine[] }

let keys = 0
const nextKey = () => `line-${++keys}`
/** «15.25» as the screen shows it: «15,25» (rule A-69). */
const shown = (decimal: string, scale: number) => formatFigure(decimal, scale)

const toForm = (card: DocumentCard): Form => ({
  legalEntityId: card.legalEntityId, date: card.date, priceMode: card.priceMode, comment: card.comment,
  lines: card.lines.map((line) => ({
    key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
    quantity: shown(line.quantity, SCALE.quantity), price: shown(line.price, SCALE.price), vatRate: line.vatRate,
  })),
})

/** The item of a line: a search through «Номенклатура». */
function ItemPicker({ line, disabled, invalid, onPick }: { line: FormLine; disabled: boolean; invalid: boolean; onPick: (item: { id: string; name: string; unit: string; vatRate: VatRate | null }) => void }) {
  const t = useTranslations("erpDocuments")
  const [query, setQuery] = useState(line.itemName)
  const [found, setFound] = useState<{ id: string; name: string; unit: string; vatRate: VatRate | null }[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { setQuery(line.itemName) }, [line.itemName])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        const answer = await warehouseRequest<{ items: { id: string; name: string; unit: string; vatRate: VatRate | null }[] }>(`/nomenclature?search=${encodeURIComponent(text.trim())}`)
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

/**
 * A document's form. `id` null — a new one: it gets its number when it is first written. `pathOf` gives the address of
 * a written document, so the page moves to it.
 */
export function DocumentForm({ kind, id, title, back, pathOf, extra }: {
  kind: DocumentKind
  id: string | null
  title: ReactNode
  back: { href: string; label: string }
  pathOf?: (id: string) => string
  /** The document's own fields (card 015 on), under the head. */
  extra?: ReactNode
}) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const router = useRouter()
  const [card, setCard] = useState<DocumentCard | null>(null)
  const [entities, setEntities] = useState<Entity[]>([])
  const [commands, setCommands] = useState<DocumentCommand[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState("")
  const [lineProblem, setLineProblem] = useState<{ line: number; field: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const base = `/documents/${kind}`

  const take = useCallback((next: DocumentCard) => {
    setCard(next)
    setCommands(next.commands)
    setForm(toForm(next))
  }, [])
  const load = useCallback(async () => {
    try {
      if (!id) {
        const answer = await warehouseRequest<{ document: { legalEntityId: string | null; date: string; priceMode: PriceMode; commands: DocumentCommand[] }; legalEntities: Entity[] }>(`${base}/new`)
        setEntities(answer.legalEntities)
        setCommands(answer.document.commands)
        setForm({ legalEntityId: answer.document.legalEntityId ?? "", date: answer.document.date, priceMode: answer.document.priceMode, comment: "", lines: [] })
      } else {
        const answer = await warehouseRequest<{ document: DocumentCard; legalEntities: Entity[] }>(`${base}/${id}`)
        setEntities(answer.legalEntities)
        take(answer.document)
      }
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [base, id, problemText, take])
  useEffect(() => { void load() }, [load])

  const figures = useMemo(() => (form ? form.lines.map((line) => lineFigures({ quantity: line.quantity, price: line.price, vatRate: line.vatRate }, form.priceMode)) : []), [form])
  const totals = useMemo(() => documentTotals(figures.filter((one): one is LineFigures => !("problem" in one))), [figures])
  const editable = commands.includes("write")
  const marked = card?.state === "marked"

  const change = (patch: Partial<Form>) => setForm((before) => (before ? { ...before, ...patch } : before))
  const changeLine = (key: string, patch: Partial<FormLine>) => setForm((before) => before && ({ ...before, lines: before.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }))
  const addLine = () => setForm((before) => before && ({ ...before, lines: [...before.lines, { key: nextKey(), itemId: "", itemName: "", unit: "", quantity: "1", price: "", vatRate: "18" }] }))
  const removeLine = (key: string) => setForm((before) => before && ({ ...before, lines: before.lines.filter((line) => line.key !== key) }))

  /** The first thing that keeps «Записать» from going: said at its own field. */
  const problem = (() => {
    if (!form) return null
    if (!form.legalEntityId) return { field: "legalEntityId", line: 0 }
    for (const [index, line] of form.lines.entries()) {
      if (!line.itemId) return { field: "itemId", line: index + 1 }
      const one = figures[index]
      if (one && "problem" in one) return { field: one.problem === "tooBig" ? "price" : one.problem, line: index + 1 }
    }
    return null
  })()
  const shownProblem = tried ? (problem ?? lineProblem) : lineProblem
  const isProblem = (field: string, line = 0) => shownProblem?.field === field && shownProblem.line === line

  const write = async () => {
    if (!form) return
    setTried(true)
    if (problem) return
    setBusy(true)
    setLineProblem(null)
    try {
      const body = {
        legalEntityId: form.legalEntityId, date: form.date, priceMode: form.priceMode, comment: form.comment,
        lines: form.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity, price: line.price, vatRate: line.vatRate })),
      }
      const answer = card
        ? await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}`, { method: "PATCH", body: { ...body, updatedAt: card.updatedAt } })
        : await warehouseRequest<{ document: DocumentCard }>(base, { method: "POST", body })
      take(answer.document)
      setTried(false)
      setFailed("")
      toast.success(t("written", { number: answer.document.number }))
      if (!card && pathOf) router.replace(pathOf(answer.document.id))
    } catch (error) {
      if (error instanceof ErpError && error.code === "LINE_PROBLEM") {
        setLineProblem({ line: Number(error.more.line) || 0, field: String(error.more.field ?? "") })
      }
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const setMark = async (mark: boolean) => {
    if (!card) return
    setBusy(true)
    try {
      take((await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}/${mark ? "mark" : "unmark"}`, { method: "POST" })).document)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }

  const problemLine = (field: string, line = 0) => (isProblem(field, line) ? <FieldProblem text={t(`problems.${field}` as never)} testId={`problem-${field}-${line}`} /> : null)

  return (
    <SettingsPage title={<span className={cn(marked && "text-muted-foreground line-through")}>{title}{card ? ` ${t("numberOfDate", { number: card.number, date: documentDateText(card.date) })}` : ""}</span>} back={back}
      actions={(
        <div className="flex flex-wrap gap-2" data-testid="document-commands">
          {commands.includes("write") && (
            <Button onClick={() => void write()} disabled={busy || !form} data-testid="command-write">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} {t("commands.write")}
            </Button>
          )}
          {commands.includes("mark") && (
            <Button variant="outline" onClick={() => void setMark(true)} disabled={busy} data-testid="command-mark">
              <Trash2 className="size-4" aria-hidden /> {t("commands.mark")}
            </Button>
          )}
          {commands.includes("unmark") && (
            <Button variant="outline" onClick={() => void setMark(false)} disabled={busy} data-testid="command-unmark">
              <Undo2 className="size-4" aria-hidden /> {t("commands.unmark")}
            </Button>
          )}
        </div>
      )}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
      {marked && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="document-marked">{t("markedHint")}</p>}
      {!form ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="space-y-5">
          <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3 md:p-5" data-testid="document-head">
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
            {extra}
          </div>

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

          <div className="rounded-xl border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="document-lines">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="w-10 px-3 py-2.5">{t("lines.no")}</th>
                    <th className="px-3 py-2.5">{t("lines.item")}</th>
                    <th className="px-3 py-2.5 text-right">{t("lines.quantity")}</th>
                    <th className="px-3 py-2.5 text-right">{t("lines.price")}</th>
                    <th className="px-3 py-2.5 text-right">{t("lines.amount")}</th>
                    <th className="px-3 py-2.5">{t("lines.vatRate")}</th>
                    <th className="px-3 py-2.5 text-right">{t("lines.vat")}</th>
                    <th className="px-3 py-2.5 text-right">{t("lines.total")}</th>
                    <th className="w-10 px-2 py-2.5"><span className="sr-only">{t("lines.remove")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {form.lines.length === 0 && (
                    <tr><td colSpan={9} className="px-3 py-6 text-center text-muted-foreground" data-testid="lines-empty">{t("lines.empty")}</td></tr>
                  )}
                  {form.lines.map((line, index) => {
                    const one = figures[index]
                    const ok = one && !("problem" in one) ? one : null
                    const no = index + 1
                    return (
                      <tr key={line.key} className="border-b align-top last:border-b-0" data-line={no}>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{no}</td>
                        <td className="px-3 py-1.5">
                          <ItemPicker line={line} disabled={!editable} invalid={isProblem("itemId", no)}
                            onPick={(item) => changeLine(line.key, { itemId: item.id, itemName: item.name, unit: item.unit, vatRate: item.vatRate ?? "18" })} />
                          {problemLine("itemId", no)}
                        </td>
                        <td className="px-3 py-1.5">
                          <Input value={line.quantity} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { quantity: event.target.value })}
                            onBlur={() => ok && changeLine(line.key, { quantity: shown(ok.quantity, SCALE.quantity) })}
                            aria-label={t("lines.quantity")} className={cn("h-8 w-28 text-right tabular-nums", isProblem("quantity", no) && PROBLEM_FIELD)} data-testid={`line-quantity-${no}`} />
                          {problemLine("quantity", no)}
                        </td>
                        <td className="px-3 py-1.5">
                          <Input value={line.price} disabled={!editable} inputMode="decimal" onChange={(event) => changeLine(line.key, { price: event.target.value })}
                            onBlur={() => ok && changeLine(line.key, { price: shown(ok.price, SCALE.price) })}
                            aria-label={t("lines.price")} className={cn("h-8 w-28 text-right tabular-nums", isProblem("price", no) && PROBLEM_FIELD)} data-testid={`line-price-${no}`} />
                          {problemLine("price", no)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-testid={`line-amount-${no}`}>{ok ? shown(ok.amount, SCALE.money) : "—"}</td>
                        <td className="px-3 py-1.5">
                          <select value={line.vatRate} disabled={!editable} onChange={(event) => changeLine(line.key, { vatRate: event.target.value as VatRate })}
                            aria-label={t("lines.vatRate")} className="h-8 rounded-lg border border-input bg-background px-2 text-sm" data-testid={`line-rate-${no}`}>
                            {VAT_RATES.map((rate) => <option key={rate} value={rate}>{t(`rates.${rate}`)}</option>)}
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-testid={`line-vat-${no}`}>{ok ? shown(ok.vat, SCALE.lineVat) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums" data-testid={`line-total-${no}`}>{ok ? shown(ok.total, SCALE.money) : "—"}</td>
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
            <div className="flex flex-wrap items-start justify-between gap-4 border-t p-3 md:p-4">
              {editable ? <Button variant="outline" size="sm" onClick={addLine} data-testid="line-add"><Plus className="size-4" aria-hidden /> {t("lines.add")}</Button> : <span />}
              <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" data-testid="document-totals">
                <dt className="text-muted-foreground">{t("totals.vat")}</dt><dd className="text-right tabular-nums" data-testid="total-vat">{shown(totals.vat, SCALE.money)}</dd>
                <dt className="font-semibold">{t("totals.total")}</dt><dd className="text-right font-semibold tabular-nums" data-testid="total-total">{shown(totals.total, SCALE.money)}</dd>
              </dl>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-4 md:p-5">
            <Label htmlFor="document-comment">{t("head.comment")}</Label>
            <Textarea id="document-comment" value={form.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} onChange={(event) => change({ comment: event.target.value })} className="mt-1.5" rows={2} data-testid="document-comment" />
          </div>
        </div>
      )}
    </SettingsPage>
  )
}

const STATE_ICON = { draft: CircleDashed, posted: Check, marked: Trash2 } as const

/** A kind's list of documents: the newest first; a marked one struck through. */
export function DocumentList({ kind, title, back, pathOf }: { kind: DocumentKind; title: ReactNode; back: { href: string; label: string }; pathOf: (id: string) => string }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [data, setData] = useState<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ documents: DocumentHead[]; more: boolean; mayWrite: boolean }>(`/documents/${kind}`)
      .then((answer) => { if (live) setData(answer) })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [kind, problemText])
  return (
    <SettingsPage title={title} back={back}
      actions={data?.mayWrite ? <Button asChild data-testid="document-create"><Link href={pathOf("new")}><Plus className="size-4" aria-hidden /> {t("commands.create")}</Link></Button> : undefined}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="documents-table">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="w-10 px-3 py-2.5"><span className="sr-only">{t("list.state")}</span></th>
                <th className="px-3 py-2.5">{t("list.date")}</th>
                <th className="px-3 py-2.5">{t("list.number")}</th>
                <th className="px-3 py-2.5 max-md:hidden">{t("list.organization")}</th>
                <th className="px-3 py-2.5 text-right">{t("list.total")}</th>
                <th className="px-3 py-2.5 max-lg:hidden">{t("list.author")}</th>
                <th className="px-3 py-2.5 max-lg:hidden">{t("list.comment")}</th>
              </tr>
            </thead>
            <tbody>
              {data.documents.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground" data-testid="documents-empty">{t("list.empty")}</td></tr>}
              {data.documents.map((row) => {
                const Icon = STATE_ICON[row.state]
                const marked = row.state === "marked"
                return (
                  <tr key={row.id} className={cn("border-b last:border-b-0", marked && "text-muted-foreground line-through")} data-document={row.number} data-state={row.state}>
                    <td className="px-3 py-2.5"><Icon className={cn("size-4", row.state === "posted" ? "text-emerald-600" : "text-muted-foreground")} aria-label={t(`states.${row.state}`)} /></td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums"><Link href={pathOf(row.id)} className="hover:underline">{documentDateText(row.date)}</Link></td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums"><Link href={pathOf(row.id)} className="font-medium hover:underline">{row.number}</Link></td>
                    <td className="px-3 py-2.5 max-md:hidden">{row.legalEntityName}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{shown(row.totals.total, SCALE.money)}</td>
                    <td className="px-3 py-2.5 max-lg:hidden">{row.authorName}</td>
                    <td className="px-3 py-2.5 max-lg:hidden"><span className="line-clamp-1">{row.comment}</span></td>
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
