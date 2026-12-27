"use client"

/**
 * S6 CPQ — Quote detail / editor page (slice-3 piece-1).
 *
 * Shows a single quote with: header (number+version+status+deal),
 * legal status-transition buttons (per state machine), line items
 * editor with add/edit/delete, quote-level discount input, notes,
 * and a conditionally-rendered `rejectedReason` field (only shown
 * when status === "rejected" or transitioning to it — the encrypt
 * round-trip happens at the route via `softDecryptForTenantBound`
 * so this page just sees plaintext).
 *
 * Save = PATCH with the full line-items array (atomic REPLACE,
 * same contract as slice-2 route). Delete = DELETE cascade.
 *
 * Transitions are hard-coded here per the `QUOTE_TRANSITIONS` graph
 * — see `src/lib/cpq/types.ts`. If the graph changes, the UI must
 * be revised too. (Slice-4 could fetch allowed transitions from
 * the server to remove duplication.)
 */
import { useEffect, useRef, useState, useCallback } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { QuoteVersions } from "@/components/cpq/quote-versions"
import { QuoteSendPanel } from "@/components/cpq/quote-send-panel"
import { QuoteDeliveryStrip, QuoteHistory, lastOf, type QuoteHistoryRow } from "@/components/cpq/quote-delivery"
import { checkPermission, type Role } from "@/lib/permissions"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { ConfirmDialog, DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { ArrowLeft, Trash2, Loader2, Save, Send, Eye, CheckCircle2, XCircle, Download, Clock, FileText } from "lucide-react"
import { toast } from "sonner"
import { QUOTE_TRANSITIONS, type QuoteStatus } from "@/lib/cpq/types"
import { HelpButton } from "@/components/help/help-button"
import { QuoteCustomerPicker } from "@/components/cpq/quote-customer-picker"
import { quoteAddressee, quoteBuyerName, quoteCustomerChoiceOf, quoteCustomerLinksOf, type QuoteCustomerChoice } from "@/lib/cpq/quote-customer"
import { QuoteBlocksEditor } from "@/components/cpq/quote-blocks-editor"
import { editorLineOf, editorLinesBody, editorTermsBody, editorTermsOf, vatForCustomer, type EditorLine, type EditorTerms } from "@/lib/cpq/editor"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"

// Re-export under local alias to keep the rest of the file unchanged.
type Status = QuoteStatus

interface LineItem {
  id?: string
  productId?: string | null
  productName: string
  description?: string | null
  quantity: string
  unitPrice: string
  lineDiscountAmount: string
  lineDiscountPct?: string | null
  lineTotal?: string
  sortOrder?: number
  productType?: string
  sku?: string | null
  billingPeriod?: string | null
  unit?: string | null
  optional?: boolean | null
  priceOnRequest?: boolean | null
  priceTiers?: unknown
}

interface Quote {
  id: string
  quoteNumber: string
  version: number
  status: Status
  validUntil: string | null
  currency: string
  subtotal: string
  discountAmount: string
  discountPct: string | null
  totalAmount: string
  monthlyDiscountPct?: string | null
  yearlyDiscountPct?: string | null
  optionalDiscountPct?: string | null
  vatPct?: string | null
  termMonths?: number | null
  trialDays?: number | null
  showTermTotal?: boolean | null
  notes: string | null
  customerName: string | null
  rejectedReason: string | null
  sentAt: string | null
  viewedAt: string | null
  acceptedAt: string | null
  rejectedAt: string | null
  createdAt: string
  deal: { id: string; name: string; company: { name: string } | null } | null
  /** Who the quote is for when no deal stands behind it (src/lib/cpq/quote-customer.ts). */
  company?: { id: string; name: string } | null
  contact?: { id: string; fullName: string } | null
  lineItems: LineItem[]
  // The token of the customer's own page, `/q/<token>` (src/lib/cpq/client-link.ts).
  // Null on quotes created before the token existed, until the send panel is opened.
  trackingToken: string | null
  viewCount?: number | null
  lastViewedAt?: string | null
  silenceRemindedAt?: string | null
  /** Sent how and to whom, opened, asked, answered — oldest first. */
  history?: QuoteHistoryRow[]
  /** The contract accepting this quote made (only on an accepted quote; null — deleted since). */
  spawnedContract?: { id: string; contractNumber: string; title: string } | null
}

const STATUS_TINT: Record<Status, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  sent: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  viewed: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300",
  accepted: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  expired: "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500",
}

