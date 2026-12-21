"use client"

/**
 * «Создать документы» in the contract card (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): on the
 * left what to make — the price protocol, the invoice, the act from it — on the right the lines, entered once for all
 * of them, with the totals as they are typed. One press makes the chosen ones as drafts (src/lib/clm/document-pack.ts);
 * the card then shows them in its document chain.
 *
 * Without the Finance module the invoice and the act are locked with the reason, and the protocol alone is made. What
 * the contract already has is shown as there and not made again.
 *
 * A contract in two parts (its Əlavə №1 in sections, made by «Новый договор» — src/lib/clm/contract-parts.ts) gets
 * one thing here: the advance's invoice, the share due at signing. The monthly invoices are the finance job's and the
 * other shares follow the payment order, so the dialog says when each comes instead of offering them (owner 2026-12-08).
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, FileText, Layers, Loader2, Lock, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { moneyText } from "@/lib/clm/contract-documents"
import { chosenDocuments, packChoice, packProblem, type PackChoice, type PackDocument, type PackLine } from "@/lib/clm/document-pack"
import type { ContractPartsView } from "@/lib/clm/contract-parts"

interface PackDefaults {
  /** `amount`: VAT included; absent from a server that does not send it yet. */
  contract: { id: string; contractNumber: string; title: string; status: string; currency: string; amount?: number | null }
  refusal: "CONTRACT_CLOSED" | null
  exists: { protocol: boolean; invoice: boolean }
  lines: PackLine[]
  dealLines: PackLine[] | null
  vatRate: number
  paymentDays: number
  actDate: string
  today: string
  finance: "ok" | "FINANCE_MODULE_OFF" | "INVOICES_WRITE_DENIED"
  /** A contract in two parts; absent from a server that does not send it yet. */
  parts?: ContractPartsView | null
}

export interface PackMade {
  protocol: { id: string; number: number } | null
  invoice: { id: string; invoiceNumber: string } | null
  act: { id: string; number: number } | null
}

interface Row {
  key: number
  productId: string | null
  name: string
  unit: string | null
  quantity: string
  price: string
}

const toNumber = (text: string) => {
  const n = Number(text.replace(/\s/g, "").replace(",", "."))
  return text.trim() === "" ? Number.NaN : n
}
const dayLabel = (iso: string) => iso.split("-").reverse().join(".")

