"use client"

/**
 * S6 CPQ — Quote list page (slice-3 piece-1).
 *
 * Minimal-but-honest builder UI: shows all org-scoped quotes with
 * status filter + search. "New Quote" button opens a creation dialog
 * (inline, no separate route — fewer URL transitions for sales reps
 * who tend to live on this page). Click a row → detail editor at
 * `/quotes/[id]`.
 *
 * Slice-3 piece-2 (PDF), piece-3 (email tracking webhooks), piece-4
 * (Contract auto-spawn) are deferred — see commit body / memory.
 */
import { useEffect, useState, useCallback, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Plus, Loader2, Search, FileText } from "lucide-react"
import { toast } from "sonner"
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"
import { SavedViewBar, type SavedView } from "@/components/saved-view-bar"
import { ColumnChooserButton, ColumnChooserPanel } from "@/components/list-columns/column-chooser"
import { useColumnChoice } from "@/components/list-columns/use-column-choice"
import { QUOTE_COLUMN_CATALOG, quoteProducts, type QuoteColumn } from "@/lib/cpq/list-columns"
import { HelpButton } from "@/components/help/help-button"
import { quoteAddressee, quoteBuyerName } from "@/lib/cpq/quote-customer"
import { QUOTE_STATUS_TINT, quoteMoney, type QuoteStatus } from "@/lib/cpq/quote-status-tint"

interface QuoteRow {
  id: string
  quoteNumber: string
  version: number
  status: QuoteStatus
  currency: string
  subtotal: string
  totalAmount: string
  termMonths?: number | null
  validUntil: string | null
  notes: string | null
  createdAt: string
  sentAt?: string | null
  viewedAt?: string | null
  lineItems?: { productName: string }[]
  deal: { id: string; name: string; company?: { name: string } | null } | null
  customerName?: string | null
  company?: { id: string; name: string } | null
  contact?: { id: string; fullName: string } | null
  creator: { id: string; name: string } | null
  _count: { lineItems: number }
}

const STATUS_TINT = QUOTE_STATUS_TINT

const STATUS_VALUES = ["all", "draft", "sent", "viewed", "accepted", "rejected", "expired"] as const

const fmtMoney = quoteMoney

function fmtDate(d: string | null, locale: string): string {
  if (!d) return "—"
  return formatDate(d, locale, { day: "2-digit", month: "short", year: "numeric" })
}

