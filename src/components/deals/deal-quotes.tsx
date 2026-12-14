"use client"

/**
 * The deal's commercial proposals (КП, `Quote`) on the deal page, part «Коммерческие предложения» of «Продажа».
 *
 * Owner 2026-12-07, on «Oyuncaq mağazası — Visitor Analytics»: «где тут КП которое я создал». KP-2026-001 was
 * made for this deal, yet the deal said «предложения: 0» — the page listed only the old offers (`Offer`), a
 * model the menu no longer has, and its «create» made one of those. Now the deal lists its КП and «Новое КП»
 * makes a real one, the deal already chosen. The old offers stay visible below only on a deal that has them.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { FileText, Loader2, Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"
import { formatDate } from "@/lib/format-date"
import { QUOTE_STATUS_TINT, quoteMoney, type QuoteStatus } from "@/lib/cpq/quote-status-tint"
import type { QuoteCustomerChoice } from "@/lib/cpq/quote-customer"

export interface DealQuoteRow {
  id: string
  quoteNumber: string
  version: number
  status: QuoteStatus
  currency: string
  totalAmount: string
  termMonths?: number | null
  validUntil: string | null
  createdAt: string
  _count?: { lineItems: number }
}

interface DealQuotesProps {
  dealId: string
  dealName: string
  companyName?: string | null
  companyId?: string | null
  currency?: string | null
  orgId?: string | null
  canCreate: boolean
  onCountChange?: (count: number) => void
}

export function DealQuotes({ dealId, dealName, companyName, companyId, currency, orgId, canCreate, onCountChange }: DealQuotesProps) {
  const t = useTranslations("dealQuotes")
  const tq = useTranslations("quotes")
  const locale = useLocale()
  const router = useRouter()
  const [quotes, setQuotes] = useState<DealQuoteRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)

  // Bumped after a КП is made here, so the list is read again.
  const [reads, setReads] = useState(0)

  useEffect(() => {
    let live = true
    fetch(`/api/v1/quotes?dealId=${encodeURIComponent(dealId)}&limit=50`, {
      headers: orgId ? { "x-organization-id": String(orgId) } : {},
    })
      .then(async (res) => ({ ok: res.ok, body: await res.json().catch(() => null) }))
      .then(({ ok, body }) => {
        if (!live) return
        if (!ok || !Array.isArray(body?.quotes)) { setFailed(true); setQuotes([]); return }
        setFailed(false)
        setQuotes(body.quotes as DealQuoteRow[])
        onCountChange?.(typeof body.total === "number" ? body.total : body.quotes.length)
      })
      .catch(() => { if (live) { setFailed(true); setQuotes([]) } })
    return () => { live = false }
  }, [dealId, orgId, onCountChange, reads])

  // The window opens on this deal; the field can still be changed there.
  const thisDeal: QuoteCustomerChoice = { kind: "deal", id: dealId, label: companyName || dealName, detail: dealName, companyId: companyId ?? null }

  return (
    <div className="space-y-3" data-testid="deal-quotes">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("hint")}</p>
        {canCreate && (
          <Button size="sm" className="shrink-0 gap-1.5" onClick={() => setCreateOpen(true)} data-testid="deal-quotes-new">
            <Plus className="h-4 w-4" />{t("new")}
          </Button>
        )}
      </div>

      {quotes === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("loading")}</p>
      ) : failed ? (
        <p className="text-sm text-muted-foreground" role="alert">{t("loadFailed")}</p>
      ) : quotes.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="deal-quotes-empty">{canCreate ? t("emptyCanCreate") : t("empty")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {quotes.map((quote) => (
            <li key={quote.id}>
              <Link
                href={`/quotes/${quote.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm hover:bg-muted/40"
                data-testid="deal-quote-row"
              >
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {quote.quoteNumber}
                  {quote.version > 1 && <span className="text-xs text-muted-foreground">v{quote.version}</span>}
                </span>
                <Badge className={QUOTE_STATUS_TINT[quote.status]}>{tq(`status.${quote.status}` as never)}</Badge>
                <span className="ml-auto text-right font-medium tabular-nums">
                  {quoteMoney(quote.totalAmount, quote.currency, locale)}
                  {quote.termMonths ? <span className="block text-xs font-normal text-muted-foreground">{tq("col.forMonths", { months: quote.termMonths })}</span> : null}
                </span>
                <span className="w-full text-xs text-muted-foreground sm:w-auto">
                  {quote.validUntil
                    ? t("validUntil", { date: formatDate(quote.validUntil, locale, { day: "2-digit", month: "short", year: "numeric" }) })
                    : t("noValidUntil")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <QuoteCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        initialCustomer={thisDeal}
        initialCurrency={currency}
        onCreated={(quoteId) => {
          setCreateOpen(false)
          setReads((n) => n + 1)
          router.push(`/quotes/${quoteId}`)
        }}
      />
    </div>
  )
}
