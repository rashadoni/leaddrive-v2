"use client"

/**
 * «Счет на оплату» of a «Реализация» (ERP card 016): the CRM invoice the sale ships (rule B-412), «Заполнить» by it
 * (rule B-316) and what the two totals differ by, said before the sale is posted (rule CH-06). The invoice is only read.
 */
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { AlertTriangle, ChevronDown, FileInput, Loader2, X } from "lucide-react"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { totalDifference, type InvoiceGlance, type LeftLine } from "@/lib/erp/sale-invoice"

const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".")
const sum = (invoice: InvoiceGlance) => `${formatFigure(invoice.total, SCALE.money)} ${invoice.currency}`

export function InvoiceField({ chosen, counterpartyId, disabled, onPick }: {
  chosen: InvoiceGlance | null; counterpartyId: string; disabled: boolean; onPick: (invoice: InvoiceGlance | null) => void
}) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<InvoiceGlance[] | null>(null)
  const [failed, setFailed] = useState("")
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    const timer = setTimeout(() => {
      const search = new URLSearchParams({ search: query.trim(), ...(counterpartyId ? { counterparty: counterpartyId } : {}) })
      warehouseRequest<{ invoices: InvoiceGlance[] }>(`/invoices?${search.toString()}`)
        .then((answer) => { if (live) { setFound(answer.invoices); setFailed("") } })
        .catch((error) => { if (live) { setFound(null); setFailed(problemText(error)) } })
    }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [counterpartyId, open, problemText, query])
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", away)
    return () => document.removeEventListener("mousedown", away)
  }, [open])
  return (
    <div ref={box}>
      <Label htmlFor="document-invoice">{t("head.invoice")}</Label>
      {chosen ? (
        <div className="mt-1.5 flex h-9 items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-sm" data-testid="document-invoice-chosen">
          <Link href={`/invoices/${chosen.id}`} className="truncate font-medium hover:underline">{t("invoice.named", { number: chosen.number, date: day(chosen.date) })}</Link>
          <span className="flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
            {sum(chosen)}
            {!disabled && (
              <button type="button" className="rounded p-0.5 hover:bg-accent" onClick={() => onPick(null)} title={t("invoice.clear")} data-testid="document-invoice-clear">
                <X className="size-4" aria-hidden /><span className="sr-only">{t("invoice.clear")}</span>
              </button>
            )}
          </span>
        </div>
      ) : (
        <div className="relative mt-1.5">
          <Input id="document-invoice" value={query} disabled={disabled} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true) }}
            placeholder={t(counterpartyId ? "invoice.pickOfParty" : "invoice.pick")} data-testid="document-invoice" autoComplete="off" />
          {open && found && (
            <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="invoice-results">
              {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("lines.nothingFound")}</li>}
              {found.map((invoice) => (
                <li key={invoice.id}>
                  <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => { onPick(invoice); setOpen(false); setQuery("") }} data-invoice={invoice.id}>
                    <span className="font-medium">{t("invoice.named", { number: invoice.number, date: day(invoice.date) })}</span>
                    <span className="ml-1 text-muted-foreground tabular-nums">· {sum(invoice)}</span>
                    {!counterpartyId && invoice.counterpartyName ? <span className="block text-xs text-muted-foreground">{invoice.counterpartyName}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {failed && <p className="mt-1 text-xs text-destructive">{failed}</p>}
        </div>
      )}
    </div>
  )
}

/** «Заполнить ▾»: by the customer's invoice. The lines already typed are replaced, so it asks first. */
export function FillMenu({ ready, replaces, busy, onFill }: { ready: boolean; replaces: boolean; busy: boolean; onFill: () => void }) {
  const t = useTranslations("erpDocuments")
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  if (asking) {
    return (
      <span className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-sm" role="alertdialog" aria-label={t("fill.open")} data-testid="fill-ask">
        {t("fill.replaces")}
        <Button size="sm" onClick={() => { setAsking(false); onFill() }} data-testid="fill-yes">{t("fill.yes")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setAsking(false)} data-testid="fill-no">{t("fill.no")}</Button>
      </span>
    )
  }
  return (
    <span className="relative">
      <Button variant="outline" size="sm" onClick={() => setOpen((before) => !before)} disabled={busy} aria-expanded={open} data-testid="line-fill">
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileInput className="size-4" aria-hidden />} {t("fill.open")} <ChevronDown className="size-4" aria-hidden />
      </Button>
      {open && (
        <ul className="absolute left-0 z-30 mt-1 min-w-64 rounded-lg border bg-popover p-1 shadow-md" data-testid="fill-menu">
          <li>
            <button type="button" disabled={!ready} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
              onClick={() => { setOpen(false); if (replaces) setAsking(true); else onFill() }} data-testid="fill-by-invoice">
              {t("fill.byInvoice")}
              {!ready && <span className="block text-xs text-muted-foreground">{t("fill.needsInvoice")}</span>}
            </button>
          </li>
        </ul>
      )}
    </span>
  )
}

/** The sale's total against the invoice's, and the lines the sale does not take. Nothing to say — nothing is drawn. */
export function InvoiceDifference({ invoice, total, left }: { invoice: InvoiceGlance; total: string; left: readonly LeftLine[] }) {
  const t = useTranslations("erpDocuments")
  const difference = totalDifference(total, invoice)
  const differs = difference === null || /[1-9]/.test(difference)
  if (!differs && !left.length) return null
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm" role="status" data-testid="invoice-difference">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
      <div className="space-y-1">
        {difference === null && <p>{t("invoice.otherCurrency", { number: invoice.number, currency: invoice.currency })}</p>}
        {difference !== null && differs && (
          <p>{t("invoice.differs", { total: formatFigure(total, SCALE.money), number: invoice.number, invoiceTotal: formatFigure(invoice.total, SCALE.money), difference: formatFigure(difference.replace("-", ""), SCALE.money) })}</p>
        )}
        {left.map((line, index) => <p key={`${line.name}-${index}`} className="text-muted-foreground">{t(`invoice.left.${line.reason}`, { name: line.name })}</p>)}
      </div>
    </div>
  )
}