export default function QuotesPage() {
  const router = useRouter()
  const t = useTranslations("quotes")
  const locale = useLocale()
  const [quotes, setQuotes] = useState<QuoteRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [createOpen, setCreateOpen] = useState(false)
  const columns = useColumnChoice(QUOTE_COLUMN_CATALOG)
  const applyView = (view: SavedView) => {
    columns.readView(view.filters, true)
    const status = view.filters.status
    if (typeof status === "string" && (STATUS_VALUES as readonly string[]).includes(status)) setStatusFilter(status)
  }

  const fetchQuotes = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (statusFilter !== "all") params.set("status", statusFilter)
      params.set("limit", "200")
      const res = await fetch(`/api/v1/quotes?${params.toString()}`)
      if (!res.ok) throw new Error(t("loadFailed"))
      const data = await res.json()
      setQuotes(data.quotes || [])
    } catch {
      toast.error(t("loadFailed"))
      setQuotes([])
    } finally {
      setLoading(false)
    }
  }, [statusFilter, t])

  useEffect(() => {
    fetchQuotes()
  }, [fetchQuotes])

  // In-memory search filter — list size is bounded (limit=200) so this
  // is cheap and avoids a network round-trip for each keystroke.
  const filtered = search.trim()
    ? quotes.filter((q) => {
        const s = search.toLowerCase()
        return (
          q.quoteNumber.toLowerCase().includes(s) ||
          q.deal?.name.toLowerCase().includes(s) ||
          quoteBuyerName(q)?.toLowerCase().includes(s) ||
          q.contact?.fullName.toLowerCase().includes(s) ||
          q.lineItems?.some((line) => line.productName.toLowerCase().includes(s)) ||
          q.notes?.toLowerCase().includes(s)
        )
      })
    : quotes

  const cell: Record<QuoteColumn, (q: QuoteRow) => ReactNode> = {
    customer: (q) => quoteBuyerName(q) ? <span className="text-foreground">{quoteBuyerName(q)}</span> : !q.deal && <span className="text-muted-foreground/60">{t("standalone")}</span>,
    deal: (q) => q.deal && (
      <Link href={`/deals/${q.deal.id}`} onClick={(e) => e.stopPropagation()} className="hover:text-foreground hover:underline">{q.deal.name}</Link>
    ),
    products: (q) => {
      const products = quoteProducts(q.lineItems)
      return products.all.length > 0 && (
        <span title={products.all.join("\n")}>
          {products.shown.map((name) => <span key={name} className="block max-w-[260px] truncate text-foreground">{name}</span>)}
          {products.more > 0 && <span className="block text-xs">{t("col.moreProducts", { count: products.more })}</span>}
        </span>
      )
    },
    status: (q) => <Badge className={STATUS_TINT[q.status]}>{t(`status.${q.status}` as never)}</Badge>,
    total: (q) => (
      <span className="whitespace-nowrap font-medium tabular-nums text-foreground">
        {fmtMoney(q.totalAmount, q.currency, locale)}
        {q.termMonths ? <span className="block text-xs font-normal text-muted-foreground">{t("col.forMonths", { months: q.termMonths })}</span> : null}
      </span>
    ),
    validUntil: (q) => q.validUntil && <span className="whitespace-nowrap">{fmtDate(q.validUntil, locale)}</span>,
    created: (q) => <span className="whitespace-nowrap">{fmtDate(q.createdAt, locale)}</span>,
    lines: (q) => q._count.lineItems,
    addressee: (q) => quoteAddressee(q) ?? q.contact?.fullName,
    creator: (q) => q.creator?.name,
    sentAt: (q) => q.sentAt && <span className="whitespace-nowrap">{fmtDate(q.sentAt, locale)}</span>,
    viewedAt: (q) => q.viewedAt && <span className="whitespace-nowrap">{fmtDate(q.viewedAt, locale)}</span>,
  }
  const shown = columns.shown as QuoteColumn[]
  const right = (id: QuoteColumn) => (id === "total" ? " text-right" : "")

  return (
    <div className="container mx-auto py-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FileText className="h-7 w-7 text-primary" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <HelpButton slug="quotes" variant="label" />
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            {t("newQuote")}
          </Button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[260px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          {STATUS_VALUES.map((v) => (
            <Button
              key={v}
              variant={statusFilter === v ? "selected" : "outline"}
              size="sm"
              onClick={() => setStatusFilter(v)}
            >
              {t(`status.${v}` as never)}
            </Button>
          ))}
        </div>
      </div>

      <SavedViewBar
        entityType="quotes"
        currentFilters={{ status: statusFilter, ...(columns.columns ? { columns: columns.columns } : {}) }}
        onApply={applyView}
        onDefaultLoad={applyView}
        pendingChange={columns.pending}
        onRevert={columns.revert}
        onViewSaved={(view) => columns.readView(view.filters, false)}
        onCleared={() => columns.readView({}, false)}
        trailing={<ColumnChooserButton count={shown.length + 1} open={columns.open} onToggle={() => columns.setOpen((open) => !open)} />}
      />
      {columns.open && (
        <ColumnChooserPanel
          columns={columns.shown}
          onChange={columns.setColumns}
          catalog={QUOTE_COLUMN_CATALOG}
          standardLabel={(id) => t(`col.${id}` as never)}
          ownFields={[]}
          nameLabel={t("col.number")}
          onClose={() => columns.setOpen(false)}
        />
      )}

      {/* Table */}
      <div className="border rounded-lg overflow-x-auto bg-card">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            {t("loading")}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <FileText className="h-10 w-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">{t("empty")}</p>
            <p className="text-sm mt-1">
              {search || statusFilter !== "all" ? t("emptyFiltered") : t("emptyHint")}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr className="border-b">
                <th className="px-4 py-2 font-medium">{t("col.number")}</th>
                {shown.map((id) => <th key={id} className={`px-4 py-2 font-medium${right(id)}`}>{t(`col.${id}` as never)}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.map((q) => (
                <tr
                  key={q.id}
                  className="border-b last:border-0 hover:bg-muted/30 cursor-pointer"
                  onClick={() => router.push(`/quotes/${q.id}`)}
                >
                  <td className="whitespace-nowrap px-4 py-2 font-medium">
                    {q.quoteNumber}
                    {q.version > 1 && <span className="ml-1 text-xs text-muted-foreground">v{q.version}</span>}
                  </td>
                  {shown.map((id) => <td key={id} className={`px-4 py-2 text-muted-foreground${right(id)}`}>{cell[id](q) || "—"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <QuoteCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(quoteId) => {
          setCreateOpen(false)
          fetchQuotes()
          router.push(`/quotes/${quoteId}`)
        }}
      />
    </div>
  )
}
