"use client"

/**
 * S6 CPQ — Quote create dialog.
 *
 * Asks who the quote is for — a company, a person or a deal — and what it is called, and creates the draft. The lines are written on
 * the quote's own page, in blocks (src/components/cpq/quote-blocks-editor.tsx): the table this
 * window used to carry knew one price and one total, and a second line editor beside the real one
 * would have had to learn subscriptions, steps and «by agreement» all over again. A quote of a deal
 * starts with the deal's own products (owner 2026-12-14); they are changed on the quote's page.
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
import { quoteLinesFromDeal, type DealLineForQuote } from "@/lib/cpq/deal-from-quote"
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
  // The chosen deal's products: the quote starts with them, when they are priced in its currency.
  const [deal, setDeal] = useState<{ id: string; currency: string; lines: DealLineForQuote[] } | null>(null)
  const dealId = open && customer?.kind === "deal" ? customer.id : null
  useEffect(() => {
    if (!dealId) return
    let live = true
    const none = { id: dealId, currency: "", lines: [] }
    fetch(`/api/v1/deals/${encodeURIComponent(dealId)}/line-items`)
      .then(async (res) => (res.ok ? (await res.json())?.data : null))
      .then((data) => { if (live) setDeal(Array.isArray(data?.lines) ? { id: dealId, currency: String(data.currency ?? ""), lines: data.lines } : none) })
      .catch(() => { if (live) setDeal(none) })
    return () => { live = false }
  }, [dealId])
  const dealRead = dealId === null || deal?.id === dealId
  const dealLines = dealId !== null && deal?.id === dealId ? deal.lines : []
  const sameCurrency = deal?.currency === currency.trim().toUpperCase()

  function reset() {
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
      if (dealLines.length > 0 && sameCurrency) body.lineItems = quoteLinesFromDeal(dealLines)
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

          <p className="text-sm text-muted-foreground" data-testid="quote-create-lines">
            {dealLines.length === 0 ? t("dialog.linesNext") : sameCurrency ? t("dialog.linesFromDeal", { count: dealLines.length }) : t("dialog.linesOtherCurrency", { currency: deal?.currency ?? "" })}
          </p>
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
          {t("dialog.cancel")}
        </Button>
        <Button onClick={handleSubmit} disabled={saving || !dealRead}>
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