// Single source of truth — `QUOTE_TRANSITIONS` from `src/lib/cpq/types.ts`.
// The route layer enforces this server-side via `transitionQuote()`; this
// import keeps the UI's "show only legal next states" hint in lock-step.
const TRANSITIONS = QUOTE_TRANSITIONS

// Transition-target labels are resolved inside the component via
// `t("actions.markAs.<status>")` (i18n). `draft` is unreachable as a
// transition target (per QUOTE_TRANSITIONS none of
// `sent|viewed|accepted|rejected|expired` lead back to `draft`), so it
// has no entry in the `actions.markAs` group and is never rendered.

const TRANSITION_ICON: Record<Status, React.ElementType> = {
  draft: ArrowLeft,
  sent: Send,
  viewed: Eye,
  accepted: CheckCircle2,
  rejected: XCircle,
  expired: Clock,
}

/**
 * The order the next steps stand in, the customer's «yes» first (owner 2026-12-05: accepting took three
 * clicks and the red «Reject» was the loudest button in the row). «Rejected» and «expired» are quiet.
 * «Sent» and «viewed» are not steps a person marks: the quote is sent from «Отправить клиенту», and the
 * customer's own page says when it was opened (owner 2026-12-06).
 */
const TRANSITION_ORDER: Status[] = ["accepted", "rejected", "expired"]
const TRANSITION_VARIANT: Partial<Record<Status, "default" | "outline" | "ghost">> = { accepted: "default", rejected: "ghost", expired: "ghost" }

