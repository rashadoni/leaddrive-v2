"use client"

/**
 * S6 CPQ — Quote create dialog.
 *
 * Asks who the quote is for — a company, a person or a deal — and what it is called, and creates the draft. The lines are written on
 * the quote's own page, in blocks (src/components/cpq/quote-blocks-editor.tsx): the table this
 * window used to carry knew one price and one total, and a second line editor beside the real one
 * would have had to learn subscriptions, steps and «by agreement» all over again.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { QuoteCustomerPicker } from "@/components/cpq/quote-customer-picker"
import { quoteCustomerLinksOf, type QuoteCustomerChoice } from "@/lib/cpq/quote-customer"
import { vatForCustomer } from "@/lib/cpq/editor"
import { quoteLinesOfDeal, type DealLineForQuote } from "@/lib/cpq/deal-lines"
import { useCurrencyField } from "@/lib/use-org-default-currency"

interface QuoteCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (quoteId: string) => void
  /** Who the quote is for when the window opens — a deal's page opens it on that deal. */
  initialCustomer?: QuoteCustomerChoice | null
  /** The currency it starts in, when the opener knows better than the organisation (a deal's own). */
  initialCurrency?: string | null
}

export function QuoteCreateDialog({ open, onOpenChange, onCreated, initialCustomer, initialCurrency }: QuoteCreateDialogProps) {
  const t = useTranslations("quotes")
  // `undefined` — nobody chosen in this window yet: the field shows what the opener passed (a deal's page,
  // its deal); a choice, «nobody» included, takes over.
  const [chosen, setCustomer] = useState<QuoteCustomerChoice | null | undefined>(undefined)
  const customer = chosen === undefined ? initialCustomer ?? null : chosen
  const [customerName, setCustomerName] = useState("")
  const [quoteNumber, setQuoteNumber] = useState("")
  // A new quote starts in the organisation's currency.
  const { currency, setCurrency, resetCurrency } = useCurrencyField(initialCurrency)
  const [validUntil, setValidUntil] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  // The deal's products go into its quote unless the person says no (src/lib/cpq/deal-lines.ts).
  const dealId = customer?.kind === "deal" ? customer.id : null
  const [dealLines, setDealLines] = useState<{ dealId: string; currency: string; lines: DealLineForQuote[] } | null>(null)
  const [takeLines, setTakeLines] = useState(true)
  useEffect(() => {
    if (!open || !dealId) return
    let live = true
    fetch(`/api/v1/deals/${encodeURIComponent(dealId)}/line-items`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (live) setDealLines(Array.isArray(json?.data?.lines) ? { dealId, currency: json.data.currency, lines: json.data.lines } : null)
      })
      .catch(() => { if (live) setDealLines(null) })
    return () => { live = false }
  }, [open, dealId])
  const products = dealLines && dealLines.dealId === dealId && dealLines.currency === currency.trim().toUpperCase() ? dealLines.lines : []

  function reset() {
    setTakeLines(true)
    setCustomer(undefined)
    setCustomerName("")
    setQuoteNumber("")
    resetCurrency(initialCurrency)
    setValidUntil("")
    setNotes("")
  }

  async function handleSubmit() {
    setSaving(true)
    try {
      // No number typed — the CRM gives the next one (`KP-2026-007`, src/lib/cpq/quote-number.ts).
      const body: Record<string, unknown> = {
        ...(quoteNumber.trim() ? { quoteNumber: quoteNumber.trim() } : {}),
        currency: currency.trim().toUpperCase(),
        notes: notes.trim() || null,
      }
      if (validUntil) body.validUntil = new Date(validUntil).toISOString()
      // A deal, or a company or a person (src/lib/cpq/quote-customer.ts).
      if (customer) Object.assign(body, quoteCustomerLinksOf(customer))
      // A company starts with 18 % VAT on top, a private person with none (owner 2026-12-13).
      const vat = vatForCustomer(customer)
      if (vat) body.vatPct = Number(vat)
      if (takeLines && products.length > 0) body.lineItems = quoteLinesOfDeal(products)
      if (customerName.trim()) body.customerName = customerName.trim()
      const res = await fetch("/api/v1/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error || `Failed (${res.status})`)
      }
      toast.success(t("dialog.created"))
      reset()
      onCreated(data.quote.id)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("dialog.errFailed"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{t("dialog.title")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-4">
          <div>
            <Label htmlFor="qcustomer-pick">{t("dialog.customer")}</Label>
            <QuoteCustomerPicker id="qcustomer-pick" value={customer} onChange={setCustomer} />
          </div>

          <div>
            <Label htmlFor="qcustomer">{t("dialog.customerName")}</Label>
            <Input id="qcustomer" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t("dialog.customerNamePlaceholder")} maxLength={200} />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="qnum">{t("dialog.quoteNumber")}</Label>
              <Input id="qnum" value={quoteNumber} onChange={(e) => setQuoteNumber(e.target.value)} placeholder={t("dialog.quoteNumberAuto")} maxLength={50} />
            </div>
            <div>
              <Label htmlFor="ccy">{t("dialog.currency")}</Label>
              <Select id="ccy" value={currency} onChange={(e) => setCurrency(e.target.value)} title={t("dialog.currencyTitle")}>
                {[...new Set([currency, ...Object.keys(CURRENCY_SYMBOLS)])].map((code) => (
                  <option key={code} value={code}>{code}{CURRENCY_SYMBOLS[code] && CURRENCY_SYMBOLS[code] !== code ? ` ${CURRENCY_SYMBOLS[code]}` : ""}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="vuntil">{t("dialog.validUntil")}</Label>
              <Input id="vuntil" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            </div>
          </div>

          <div>
            <Label htmlFor="notes">{t("dialog.notes")}</Label>
            <Input id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("dialog.notesPlaceholder")} />
          </div>

          {products.length > 0 && (
            <label className="flex items-center gap-2 text-sm" data-testid="quote-take-deal-lines">
              <input type="checkbox" className="h-4 w-4" checked={takeLines} onChange={(event) => setTakeLines(event.target.checked)} />
              {t("dialog.takeDealLines", { count: products.length })}
            </label>
          )}

          <p className="text-sm text-muted-foreground">{t("dialog.linesNext")}</p>
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
          {t("dialog.cancel")}
        </Button>
        <Button onClick={handleSubmit} disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
              {t("dialog.creating")}
            </>
          ) : (
            t("dialog.createDraft")
          )}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
