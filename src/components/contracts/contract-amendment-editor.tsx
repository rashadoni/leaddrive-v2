"use client"

/**
 * «Дополнительное соглашение» — the third document of the chain (owner 2026-12-02, mock «Договор после подписи»,
 * screen «Доп. соглашение», «Давай»): what changes — protocol lines from a day, the contract's term, a clause, or
 * several of them at once (owner 2026-12-20) —
 * its text as it goes for signature, and what happens once both sides sign it. The signed contract text is never
 * rewritten. Rules and words: src/lib/clm/contract-amendment.ts; what a signed one does:
 * src/lib/clm/contract-amendment-server.ts.
 */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Check, FileDown, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { CancelDocumentDialog } from "@/components/contracts/cancel-document-dialog"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { ContractDocumentSigning } from "@/components/contracts/contract-document-signing"
import { documentDayLabel } from "@/components/contracts/contract-document-paper-signature"
import { discountedTotals, lineAmount, moneyText, quantityText, typedNumber } from "@/lib/clm/contract-documents"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { LINE_SECTIONS, hasSections, sectionOf, type LineSection } from "@/lib/clm/payment-schedule"
import {
  CHANGE_KINDS,
  MAX_CLAUSE_CHARS,
  amendmentParagraphs,
  amendmentProblem,
  changeKindsOf,
  lineChanges,
  type AmendmentLine,
  type BaseLine,
  type ChangeKind,
} from "@/lib/clm/contract-amendment"

export interface AmendmentDocData {
  id: string
  number: number
  status: "draft" | "in_signing" | "signed" | "cancelled"
  documentDate: string
  validFrom: string | null
  newEndDate: string | null
  clauseText: string | null
  /** As stored: «lines», «term,text»… (changeKindsOf reads it). */
  changeKind: string | null
  currency: string
  vatRate: number
  signedAt: string | null
  contract: { id: string; contractNumber: string; title: string; status?: string }
  facts?: { contractDate?: string | null }
  lines: Array<{ productId: string | null; name: string; unit: string | null; quantity: number | null; unitPrice: number; section?: LineSection | null; baseLineId?: string | null }>
  amendmentView: { base: { number: number; lines: BaseLine[]; discounts?: { one_time: number; monthly: number } } | null; contractStart: string | null; contractEnd: string | null; problem: string | null } | null
  resultProtocol: { id: string; number: number } | null
  paperSigned?: { signedAt: string; scan: { fileName: string; originalName: string } | null } | null
}

interface Row {
  key: string
  baseLineId: string | null
  productId: string | null
  name: string
  unit: string
  quantity: string
  unitPrice: string
  section: LineSection | null
}

let keySeq = 0
const nextKey = () => `a${++keySeq}`
const isoDay = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "")
/** A cell's number as typed — «3 441,47» and «1.200,50» read too; NaN — not a number (the cell says so). */
const num = (s: string) => typedNumber(s)
/** For the sums and the text: a number that cannot be read counts as nothing, never as «NaN». */
const readable = (n: number | null) => (n === null || Number.isNaN(n) ? null : n)
const dayDate = (value: string) => (value ? new Date(`${value}T00:00:00Z`) : null)
const toRow = (l: AmendmentDocData["lines"][number] | BaseLine, baseLineId: string | null): Row => ({
  key: nextKey(),
  baseLineId,
  productId: l.productId ?? null,
  name: l.name,
  unit: l.unit ?? "",
  quantity: l.quantity === null ? "" : String(l.quantity),
  unitPrice: String(l.unitPrice),
  section: l.section ?? null,
})