export function ContractDocumentPack({
  contractId,
  onClose,
  onMade,
}: {
  contractId: string
  onClose: () => void
  onMade: (made: PackMade) => void
}) {
  const t = useTranslations("contractPack")
  const [defaults, setDefaults] = useState<PackDefaults | null>(null)
  const [failed, setFailed] = useState(false)
  const [rows, setRows] = useState<Row[]>([])
  const [choice, setChoice] = useState<PackChoice>({ protocol: true, invoice: true, act: true })
  /** The locked document whose reason is open. */
  const [why, setWhy] = useState<PackDocument | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nextKey = useRef(0)
  const focusKey = useRef<number | null>(null)

  const toRows = (lines: PackLine[]): Row[] =>
    lines.map((line) => ({
      key: nextKey.current++,
      productId: line.productId ?? null,
      name: line.name,
      unit: line.unit ?? null,
      quantity: String(line.quantity).replace(".", ","),
      price: line.unitPrice.toFixed(2).replace(".", ","),
    }))

  useEffect(() => {
    let cancelled = false
    fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/pack`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return
        if (!json?.success) return setFailed(true)
        const data = json.data as PackDefaults
        setDefaults(data)
        setRows(toRows(data.lines))
        const finance = data.finance === "ok"
        setChoice({ protocol: !data.exists.protocol, invoice: finance && !data.exists.invoice, act: finance && !data.exists.invoice })
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [contractId])

  // a new line takes the cursor in its name, as the mock does
  useEffect(() => {
    if (focusKey.current === null) return
    const input = document.querySelector<HTMLInputElement>(`[data-pack-name="${focusKey.current}"]`)
    focusKey.current = null
    input?.focus()
    input?.select()
  }, [rows])

  const lines: PackLine[] = useMemo(
    () => rows.map((row) => ({ productId: row.productId, name: row.name, unit: row.unit, quantity: toNumber(row.quantity), unitPrice: toNumber(row.price) })),
    [rows],
  )

  if (failed) {
    return (
      <section className="rounded-xl border border-destructive/40 bg-card p-4 text-sm" data-testid="contract-pack">
        <div className="flex items-start justify-between gap-3">
          <p className="text-destructive">{t("errLoad")}</p>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label={t("close")}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </section>
    )
  }
  if (!defaults) {
    return (
      <section className="flex items-center gap-2 rounded-xl border border-primary/60 bg-card p-4 text-sm text-muted-foreground" data-testid="contract-pack-loading">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("loading")}
      </section>
    )
  }

  if (defaults.parts) return <PartsPack contractId={contractId} defaults={defaults} parts={defaults.parts} onClose={onClose} onMade={onMade} />

  const finance = defaults.finance === "ok"
  const effective = packChoice(choice)
  const chosen = chosenDocuments(effective)
  const problem = packProblem(lines, effective)
  const currency = defaults.contract.currency
  const net = Math.round(lines.reduce((sum, line) => sum + (Number.isFinite(line.quantity) && Number.isFinite(line.unitPrice) ? line.quantity * line.unitPrice : 0), 0) * 100) / 100
  const vat = Math.round(net * defaults.vatRate * 100) / 100
  const vatPercent = Math.round(defaults.vatRate * 10000) / 100
  const showVat = effective.invoice && defaults.vatRate > 0
  // The invoice held against the contract's amount, which includes VAT: a line typed over it, or deal products priced
  // apart from it, say so here rather than later as «сверх договора» on the card.
  const contractAmount = defaults.contract.amount ?? null
  const invoiceTotal = Math.round((effective.invoice && defaults.vatRate > 0 ? net + vat : net) * 100) / 100
  const offBy = effective.invoice && contractAmount !== null && net > 0 ? Math.round((invoiceTotal - contractAmount) * 100) / 100 : 0

  const toggle = (kind: PackDocument) => {
    setError(null)
    setChoice((current) => {
      const next = { ...current, [kind]: !current[kind] }
      // the act is made from the invoice: no invoice, no act; an act brings its invoice back
      if (kind === "invoice" && !next.invoice) next.act = false
      if (kind === "act" && next.act) next.invoice = true
      return next
    })
  }
  const setRow = (key: number, patch: Partial<Row>) => {
    setError(null)
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }
  const addRow = () => {
    const key = nextKey.current++
    focusKey.current = key
    setRows((current) => [...current, { key, productId: null, name: t("newLine"), unit: null, quantity: "1", price: "0,00" }])
  }

  const problemText = (): string | null => {
    if (!problem) return null
    const line = problem.line !== undefined ? problem.line + 1 : 0
    switch (problem.code) {
      case "NO_DOCUMENTS": return t("problemNoDocuments")
      case "NO_LINES": return t("problemNoLines")
      case "TOO_MANY_LINES": return t("problemTooManyLines")
      case "LINE_NAME": return t("problemLineName", { line })
      case "LINE_QUANTITY": return t("problemLineQuantity", { line })
      case "LINE_PRICE": return t("problemLinePrice", { line })
      case "NOTHING_TO_PAY": return t("problemNothingToPay")
    }
  }

  const make = async () => {
    if (problem || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/pack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...effective, lines }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        const code = json?.code
        setError(
          code === "DOCUMENTS_EXIST" ? t("errExists")
          : code === "CONTRACT_CLOSED" ? t("errClosed")
          : code === "FINANCE_MODULE_OFF" ? t("lockFinance")
          : code === "INVOICES_WRITE_DENIED" ? t("lockRights")
          : t("errMake"),
        )
        return
      }
      onMade(json.data as PackMade)
    } catch {
      setError(t("errMake"))
    } finally {
      setSaving(false)
    }
  }

  const docs: Array<{ kind: PackDocument; title: string; when: string; note: string; locked: boolean; there: boolean }> = [
    { kind: "protocol", title: t("docProtocol"), when: dayLabel(defaults.today), note: t("docProtocolNote"), locked: false, there: defaults.exists.protocol },
    {
      kind: "invoice",
      title: t("docInvoice"),
      when: dayLabel(defaults.today),
      note: defaults.vatRate > 0 ? t("docInvoiceNoteVat", { rate: vatPercent, days: defaults.paymentDays }) : t("docInvoiceNote", { days: defaults.paymentDays }),
      locked: !finance,
      there: defaults.exists.invoice,
    },
    { kind: "act", title: t("docAct"), when: dayLabel(defaults.actDate), note: t("docActNote"), locked: !finance, there: defaults.exists.invoice },
  ]
  const lockText = defaults.finance === "INVOICES_WRITE_DENIED" ? t("lockRights") : t("lockFinance")
  const buttonText =
    chosen.length === 1 && chosen[0] === "protocol" ? t("makeProtocolOnly") : chosen.length === 0 ? t("makeNone") : t("makeN", { count: chosen.length })
  const lineCell = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/40 aria-[invalid=true]:border-destructive"

  return (
    <section className="rounded-xl border-2 border-primary bg-card shadow-[0_0_0_4px_hsl(var(--primary)/0.08)]" aria-labelledby="contract-pack-title" data-testid="contract-pack">
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 id="contract-pack-title" className="text-base font-semibold">{t("title")}</h3>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label={t("close")} data-testid="contract-pack-close">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)]">
        <div className="min-w-0 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("whatToMake")}</div>
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 px-3 py-2.5" data-testid="contract-pack-contract">
            <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded bg-emerald-600 text-white">
              <Check className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <b className="text-sm">{t("docContract", { number: defaults.contract.contractNumber })}</b>
                <span className="text-xs text-muted-foreground">{t("there")}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("docContractNote")}</p>
            </div>
          </div>

          {docs.map((doc) => {
            if (doc.there) {
              return (
                <div key={doc.kind} className="flex items-start gap-3 rounded-lg border bg-muted/40 px-3 py-2.5 opacity-80" data-testid={`contract-pack-there-${doc.kind}`}>
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded bg-muted text-muted-foreground">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <b className="text-sm">{doc.title}</b>
                      <span className="text-xs text-muted-foreground">{t("there")}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{t("thereNote")}</p>
                  </div>
                </div>
              )
            }
            if (doc.locked) {
              return (
                <div key={doc.kind}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left text-muted-foreground hover:bg-muted/40"
                    aria-expanded={why === doc.kind}
                    onClick={() => setWhy((open) => (open === doc.kind ? null : doc.kind))}
                    data-testid={`contract-pack-locked-${doc.kind}`}
                  >
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border">
                      <Lock className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <b className="text-sm text-foreground">{doc.title}</b>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                          {defaults.finance === "INVOICES_WRITE_DENIED" ? t("lockRightsChip") : t("lockFinanceChip")}
                        </span>
                      </span>
                      <span className="block text-xs">{t("lockWhy")}</span>
                    </span>
                  </button>
                  {why === doc.kind && (
                    <p className="mt-1.5 rounded-md bg-muted/60 p-2 text-xs" data-testid="contract-pack-why">{lockText}</p>
                  )}
                </div>
              )
            }
            const on = effective[doc.kind]
            return (
              <label
                key={doc.kind}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${on ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}
                data-testid={`contract-pack-doc-${doc.kind}`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
                  checked={on}
                  onChange={() => toggle(doc.kind)}
                  data-testid={`contract-pack-take-${doc.kind}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <b className="text-sm">{doc.title}</b>
                    <span className="text-xs tabular-nums text-muted-foreground">{doc.when}</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{doc.note}</span>
                </span>
              </label>
            )
          })}
        </div>

        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("linesTitle")}</span>
            {defaults.dealLines && (
              <Button variant="outline" size="sm" onClick={() => setRows(toRows(defaults.dealLines ?? []))} data-testid="contract-pack-from-deal">
                {t("fromDeal")}
              </Button>
            )}
          </div>
          <div className="space-y-2" role="table" aria-label={t("linesTitle")}>
            <div className="hidden grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_6.5rem_2rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid" role="row">
              <span role="columnheader">{t("colName")}</span>
              <span role="columnheader" className="text-right">{t("colQuantity")}</span>
              <span role="columnheader" className="text-right">{t("colPrice", { currency })}</span>
              <span role="columnheader" className="text-right">{t("colSum")}</span>
              <span />
            </div>
            {/* on a phone a line is a card — name on top, then quantity, price and sum: their names once, above */}
            <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-2 px-[9px] text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:hidden" aria-hidden="true">
              <span className="text-right">{t("colQuantity")}</span>
              <span className="text-right">{t("colPrice", { currency })}</span>
              <span className="text-right">{t("colSum")}</span>
            </div>
            {rows.map((row, index) => {
              const line = lines[index]
              const sum = Number.isFinite(line.quantity) && Number.isFinite(line.unitPrice) ? line.quantity * line.unitPrice : 0
              const bad = problem?.line === index ? problem.code : null
              return (
                <div
                  key={row.key}
                  className="grid grid-cols-[minmax(0,1fr)_2rem] gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_6.5rem_2rem] sm:items-center sm:border-0 sm:p-0"
                  role="row"
                  data-testid={`contract-pack-line-${index}`}
                >
                  <input
                    className={`${lineCell} max-sm:col-span-1`}
                    value={row.name}
                    onChange={(e) => setRow(row.key, { name: e.target.value })}
                    aria-label={t("colName")}
                    aria-invalid={bad === "LINE_NAME"}
                    maxLength={300}
                    data-pack-name={row.key}
                    data-testid={`contract-pack-name-${index}`}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 w-8 px-0 sm:order-last"
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                    aria-label={t("removeLine")}
                    data-testid={`contract-pack-remove-${index}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                  <div className="col-span-2 grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:col-span-1 sm:contents">
                    <input
                      className={`${lineCell} text-right tabular-nums`}
                      inputMode="decimal"
                      value={row.quantity}
                      onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                      aria-label={t("colQuantity")}
                      aria-invalid={bad === "LINE_QUANTITY"}
                      data-testid={`contract-pack-quantity-${index}`}
                    />
                    <input
                      className={`${lineCell} text-right tabular-nums`}
                      inputMode="decimal"
                      value={row.price}
                      onChange={(e) => setRow(row.key, { price: e.target.value })}
                      aria-label={t("colPrice", { currency })}
                      aria-invalid={bad === "LINE_PRICE"}
                      data-testid={`contract-pack-price-${index}`}
                    />
                    <span className="truncate text-right text-sm font-medium tabular-nums" data-testid={`contract-pack-sum-${index}`}>
                      {moneyText(Math.round(sum * 100) / 100)}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
          <Button variant="outline" size="sm" className="mt-2" onClick={addRow} data-testid="contract-pack-add">
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t("addLine")}
          </Button>

          <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg bg-muted/50 px-3 py-2.5 text-sm" data-testid="contract-pack-totals">
            <dt className="text-muted-foreground">{t("totalNet")}</dt>
            <dd className="text-right font-medium tabular-nums" data-testid="contract-pack-net">{moneyText(net)} {currency}</dd>
            {showVat && (
              <>
                <dt className="text-muted-foreground">{t("totalVat", { rate: vatPercent })}</dt>
                <dd className="text-right tabular-nums">{moneyText(vat)} {currency}</dd>
                <dt className="font-semibold">{t("totalGross")}</dt>
                <dd className="text-right text-base font-semibold tabular-nums" data-testid="contract-pack-gross">{moneyText(net + vat)} {currency}</dd>
              </>
            )}
            {effective.invoice && contractAmount !== null && (
              <>
                <dt className="text-muted-foreground">{t("contractAmount")}</dt>
                <dd className="text-right tabular-nums" data-testid="contract-pack-contract-amount">{moneyText(contractAmount)} {currency}</dd>
              </>
            )}
            {offBy !== 0 && (
              <dd className="col-span-2 text-xs text-amber-700 dark:text-amber-400" data-testid="contract-pack-off">
                {t(offBy > 0 ? "overContract" : "underContract", { amount: `${moneyText(Math.abs(offBy))} ${currency}` })}
              </dd>
            )}
          </dl>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-muted/40 px-4 py-3">
        <p className={`flex min-w-0 flex-1 basis-64 items-start gap-1.5 text-sm ${error || problem ? "text-destructive" : "text-muted-foreground"}`} data-testid="contract-pack-message" aria-live="polite">
          <FileText className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error ?? problemText() ?? t("drafts")}</span>
        </p>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void make()} disabled={saving || Boolean(problem)} data-testid="contract-pack-make">
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Layers className="mr-1.5 h-4 w-4" />}
            {saving ? t("making") : buttonText}
          </Button>
        </div>
      </div>
    </section>
  )
}

/** «Создать документы» for a contract in two parts: the advance's invoice, and what comes after it. */
function PartsPack({
  contractId,
  defaults,
  parts,
  onClose,
  onMade,
}: {
  contractId: string
  defaults: PackDefaults
  parts: ContractPartsView
  onClose: () => void
  onMade: (made: PackMade) => void
}) {
  const t = useTranslations("contractPack")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const m = (n: number) => `${moneyText(n)} ${parts.currency}`
  const finance = defaults.finance === "ok"
  const advance = parts.advance
  const can = finance && Boolean(advance) && !advance?.invoiced && (advance?.amount ?? 0) > 0
  const when = (stage: ContractPartsView["rest"][number]) =>
    stage.trigger === "signed" ? t("partsWhenSigned") : stage.trigger === "act" ? t("partsWhenAct") : t("partsWhenEvent", { event: stage.eventText ?? "" })

  const make = async () => {
    if (!can || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/pack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ advance: true }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        const code = json?.code
        setError(
          code === "DOCUMENTS_EXIST" ? t("partsAdvanceThere")
          : code === "NO_ADVANCE" ? t("partsNoAdvance")
          : code === "CONTRACT_CLOSED" ? t("errClosed")
          : code === "FINANCE_MODULE_OFF" ? t("lockFinance")
          : code === "INVOICES_WRITE_DENIED" ? t("lockRights")
          : t("errMake"),
        )
        return
      }
      onMade(json.data as PackMade)
    } catch {
      setError(t("errMake"))
    } finally {
      setSaving(false)
    }
  }

  const there = (testId: string, title: string, note: string) => (
    <div className="flex items-start gap-3 rounded-lg border bg-muted/40 px-3 py-2.5" data-testid={testId}>
      <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded bg-emerald-600 text-white">
        <Check className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <b className="text-sm">{title}</b>
          <span className="text-xs text-muted-foreground">{t("there")}</span>
        </div>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
    </div>
  )
  const later = parts.rest.length > 0 || parts.monthly > 0
  const message = error ?? (!advance ? t("partsNoAdvance") : advance.invoiced ? t("partsAdvanceThere") : !finance ? (defaults.finance === "INVOICES_WRITE_DENIED" ? t("lockRights") : t("lockFinance")) : t("drafts"))

  return (
    <section className="rounded-xl border-2 border-primary bg-card shadow-[0_0_0_4px_hsl(var(--primary)/0.08)]" aria-labelledby="contract-pack-title" data-testid="contract-pack">
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 id="contract-pack-title" className="text-base font-semibold">{t("title")}</h3>
          <p className="text-sm text-muted-foreground">{t("partsSubtitle")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label={t("close")} data-testid="contract-pack-close">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("whatToMake")}</div>
          {there("contract-pack-contract", t("docContract", { number: defaults.contract.contractNumber }), t("docContractNote"))}
          {there(
            "contract-pack-there-protocol",
            t("partsProtocol", { number: parts.protocol.number }),
            [parts.oneTime > 0 ? t("partsOneTime", { amount: m(parts.oneTime) }) : null, parts.monthly > 0 ? t("partsMonthly", { amount: m(parts.monthly) }) : null].filter(Boolean).join(" · "),
          )}
          {advance && (
            advance.invoiced
              ? there("contract-pack-there-advance", t("partsAdvance", { percent: advance.percent }), t("partsAdvanceThere"))
              : (
                <div className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${finance ? "border-primary bg-primary/5" : "border-dashed text-muted-foreground"}`} data-testid="contract-pack-advance">
                  <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded ${finance ? "bg-primary text-primary-foreground" : "border"}`}>
                    {finance ? <Check className="h-3.5 w-3.5" /> : <Lock className="h-3 w-3" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <b className="text-sm text-foreground">{t("partsAdvance", { percent: advance.percent })}</b>
                      <span className="text-xs tabular-nums text-muted-foreground">{dayLabel(defaults.today)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground" data-testid="contract-pack-advance-amount">{t("partsAdvanceNote", { amount: m(advance.amount) })}</p>
                  </div>
                </div>
              )
          )}
        </div>

        <div className="min-w-0 space-y-2">
          {later && <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("partsLater")}</div>}
          <ul className="space-y-1.5 text-sm" data-testid="contract-pack-later">
            {parts.monthly > 0 && parts.billingDay && (
              <li className="rounded-lg bg-muted/50 px-3 py-2">{t("partsMonthlyLater", { day: parts.billingDay, count: parts.months })}</li>
            )}
            {parts.rest.map((stage, index) => (
              <li key={index} className="rounded-lg bg-muted/50 px-3 py-2">{t("partsShare", { percent: stage.percent, amount: m(stage.amount), when: when(stage) })}</li>
            ))}
          </ul>
          {parts.rest.length > 0 && <p className="text-xs text-muted-foreground">{t("partsRestNote")}</p>}
          <p className="text-xs text-muted-foreground" data-testid="contract-pack-no-act">{t("partsNoAct")}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-muted/40 px-4 py-3">
        <p className={`flex min-w-0 flex-1 basis-64 items-start gap-1.5 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`} data-testid="contract-pack-message" aria-live="polite">
          <FileText className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{message}</span>
        </p>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void make()} disabled={saving || !can} data-testid="contract-pack-make">
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Layers className="mr-1.5 h-4 w-4" />}
            {saving ? t("making") : t("partsMake")}
          </Button>
        </div>
      </div>
    </section>
  )
}
