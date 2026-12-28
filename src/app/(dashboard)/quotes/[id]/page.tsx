"use client"

/**
 * The quote card (owner 2026-12-27: «так же обнови карточку КП», the look of the task and the ticket cards):
 * the dark band says how the quote stands and what to do now (`components/cpq/card`), under it stand the
 * offer itself, who it is for, the history and the versions. Rare steps are in «More».
 *
 * Save = PATCH with the full line-items array (atomic REPLACE). The steps a person marks — agreed, refused,
 * expired — follow `QUOTE_TRANSITIONS`, which the route enforces; «sent» and «viewed» the CRM marks itself.
 */
import { useEffect, useRef, useState, useCallback } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { QuoteHero, type QuoteEnd } from "@/components/cpq/card/quote-hero"
import { KeepGoods } from "@/components/products/keep-goods"
import { bandActs, quoteGroup } from "@/components/cpq/card/model"
import { Block } from "@/components/tasks/card/kit"
import { localDay } from "@/components/invoices/board/kit"
import { MoreActions } from "@/components/record-actions/record-actions"
import { QuoteVersions, useNewVersion } from "@/components/cpq/quote-versions"
import { QuoteSendPanel } from "@/components/cpq/quote-send-panel"
import { QuoteHistory, QuoteQuestionAnswer, unansweredQuestions, type QuoteHistoryRow } from "@/components/cpq/quote-delivery"
import { checkPermission, type Role } from "@/lib/permissions"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { ArrowLeft, CalendarX2, Check, Download, ExternalLink, Loader2, Save, ThumbsDown, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { QUOTE_TRANSITIONS, type QuoteStatus } from "@/lib/cpq/types"
import { HelpButton } from "@/components/help/help-button"
import { QuoteCustomerPicker } from "@/components/cpq/quote-customer-picker"
import { quoteAddressee, quoteBuyerName, quoteCustomerChoiceOf, quoteCustomerLinksOf, type QuoteCustomerChoice } from "@/lib/cpq/quote-customer"
import { QuoteBlocksEditor } from "@/components/cpq/quote-blocks-editor"
import { editorBlocks, editorLineOf, editorLinesBody, editorTermsBody, editorTermsOf, vatForCustomer, type EditorLine, type EditorTerms } from "@/lib/cpq/editor"
import { quoteClientPath } from "@/lib/cpq/client-quote"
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
  const tb = useTranslations("quoteBlocks")
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const canWriteOffers = checkPermission(role, "offers", "write"), canDelete = checkPermission(role, "offers", "delete")
  const quoteId = params.id as string
  const orgId = session?.user?.organizationId
  const [quote, setQuote] = useState<Quote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [transitioning, setTransitioning] = useState<Status | null>(null)
  /** The end being asked about in the band; it belongs to the status it was asked at. */
  const [asking, setAsking] = useState<QuoteEnd | null>(null)
  const [answering, setAnswering] = useState(false)
  const { busy: versioning, createVersion } = useNewVersion(quoteId)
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
  const dirty = quote !== null && QUOTE_TRANSITIONS[quote.status].length > 0 && savedBody !== "" && JSON.stringify(editBody) !== savedBody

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

  /** A rejected quote carries a reason (the band asks for it); the route keeps it encrypted. */
  async function handleTransition(to: QuoteEnd, reason: string) {
    if (!quote) return
    setTransitioning(to)
    try {
      // What is typed and not yet saved goes with the step: the customer agreed to what is on the screen.
      const body: Record<string, unknown> = { ...(dirty ? editBody : {}), status: to }
      if (to === "rejected") {
        body.rejectedReason = reason
      }
      const res = await fetch(`/api/v1/quotes/${quoteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `${t("toast.transitionFailed")} (${res.status})`)
      toast.success(t("toast.transitioned", { status: t(`status.${to}` as never) }))
      // Accepting makes a draft contract: the toast leads straight to it, and so does the band.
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
      setAsking(null)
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

  const isTerminal = QUOTE_TRANSITIONS[quote.status].length === 0
  const buyer = quoteBuyerName(quote)
  const addressee = quoteAddressee(quote)
  const history = quote.history ?? []
  const canSend = canWriteOffers && !isTerminal
  const blocks = editorBlocks(lines, terms)
  const questions = isTerminal ? [] : unansweredQuestions(history)
  const hasClient = customer !== null || customerName.trim() !== ""
  const shown = bandActs(quoteGroup({ status: quote.status, validUntil: quote.validUntil, lineCount: lines.length, hasClient, questions: questions.length }, localDay()), { contract: !!quote.spawnedContract, write: canWriteOffers })
  const goTo = (selector: string) => {
    const field = document.querySelector<HTMLElement>(selector)
    field?.scrollIntoView({ block: "center" })
    field?.focus({ preventScroll: true })
  }
  const ask = (end: QuoteEnd) => { setAsking(end); document.querySelector("[data-testid=quote-hero]")?.scrollIntoView({ block: "nearest" }) }

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="quote-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Button variant="ghost" size="icon" className="h-11 w-11" onClick={() => router.push("/quotes")} aria-label={t("allQuotes")} title={t("allQuotes")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-xl font-semibold">{quote.quoteNumber}</h1>
          {quote.version > 1 && <span className="text-muted-foreground">{t("card.version", { n: quote.version })}</span>}
          <MadeThrough type="quote" id={quote.id} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton slug="quote-detail" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
          <Button variant="outline" className="h-11 rounded-xl max-[640px]:px-3" onClick={() => window.open(`/api/v1/quotes/${quoteId}/pdf`, "_blank", "noopener,noreferrer")} title={t("actions.pdfTitle")}>
            <Download className="mr-1 h-4 w-4" /> {t("actions.pdf")}
          </Button>
          <MoreActions
            className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3"
            items={[
              ...(quote.trackingToken && quote.status !== "draft" ? [{ id: "page", icon: <ExternalLink />, label: t("delivery.clientPage"), sub: t("card.pageText"), onClick: () => { window.open(quoteClientPath(quote.trackingToken!), "_blank", "noopener,noreferrer") } }] : []),
              ...(canSend && !shown.includes("agreed") ? [{ id: "agreed", icon: <Check />, label: t("card.agreed"), sub: t("card.agreedText"), testId: "quote-more-accepted", onClick: () => ask("accepted") }] : []),
              ...(canSend && !shown.includes("refused") ? [{ id: "refused", icon: <ThumbsDown />, label: t("card.refused"), sub: t("card.refusedText"), testId: "quote-more-rejected", onClick: () => ask("rejected") }] : []),
              ...(canSend ? [{ id: "expired", icon: <CalendarX2 />, label: t("card.expire"), sub: t("card.expireSub"), testId: "quote-more-expired", onClick: () => ask("expired") }] : []),
              ...(canDelete ? [{ id: "delete", icon: <Trash2 />, label: t("actions.delete"), sub: t("card.deleteText"), danger: true, testId: "quote-more-delete", onClick: () => setDeleteOpen(true) }] : []),
            ]}
          />
        </div>
      </div>

      <QuoteHero
        quote={quote}
        history={history}
        buyer={buyer}
        about={(addressee && addressee !== buyer) || quote.deal ? (
          <>
            {addressee && addressee !== buyer && <span data-testid="quote-addressee">{addressee}</span>}
            {addressee && addressee !== buyer && quote.deal && " · "}
            {quote.deal && <>{t("linkedToDeal")} <Link href={`/deals/${quote.deal.id}`} className="font-medium text-[#fff8f2] underline decoration-white/40 underline-offset-2 hover:decoration-white">{quote.deal.name}</Link></>}
          </>
        ) : null}
        total={blocks.contractValue}
        totalLabel={!blocks.hasRecurring ? t("card.sum") : terms.termMonths ? tb("forMonths", { months: terms.termMonths }) : tb("forFirstYear")}
        lineCount={lines.length}
        hasClient={hasClient}
        canWrite={canWriteOffers}
        sending={sendOpen}
        busy={transitioning !== null || versioning}
        asking={asking}
        onAsk={setAsking}
        onEnd={(end, reason) => void handleTransition(end, reason)}
        onAct={(act) => {
          if (act === "send" || act === "again") setSendOpen(true)
          else if (act === "answer") setAnswering(true)
          else if (act === "version") void createVersion()
          else goTo(act === "lines" ? "#quote-add-line input" : act === "client" ? "#quote-customer" : "#vu")
        }}
      />

      {questions.map((question, index) => (
        <QuoteQuestionAnswer
          key={`${question.id}-${index === 0 && answering}`} quoteId={quoteId} question={question} canAnswer={canSend} startOpen={index === 0 && answering}
          onAnswered={async () => { setAnswering(false); await fetchQuote() }}
        />
      ))}

      {sendOpen && canSend && (
        <QuoteSendPanel
          quoteId={quoteId}
          unsaved={dirty}
          onClose={() => setSendOpen(false)}
          onSent={async () => { setSendOpen(false); await fetchQuote() }}
        />
      )}

      {/* Who it is for and until when — one row, so the offer itself starts on the first screen */}
      <Block title={t("card.who")} testId="quote-who">
        <div className="grid gap-4 @[760px]:grid-cols-3">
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
            <Input id="quote-customer-name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t("customerNamePlaceholder")} maxLength={200} disabled={isTerminal} />
          </div>
          <div className="min-w-0">
            <Label htmlFor="vu">{t("field.validUntil")}</Label>
            <Input id="vu" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={isTerminal} />
          </div>
        </div>
      </Block>

      {/* The customer has it: are its goods in the warehouse, and one press that keeps them (ERP card 047f) — only with «Склад» */}
      {["sent", "viewed", "accepted"].includes(quote.status) && <KeepGoods key={quote.status} kind="quote" id={quoteId} />}

      {/* The offer itself: lines in blocks, the totals and the terms beside them */}
      <QuoteBlocksEditor
        lines={lines}
        onLinesChange={setLines}
        terms={terms}
        onTermsChange={setTerms}
        currency={quote.currency}
        disabled={isTerminal}
        accepted={quote.status === "accepted" ? { contract: quote.spawnedContract ?? null } : null}
      />

      <div className="grid min-w-0 items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-4">
          <Block title={<label htmlFor="notes">{t("field.notes")}</label>} testId="quote-notes">
            <Textarea id="notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("field.notesPlaceholder")} disabled={isTerminal} />
          </Block>
          <QuoteHistory history={history} />
        </div>
        <div className="grid min-w-0 gap-4">
          {/* Versions of this offer (docs/sales-procurement/README.md, task 5.1) */}
          <QuoteVersions quoteId={quoteId} canWrite={canWriteOffers} />
          <AdvisorRecordWidget entityType="quote" entityId={quote.id} orgId={orgId ? String(orgId) : undefined} title={t("card.advisor")} />
        </div>
      </div>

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