/** «05.12.2026, 20:17» in the CRM's own language — not the browser's English «Dec 05, 2026, 08:17 PM». */
function fmtDateTime(d: string | null, locale: string): string {
  if (!d) return "—"
  return new Date(d).toLocaleString(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
}

/** The save body of what the page holds — what «Save» sends, and what tells the page it has unsaved changes. */
function editBodyOf(input: { notes: string; validUntil: string; lines: EditorLine[]; customer: QuoteCustomerChoice | null; customerName: string; terms: EditorTerms }): Record<string, unknown> {
  return {
    notes: input.notes.trim() || null,
    validUntil: input.validUntil ? new Date(input.validUntil).toISOString() : null,
    lineItems: editorLinesBody(input.lines),
    // A deal, or a company or a person — all three are said, so «nobody» is said too.
    ...quoteCustomerLinksOf(input.customer),
    customerName: input.customerName.trim() || null,
    ...editorTermsBody(input.terms),
  }
}

export default function QuoteDetailPage() {
  const t = useTranslations("quotesDetail")
  const locale = useLocale()
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const canWriteOffers = checkPermission((((session?.user as { role?: string } | undefined)?.role) || "viewer") as Role, "offers", "write")
  const quoteId = params.id as string
  const orgId = session?.user?.organizationId
  const [quote, setQuote] = useState<Quote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [transitioning, setTransitioning] = useState<Status | null>(null)
  const [pendingRejection, setPendingRejection] = useState(false)
  const [rejectionReason, setRejectionReason] = useState("")
  const [acceptOpen, setAcceptOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  /** What was last loaded or saved, as the save body — the page knows whether anything is unsaved. */
  const [savedBody, setSavedBody] = useState("")

  // Editable copies — initialized from quote, persisted on Save.
  const [lines, setLines] = useState<EditorLine[]>([])
  const [terms, setTerms] = useState<EditorTerms>(() => editorTermsOf({}))
  const [notes, setNotes] = useState("")
  const [validUntil, setValidUntil] = useState("")
  const [customer, setCustomer] = useState<QuoteCustomerChoice | null>(null)
  const [customerName, setCustomerName] = useState("")

  const fetchQuote = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}`)
      if (!res.ok) throw new Error(`${t("toast.loadFailed")} (${res.status})`)
      const data = await res.json()
      const q: Quote = data.quote
      setQuote(q)
      setLines(q.lineItems.map(editorLineOf))
      setTerms(editorTermsOf(q))
      setNotes(q.notes || "")
      setValidUntil(q.validUntil ? q.validUntil.slice(0, 10) : "")
      setCustomer(quoteCustomerChoiceOf(q))
      setCustomerName(q.customerName ?? "")
      setSavedBody(JSON.stringify(editBodyOf({
        notes: q.notes || "",
        validUntil: q.validUntil ? q.validUntil.slice(0, 10) : "",
        lines: q.lineItems.map(editorLineOf),
        customer: quoteCustomerChoiceOf(q),
        customerName: q.customerName ?? "",
        terms: editorTermsOf(q),
      })))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("toast.loadFailed"))
    } finally {
      setLoading(false)
    }
  }, [quoteId, t])

  useEffect(() => {
    fetchQuote()
  }, [fetchQuote])

  // `?send=1` — «Növbəti addım» on the deal led here to send this quote: the send panel opens by itself, once.
  const askedToSend = useRef(false)
  useEffect(() => {
    if (askedToSend.current || !quote || typeof window === "undefined") return
    const url = new URL(window.location.href)
    if (url.searchParams.get("send") !== "1") return
    askedToSend.current = true
    url.searchParams.delete("send")
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    if (canWriteOffers && (quote.status === "draft" || quote.status === "sent" || quote.status === "viewed")) setSendOpen(true)
  }, [quote, canWriteOffers])

  const editBody = editBodyOf({ notes, validUntil, lines, customer, customerName, terms })
  const dirty = quote !== null && TRANSITIONS[quote.status].length > 0 && savedBody !== "" && JSON.stringify(editBody) !== savedBody

  async function handleSave() {
    if (!quote) return
    setSaving(true)
    try {
      const body: Record<string, unknown> = editBody
      const res = await fetch(`/api/v1/quotes/${quoteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `${t("toast.saveFailed")} (${res.status})`)
      toast.success(t("toast.saved"))
      await fetchQuote()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("toast.saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  async function handleTransition(to: Status) {
    if (!quote) return
    // Rejected transition needs a reason — show inline input.
    if (to === "rejected" && !pendingRejection) {
      setPendingRejection(true)
      return
    }
    // Audit requirement: a rejected quote MUST carry a reason. Empty
    // reason defeats the encrypt round-trip's purpose (we'd store an
    // unjustified rejection in the audit trail).
    if (to === "rejected" && !rejectionReason.trim()) {
      toast.error(t("toast.rejectionReasonRequired"))
      return
    }
    setTransitioning(to)
    try {
      // What is typed and not yet saved goes with the step: the customer agreed to what is on the screen.
      const body: Record<string, unknown> = { ...(dirty ? editBody : {}), status: to }
      if (to === "rejected") {
        body.rejectedReason = rejectionReason.trim()
      }
      const res = await fetch(`/api/v1/quotes/${quoteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `${t("toast.transitionFailed")} (${res.status})`)
      toast.success(t("toast.transitioned", { status: t(`status.${to}` as never) }))
      // Slice-3 piece-4: PATCH to `accepted` auto-spawns a draft
      // Contract — surface it with an actionable toast so the rep can
      // jump straight to finalising the contract instead of hunting
      // for it in /contracts.
      if (data.spawnedContract) {
        const c = data.spawnedContract
        toast.success(t("toast.contractCreated", { number: c.contractNumber }), {
          description: t("toast.contractCreatedDesc"),
          action: {
            label: t("toast.viewContract"),
            onClick: () => router.push(`/contracts/${c.id}`),
          },
          duration: 8000,
        })
      }
      setPendingRejection(false)
      setRejectionReason("")
      await fetchQuote()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("toast.transitionFailed"))
    } finally {
      setTransitioning(null)
    }
  }

  async function handleDelete() {
    setDeleting(true)
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}`, { method: "DELETE" })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data?.error || `${t("toast.deleteFailed")} (${res.status})`)
      }
      toast.success(t("toast.deleted"))
      router.push("/quotes")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("toast.deleteFailed"))
      throw err
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="container mx-auto py-12 flex items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" />
        {t("loading")}
      </div>
    )
  }

  if (!quote) {
    return (
      <div className="container mx-auto py-12 text-center text-muted-foreground">
        <p>{t("notFound")}</p>
        <Button variant="outline" className="mt-4" onClick={() => router.push("/quotes")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {t("backToQuotes")}
        </Button>
      </div>
    )
  }

  const allowed = TRANSITION_ORDER.filter((to) => TRANSITIONS[quote.status].includes(to))
  const isTerminal = allowed.length === 0
  const buyer = quoteBuyerName(quote)
  const addressee = quoteAddressee(quote)
  const history = quote.history ?? []
  const onItsWay = quote.status === "sent" || quote.status === "viewed"
  const canSend = canWriteOffers && (quote.status === "draft" || onItsWay)
  // Who said «yes» on the quote's own page — the banner names them.
  const acceptedBy = quote.status === "accepted" ? lastOf(history, "accepted") : null
  const acceptedByClient = acceptedBy && !acceptedBy.userName ? [acceptedBy.personName, acceptedBy.personTitle].filter(Boolean).join(", ") : ""

  return (
    <div className="container mx-auto space-y-6 py-6">
      {/* Header: what the quote is, who it is for, and the next step */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Button variant="ghost" size="sm" onClick={() => router.push("/quotes")} className="mb-2 -ml-2">
            <ArrowLeft className="h-4 w-4 mr-1" />
            {t("allQuotes")}
          </Button>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-semibold">{quote.quoteNumber}</h1>
            {quote.version > 1 && <span className="text-muted-foreground">v{quote.version}</span>}
            <Badge className={STATUS_TINT[quote.status]}>{t(`status.${quote.status}` as never)}</Badge>
            <MadeThrough type="quote" id={quote.id} />
          </div>
          {(buyer || quote.deal) && (
            <p className="text-sm text-muted-foreground mt-1">
              {buyer && <span className="font-medium text-foreground">{buyer}</span>}
              {buyer && addressee && addressee !== buyer && <span data-testid="quote-addressee"> · {addressee}</span>}
              {buyer && quote.deal && " · "}
              {quote.deal && (
                <>
                  {t("linkedToDeal")}{" "}
                  <Link href={`/deals/${quote.deal.id}`} className="hover:text-foreground hover:underline">
                    {quote.deal.name}
                  </Link>
                </>
              )}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* A draft's next step is to send it; once it is on its way the strip below offers «send again». */}
          {canSend && quote.status === "draft" && (
            <Button size="sm" onClick={() => setSendOpen(true)} disabled={sendOpen} data-testid="quote-send-open">
              <Send className="h-4 w-4 mr-1" />
              {t("send.open")}
            </Button>
          )}
          {allowed.map((to) => {
            const Icon = TRANSITION_ICON[to]
            return (
              <Button
                key={to}
                variant={to === "accepted" && quote.status === "draft" && canSend ? "outline" : TRANSITION_VARIANT[to] ?? "outline"}
                size="sm"
                className={to === "rejected" ? "text-destructive hover:text-destructive" : undefined}
                onClick={() => (to === "accepted" ? setAcceptOpen(true) : handleTransition(to))}
                disabled={transitioning !== null}
                data-testid={`quote-step-${to}`}
              >
                {transitioning === to ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-1" />
                ) : (
                  <Icon className="h-4 w-4 mr-1" />
                )}
                {t(`actions.markAs.${to}` as never)}
              </Button>
            )
          })}
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, "_blank", "noopener,noreferrer")}
            title={t("actions.pdfTitle")}
          >
            <Download className="h-4 w-4 mr-1" />
            {t("actions.pdf")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(true)} className="text-destructive hover:text-destructive" aria-label={t("actions.delete")} title={t("actions.delete")}>
            <Trash2 className="h-4 w-4" />
          </Button>
          <HelpButton slug="quote-detail" variant="label" />
        </div>
      </div>

      {/* The quote on its way: sent how, opened or not, and the way to send it again */}
      {onItsWay && (
        <QuoteDeliveryStrip quote={quote} history={history} canSend={canSend && !sendOpen} onSendAgain={() => setSendOpen(true)} onAnswered={fetchQuote} />
      )}

      {sendOpen && canSend && (
        <QuoteSendPanel
          quoteId={quoteId}
          unsaved={dirty}
          onClose={() => setSendOpen(false)}
          onSent={async () => { setSendOpen(false); await fetchQuote() }}
        />
      )}

      {/* Accepted: the contract it made, for good — not only in a toast that is gone in eight seconds */}
      {quote.status === "accepted" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-green-300 bg-green-50 px-4 py-3 dark:border-green-900 dark:bg-green-950/20" data-testid="quote-accepted-banner">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm">
            {acceptedByClient
              ? t("acceptedBannerBy", { date: fmtDateTime(quote.acceptedAt, locale), who: acceptedByClient })
              : t("acceptedBanner", { date: fmtDateTime(quote.acceptedAt, locale) })}{" "}
            {quote.spawnedContract ? t("acceptedBannerContract", { number: quote.spawnedContract.contractNumber }) : t("acceptedBannerNoContract")}
          </p>
          {quote.spawnedContract && (
            <Button asChild size="sm">
              <Link href={`/contracts/${quote.spawnedContract.id}`}>
                <FileText className="h-4 w-4 mr-1" /> {t("toast.viewContract")}
              </Link>
            </Button>
          )}
        </div>
      )}

      {/* Pending rejection input — shown only when rejecting */}
      {pendingRejection && (
        <div className="border rounded-lg p-4 bg-red-50 dark:bg-red-950/20 space-y-2">
          <Label htmlFor="rejectreason">{t("rejection.label")}</Label>
          <textarea
            id="rejectreason"
            className="w-full border rounded p-2 text-sm bg-background"
            rows={3}
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder={t("rejection.placeholder")}
          />
          <div className="flex items-center gap-2">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => handleTransition("rejected")}
              disabled={transitioning !== null || !rejectionReason.trim()}
            >
              {t("rejection.confirm")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setPendingRejection(false); setRejectionReason("") }}>
              {t("rejection.cancel")}
            </Button>
            {!rejectionReason.trim() && (
              <span className="text-xs text-muted-foreground">{t("rejection.required")}</span>
            )}
          </div>
        </div>
      )}

      {/* Existing rejection reason display (decrypted by route) */}
      {quote.status === "rejected" && quote.rejectedReason && !pendingRejection && (
        <div className="border rounded-lg p-4 bg-red-50/40 dark:bg-red-950/10">
          <Label className="text-xs uppercase tracking-wide text-muted-foreground">{t("rejection.displayLabel")}</Label>
          <p className="mt-1 text-sm">{quote.rejectedReason}</p>
        </div>
      )}

      {/* Who it is for and until when — one row, so the offer itself starts on the first screen */}
      <div className="grid gap-4 rounded-xl border border-border bg-card p-4 md:grid-cols-3">
        <div className="min-w-0">
          <Label htmlFor="quote-customer">{t("customer")}</Label>
          <QuoteCustomerPicker
            id="quote-customer"
            value={customer}
            onChange={(next) => {
              setCustomer(next)
              // A company pays VAT on top, a private person none (owner 2026-12-13); a deal with no company leaves it as it is.
              const vat = vatForCustomer(next)
              if (vat !== null) setTerms((current) => ({ ...current, vatPct: vat }))
            }}
            disabled={isTerminal}
          />
        </div>
        <div className="min-w-0">
          <Label htmlFor="quote-customer-name">{t("customerName")}</Label>
          <Input
            id="quote-customer-name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder={t("customerNamePlaceholder")}
            maxLength={200}
            disabled={isTerminal}
          />
        </div>
        <div className="min-w-0">
          <Label htmlFor="vu">{t("field.validUntil")}</Label>
          <Input id="vu" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={isTerminal} />
        </div>
      </div>

      {/* The offer itself: lines in blocks, the totals and the terms beside them */}
      <QuoteBlocksEditor
        lines={lines}
        onLinesChange={setLines}
        terms={terms}
        onTermsChange={setTerms}
        currency={quote.currency}
        disabled={isTerminal}
        accepted={quote.status === "accepted" ? { contract: quote.spawnedContract ?? null } : null}
      >
        {/* Lifecycle timestamps */}
        <div className="border-t pt-3 mt-3 space-y-1 text-xs text-muted-foreground">
          <div>{t("timeline.created")}: {fmtDateTime(quote.createdAt, locale)}</div>
          {quote.sentAt && <div>{t("timeline.sent")}: {fmtDateTime(quote.sentAt, locale)}</div>}
          {quote.viewedAt && <div>{t("timeline.viewed")}: {fmtDateTime(quote.viewedAt, locale)}</div>}
          {quote.acceptedAt && <div>{t("timeline.accepted")}: {fmtDateTime(quote.acceptedAt, locale)}</div>}
          {quote.rejectedAt && <div>{t("timeline.rejected")}: {fmtDateTime(quote.rejectedAt, locale)}</div>}
          {quote.validUntil && <div>{t("timeline.validUntil")}: {fmtDateTime(quote.validUntil, locale)}</div>}
        </div>
      </QuoteBlocksEditor>

      <div className="rounded-xl border border-border bg-card p-4 space-y-2">
        <Label htmlFor="notes">{t("field.notes")}</Label>
        <textarea
          id="notes"
          className="w-full border rounded p-2 text-sm bg-background"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("field.notesPlaceholder")}
          disabled={isTerminal}
        />
      </div>

      <QuoteHistory history={history} />

      {/* Versions of this offer (docs/sales-procurement/README.md, task 5.1) */}
      <QuoteVersions quoteId={quoteId} canWrite={canWriteOffers} />

      <AdvisorRecordWidget entityType="quote" entityId={quote.id} orgId={orgId ? String(orgId) : undefined} title="Advisor risk" />

      {/* Unsaved changes: «Save» stands where the hand is, at the bottom of the screen, while there is anything to save */}
      {dirty && (
        <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur" data-testid="quote-unsaved-bar">
          <p className="mr-auto text-sm text-muted-foreground">{t("unsaved")}</p>
          <Button variant="outline" size="sm" onClick={() => void fetchQuote()} disabled={saving}>
            {t("discard")}
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}
            {t("actions.save")}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={acceptOpen}
        onOpenChange={setAcceptOpen}
        onConfirm={async () => { await handleTransition("accepted"); setAcceptOpen(false) }}
        title={t("acceptDialog.title")}
        description={t("acceptDialog.description")}
        confirmLabel={t("acceptDialog.confirm")}
        confirmVariant="default"
      />

      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={handleDelete}
        title={t("deleteDialog.title")}
        description={t("deleteDialog.description", { number: quote.quoteNumber })}
        itemName={quote.quoteNumber}
        loadingLabel={deleting ? t("deleteDialog.loading") : undefined}
      />
    </div>
  )
}