export function ContractAmendmentEditor({ contractId, doc, onReload }: { contractId: string; doc: AmendmentDocData; onReload: () => Promise<void> | void }) {
  const t = useTranslations("contractAmendment")
  const td = useTranslations("contractDocuments")
  const locale = useLocale()
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  const router = useRouter()
  const savedKinds: ChangeKind[] = changeKindsOf(doc.changeKind)
  const base = doc.amendmentView?.base ?? null
  const [kinds, setKinds] = useState<ChangeKind[]>(savedKinds)
  const has = (k: ChangeKind) => kinds.includes(k)
  const saidOnce = (k: ChangeKind) => savedKinds.includes(k)
  const [documentDate, setDocumentDate] = useState(isoDay(doc.documentDate))
  const [validFrom, setValidFrom] = useState(isoDay(doc.validFrom))
  const [newEndDate, setNewEndDate] = useState(isoDay(doc.newEndDate))
  const [clause, setClause] = useState(doc.clauseText ?? "")
  const [rows, setRows] = useState<Row[]>(() => doc.lines.map((l) => toRow(l, l.baseLineId ?? null)))
  const [dirty, setDirty] = useState(false)
  const leaveGuard = useLeaveGuard(dirty)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  // «Yadda saxla» was pressed with something to fix: from then on an empty name says so too
  const [tried, setTried] = useState(false)

  // A fresh read (after a save or a signature) is what the form shows.
  useEffect(() => {
    setKinds(changeKindsOf(doc.changeKind))
    setDocumentDate(isoDay(doc.documentDate))
    setValidFrom(isoDay(doc.validFrom))
    setNewEndDate(isoDay(doc.newEndDate))
    setClause(doc.clauseText ?? "")
    setRows(doc.lines.map((l) => toRow(l, l.baseLineId ?? null)))
    setDirty(false)
  }, [doc])

  const editable = doc.status === "draft"
  const showAfter = doc.status === "draft" || doc.status === "in_signing"
  const touch = () => {
    setDirty(true)
    setSaved(false)
  }
  const lines: AmendmentLine[] = useMemo(
    () =>
      rows.map((r) => ({
        productId: r.productId,
        name: r.name.trim(),
        unit: r.unit.trim() || null,
        quantity: readable(num(r.quantity)),
        unitPrice: readable(num(r.unitPrice)) ?? 0,
        section: r.section,
        baseLineId: r.baseLineId,
      })),
    [rows],
  )
  const baseLines = base?.lines ?? []
  const sectioned = hasSections(baseLines) || rows.some((r) => r.section)
  const changes = has("lines") && base ? lineChanges(baseLines, lines) : []
  const contractEnd = doc.amendmentView?.contractEnd ?? null
  const problem = amendmentProblem({
    changeKind: kinds,
    validFrom: dayDate(validFrom),
    hasBase: Boolean(base),
    changes,
    newEndDate: dayDate(newEndDate),
    contractStart: doc.amendmentView?.contractStart ? new Date(doc.amendmentView.contractStart) : null,
    contractEnd: contractEnd ? new Date(contractEnd) : null,
    clauseText: clause,
  })
  // Lines not loaded yet: «lines» was picked here, and the save brings the protocol's lines.
  const linesPending = has("lines") && !base && !saidOnce("lines")
  // What keeps the agreement from saving, at its own cell (owner 2026-12-09: a grey «Yadda saxla» said nothing).
  const rowProblem = (r: Row) => ({
    name: !r.name.trim() && tried ? td("problemName") : null,
    quantity: Number.isNaN(num(r.quantity)) ? td("problemNumber") : null,
    price: Number.isNaN(num(r.unitPrice)) ? td("problemNumber") : null,
  })
  const problems: string[] = [
    ...rows.flatMap((r) =>
      (
        [
          ["name", !r.name.trim()],
          ["quantity", Number.isNaN(num(r.quantity))],
          ["price", Number.isNaN(num(r.unitPrice))],
        ] as const
      )
        .filter(([, bad]) => bad)
        .map(([field]) => `amend-row-${r.key}-${field}`),
    ),
    ...(clause.length > MAX_CLAUSE_CHARS ? ["amend-clause"] : []),
  ]
  const trySave = () => {
    if (problems.length > 0) {
      setTried(true)
      jumpToProblem(problems[0])
      return
    }
    void save()
  }
  const paragraphs = amendmentParagraphs(
    {
      changeKind: kinds,
      validFrom: dayDate(validFrom),
      newEndDate: dayDate(newEndDate),
      clauseText: clause,
      baseNumber: base?.number ?? null,
      base: baseLines,
      lines,
      vatRate: doc.vatRate,
      currency: doc.currency,
    },
    lang,
  )
  const contractDate = doc.facts?.contractDate ? documentDayLabel(doc.facts.contractDate, locale) : "…"
  const removed = baseLines.filter((b) => !rows.some((r) => r.baseLineId === b.id))
  const nextProtocol = (base?.number ?? 0) + 1
  const day = (value: string) => (value ? documentDayLabel(`${value}T00:00:00Z`, locale) : "…")

  // What happens once it is signed — a line for each thing it changes.
  const afterLines = kinds.map((k) =>
    k === "lines" ? t("after_lines", { date: day(validFrom), n: nextProtocol })
    : k === "term" ? t("after_term", { date: day(newEndDate) })
    : t("after_text"),
  )
  const after = afterLines.join(" ")
  // An amendment changes something: the last thing picked stays picked.
  const toggleKind = (k: ChangeKind) => {
    if (has(k) && kinds.length === 1) return
    setKinds(changeKindsOf(has(k) ? kinds.filter((x) => x !== k) : [...kinds, k]))
    touch()
  }
  const problemText = linesPending ? t("linesPending") : problem ? t(`problem_${problem}` as never) : null

  const valueText = (l: { quantity: number | null; unitPrice: number; unit: string | null }) =>
    l.quantity === null
      ? `${moneyText(l.unitPrice)} ${doc.currency}`
      : `${quantityText(l.quantity)}${l.unit ? ` ${l.unit}` : ""} × ${moneyText(l.unitPrice)} = ${moneyText(lineAmount(l))} ${doc.currency}`

  const totals = (sectioned ? LINE_SECTIONS : [null]).map((section) => {
    const pick = (l: { section?: LineSection | null }) => section === null || sectionOf(l) === section
    return {
      section,
      // The base protocol's section discount counts on both sides: the amendment keeps it (contract-amendment.ts).
      was: discountedTotals(baseLines.filter(pick), doc.vatRate, section ? (base?.discounts?.[section] ?? 0) : 0).totalAmount,
      next: discountedTotals(lines.filter(pick), doc.vatRate, section ? (base?.discounts?.[section] ?? 0) : 0).totalAmount,
    }
  })

  const setRow = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
    touch()
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(doc.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentDate,
          changes: kinds,
          validFrom: validFrom || null,
          newEndDate: newEndDate || null,
          clauseText: clause.trim() || null,
          // Lines are sent once they are the protocol's: before that the server takes them from it.
          ...(base ? { lines } : {}),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(json?.code === "NOT_DRAFT" ? td("errNotDraft") : json?.code === "AMENDMENT_OPEN" ? td("errAmendmentOpen") : td("errSave"))
        return
      }
      setDirty(false)
      await onReload()
      setSaved(true)
    } catch {
      setError(td("errSave"))
    } finally {
      setSaving(false)
    }
  }

  const pdfUrl = `/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(doc.id)}/pdf?lang=${lang}`
  const choice = (on: boolean) => (on ? "selected" : "outline") as "selected" | "outline"

  return (
    <div className="space-y-4" data-testid="contract-amendment-editor">
      <Link href={`/contracts/${contractId}`} className="flex w-fit max-w-full items-start gap-1 rounded-md px-2 py-1 text-sm font-medium hover:bg-muted">
        <ArrowLeft className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">{`${doc.contract.contractNumber} · ${doc.contract.title}`}</span>
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{t("title", { n: doc.number })}</h1>
          <p className="text-sm text-muted-foreground">{t("toContract", { number: doc.contract.contractNumber, date: contractDate })}</p>
        </div>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium" data-testid="document-status">
          {td(`status_${doc.status}`)}
        </span>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("explain")}</p>

      {doc.status === "signed" && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-800 dark:bg-emerald-950/40" data-testid="amendment-result">
          {savedKinds.map((k) => (
            <p key={k}>
              {k === "lines" && doc.resultProtocol ? (
                <span>
                  {t("result_lines", { date: day(validFrom), n: doc.resultProtocol.number })}{" "}
                  <Link href={`/contracts/${contractId}/documents/${doc.resultProtocol.id}`} className="font-medium underline">
                    {t("openProtocol", { n: doc.resultProtocol.number })}
                  </Link>
                </span>
              ) : k === "term" ? (
                t("result_term", { date: day(newEndDate) })
              ) : k === "text" ? (
                t("result_text")
              ) : null}
            </p>
          ))}
        </div>
      )}

      <div className={`grid gap-4 lg:items-start ${showAfter ? "lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" : ""}`}>
        <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4">
          <div className="space-y-1.5">
            <span className="text-sm font-semibold">{t("whatChanges")}</span>
            <p className="text-xs text-muted-foreground">{t("whatChangesSeveral")}</p>
            <div className="flex flex-wrap gap-1.5" data-testid="amendment-kinds">
              {CHANGE_KINDS.map((k) => (
                <Hint key={k} text={has(k) && kinds.length === 1 ? t("kindLastHint") : t(`kindHint_${k}`)}>
                  <Button
                    type="button"
                    size="sm"
                    variant={choice(has(k))}
                    disabled={!editable}
                    aria-pressed={has(k)}
                    onClick={() => toggleKind(k)}
                    data-testid={`amendment-kind-${k}`}
                  >
                    {has(k) && <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
                    {t(`kind_${k}`)}
                  </Button>
                </Hint>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="amend-date">{t("date")}</Label>
              <Input id="amend-date" type="date" value={documentDate} disabled={!editable} onChange={(e) => { setDocumentDate(e.target.value); touch() }} />
            </div>
            {has("lines") && (
              <div>
                <Label htmlFor="amend-from">{t("effective")}</Label>
                <Input id="amend-from" type="date" value={validFrom} disabled={!editable} onChange={(e) => { setValidFrom(e.target.value); touch() }} data-testid="amendment-effective" />
              </div>
            )}
            {has("term") && (
              <div>
                <Label htmlFor="amend-end">{t("newEnd")}</Label>
                <Input id="amend-end" type="date" value={newEndDate} disabled={!editable} onChange={(e) => { setNewEndDate(e.target.value); touch() }} data-testid="amendment-new-end" />
              </div>
            )}
          </div>

          {has("term") && (
            <p className="text-sm text-muted-foreground">{contractEnd ? t("endNow", { date: documentDayLabel(contractEnd, locale) }) : t("endNone")}</p>
          )}

          {has("text") && (
            <div className="space-y-1.5">
              <Label htmlFor="amend-clause">{t("clause")}</Label>
              <Textarea
                id="amend-clause"
                rows={6}
                value={clause}
                disabled={!editable}
                placeholder={t("clausePlaceholder")}
                onChange={(e) => { setClause(e.target.value); touch() }}
                data-testid="amendment-clause"
              />
              <p className={`text-xs ${clause.length > MAX_CLAUSE_CHARS ? "text-destructive" : "text-muted-foreground"}`}>
                {t("clauseCount", { count: clause.length, max: MAX_CLAUSE_CHARS })}
              </p>
            </div>
          )}

          {has("lines") && base && (
            <div className="space-y-2" data-testid="amendment-lines">
              <div className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.5fr)_2.25rem] gap-2 px-1 text-xs font-bold uppercase tracking-wide text-muted-foreground md:grid">
                <span>{t("colService", { n: base.number })}</span>
                <span>{t("colWas")}</span>
                <span>{t("colBecomes")}</span>
                <span />
              </div>
              {rows.map((row, index) => {
                const before = row.baseLineId ? baseLines.find((b) => b.id === row.baseLineId) ?? null : null
                const line = lines[index]
                const changed = !before || changes.some((c) => c.kind === "changed" && c.before === before)
                const cell = editable ? rowProblem(row) : { name: null, quantity: null, price: null }
                return (
                  <div
                    key={row.key}
                    className={`grid gap-2 rounded-lg border p-2 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.5fr)_2.25rem] md:items-start ${changed ? "border-primary/60 bg-primary/5" : ""}`}
                    data-testid="amendment-row"
                  >
                    <div className="min-w-0 space-y-1">
                      {before ? (
                        <span className="block break-words text-sm font-medium">{row.name}</span>
                      ) : (
                        <>
                          <Input
                            id={`amend-row-${row.key}-name`}
                            aria-label={t("colName")}
                            value={row.name}
                            placeholder={t("colName")}
                            disabled={!editable}
                            aria-invalid={Boolean(cell.name)}
                            className={cell.name ? PROBLEM_FIELD : undefined}
                            onChange={(e) => setRow(row.key, { name: e.target.value })}
                          />
                          {cell.name && <FieldProblem text={cell.name} testId={`amend-row-${index + 1}-name-problem`} />}
                        </>
                      )}
                      {sectioned && (
                        before ? (
                          <span className="text-xs text-muted-foreground">{t(`section_${sectionOf(row)}`)}</span>
                        ) : (
                          <select
                            aria-label={t("sectionOf")}
                            className="h-7 rounded-md border border-input bg-card px-1.5 text-xs text-foreground disabled:opacity-60"
                            value={row.section ?? "one_time"}
                            disabled={!editable}
                            onChange={(e) => setRow(row.key, { section: e.target.value as LineSection })}
                          >
                            {LINE_SECTIONS.map((s) => <option key={s} value={s}>{t(`section_${s}`)}</option>)}
                          </select>
                        )
                      )}
                    </div>
                    <div className="min-w-0 text-sm text-muted-foreground">
                      <span className="mr-1 text-xs font-semibold uppercase md:hidden">{t("colWas")}:</span>
                      {before ? valueText(before) : t("newLine")}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1fr)] gap-1.5">
                        <Input aria-label={t("colUnit")} value={row.unit} placeholder={t("colUnit")} disabled={!editable || Boolean(before)} onChange={(e) => setRow(row.key, { unit: e.target.value })} />
                        <Input
                          id={`amend-row-${row.key}-quantity`}
                          aria-label={t("colQty")}
                          inputMode="decimal"
                          className={cn("text-right", cell.quantity && PROBLEM_FIELD)}
                          value={row.quantity}
                          placeholder={t("colQty")}
                          disabled={!editable}
                          aria-invalid={Boolean(cell.quantity)}
                          onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                        />
                        <Input
                          id={`amend-row-${row.key}-price`}
                          aria-label={t("colPrice")}
                          inputMode="decimal"
                          className={cn("text-right", cell.price && PROBLEM_FIELD)}
                          value={row.unitPrice}
                          placeholder={t("colPrice")}
                          disabled={!editable}
                          aria-invalid={Boolean(cell.price)}
                          onChange={(e) => setRow(row.key, { unitPrice: e.target.value })}
                        />
                      </div>
                      {(cell.quantity || cell.price) && <FieldProblem text={(cell.quantity ?? cell.price) as string} testId={`amend-row-${index + 1}-number-problem`} />}
                      <span className="block text-right text-xs tabular-nums text-muted-foreground">
                        {line.quantity === null ? "—" : `= ${moneyText(lineAmount(line))} ${doc.currency}`}
                        {before && !changed ? ` · ${t("unchanged")}` : ""}
                      </span>
                    </div>
                    {editable ? (
                      <Hint text={before ? t("removeHint") : t("removeNewHint")}>
                        <Button variant="ghost" size="icon" className="h-9 w-9 justify-self-end" aria-label={t("remove")} onClick={() => { setRows((rs) => rs.filter((r) => r.key !== row.key)); touch() }}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </Hint>
                    ) : <span />}
                  </div>
                )
              })}
              {removed.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-2 text-sm" data-testid="amendment-removed">
                  <span className="min-w-0 break-words text-muted-foreground line-through">{`${b.name} · ${valueText(b)}`}</span>
                  <span className="flex items-center gap-2">
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] text-rose-800 dark:bg-rose-900/40 dark:text-rose-200">{t("removed")}</span>
                    {editable && (
                      <Button variant="outline" size="sm" onClick={() => { setRows((rs) => [...rs, toRow(b, b.id)]); touch() }}>
                        <RotateCcw className="mr-1 h-3.5 w-3.5" /> {t("restore")}
                      </Button>
                    )}
                  </span>
                </div>
              ))}
              {editable && (
                <Button variant="outline" size="sm" onClick={() => { setRows((rs) => [...rs, { key: nextKey(), baseLineId: null, productId: null, name: "", unit: "", quantity: "1", unitPrice: "0", section: sectioned ? "monthly" : null }]); touch() }} data-testid="amendment-add-line">
                  <Plus className="mr-1 h-4 w-4" /> {t("addLine")}
                </Button>
              )}
              <dl className="ml-auto grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm" data-testid="amendment-totals">
                {totals.map((row) => (
                  <div key={row.section ?? "all"} className="contents">
                    <dt className="font-semibold">{row.section ? t(`total_${row.section}`) : t("total")}</dt>
                    <dd className="text-right tabular-nums">
                      {Math.round(row.was * 100) === Math.round(row.next * 100)
                        ? `${moneyText(row.next)} ${doc.currency}`
                        : t("totalChange", { was: `${moneyText(row.was)} ${doc.currency}`, next: `${moneyText(row.next)} ${doc.currency}` })}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {has("lines") && !base && (
            <p className="rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="amendment-no-base">{linesPending ? t("linesPending") : t("problem_NO_BASE_PROTOCOL")}</p>
          )}

          <div className="space-y-1.5">
            <span className="text-sm font-semibold">{t("textTitle")}</span>
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm leading-relaxed" data-testid="amendment-text">
              <p className="font-bold">{t("textHeading", { n: doc.number })}</p>
              {paragraphs.map((p, i) => (
                <p key={i} className="whitespace-pre-line break-words">{p}</p>
              ))}
            </div>
            {showAfter && <p className="text-xs text-muted-foreground">{t("textNote")}</p>}
          </div>
        </section>

        {/* Signed or cancelled: what happened is said above, not what will. */}
        {showAfter && <aside className="min-w-0 space-y-3 rounded-xl border bg-card p-4" data-testid="amendment-after">
          <h2 className="text-base font-semibold">{t("afterTitle")}</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            {afterLines.map((line) => <li key={line}>{line}</li>)}
            <li>{t("afterUnchanged")}</li>
            <li>{t("afterHistory", { n: doc.number })}</li>
          </ul>
          <p className="text-xs text-muted-foreground">{t("afterHow")}</p>
        </aside>}
      </div>

      {editable && problemText && !linesPending && (
        <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="amendment-problem">{problemText}</p>
      )}
      {error && <p className="text-sm text-destructive" data-testid="document-error">{error}</p>}
      {saved && !dirty && <p className="text-sm text-emerald-700 dark:text-emerald-300">{td("saved")}</p>}

      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Hint text={td("pdfHint")}>
            <Button variant="outline" onClick={() => window.open(pdfUrl, "_blank")} data-testid="document-pdf">
              <FileDown className="mr-1 h-4 w-4" /> PDF
            </Button>
          </Hint>
          {editable && (
            <Hint text={td("cancelDocHint")}>
              <Button variant="outline" onClick={() => setConfirmCancel(true)} data-testid="document-cancel">
                {td("cancelDoc")}
              </Button>
            </Hint>
          )}
        </div>
        {editable && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {tried && problems.length > 0 && (
              <span className="flex items-center gap-2 text-sm font-medium text-destructive" data-testid="document-problems">
                {td("problemsLeft", { count: problems.length })}
                <button type="button" className="underline underline-offset-2" onClick={() => jumpToProblem(problems[0])}>
                  {td("problemsFirst")}
                </button>
              </span>
            )}
            {/* Never grey for a mistake: the press shows the cell to fix. Grey only with nothing to save. */}
            <Hint text={dirty ? null : td("nothingToSave")} wrap>
              <Button onClick={trySave} disabled={saving || !dirty} data-testid="document-save">
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {td("save")}
              </Button>
            </Hint>
          </div>
        )}
      </div>

      {doc.status !== "cancelled" && (
        <ContractDocumentSigning
          contractId={contractId}
          docId={doc.id}
          status={doc.status}
          hasLines
          unsaved={dirty}
          blockedReason={problemText}
          paperConsequence={`${t("paperSigned")} ${after}`}
          paperSigned={doc.paperSigned ?? null}
          onChanged={() => void onReload()}
        />
      )}

      <CancelDocumentDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(doc.id)}`, { method: "DELETE" }).catch(() => null)
          if (!res?.ok) throw new Error("not cancelled")
          router.push(`/contracts/${contractId}`)
        }}
      />
      <LeaveGuardDialog guard={leaveGuard} />
    </div>
  )
}
