"use client"

/**
 * S6 CPQ — Quote create dialog.
 *
 * Asks who the quote is for and what it is called, and creates the draft. The lines are written on
 * the quote's own page, in blocks (src/components/cpq/quote-blocks-editor.tsx): the table this
 * window used to carry knew one price and one total, and a second line editor beside the real one
 * would have had to learn subscriptions, steps and «by agreement» all over again.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { DealCombobox, type DealOption } from "@/components/cpq/deal-combobox"
import { useCurrencyField } from "@/lib/use-org-default-currency"

interface QuoteCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (quoteId: string) => void
}

export function QuoteCreateDialog({ open, onOpenChange, onCreated }: QuoteCreateDialogProps) {
  const t = useTranslations("quotes")
  const [dealId, setDealId] = useState<string | null>(null)
  const [dealLabel, setDealLabel] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [quoteNumber, setQuoteNumber] = useState("")
  // A new quote starts in the organisation's currency.
  const { currency, setCurrency, resetCurrency } = useCurrencyField()
  const [validUntil, setValidUntil] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  function reset() {
    setDealId(null)
    setDealLabel("")
    setCustomerName("")
    setQuoteNumber("")
    resetCurrency()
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
      if (dealId) body.dealId = dealId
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
            <Label>{t("dialog.customer")}</Label>
            <DealCombobox
              value={dealLabel}
              placeholder={t("dialog.customerPlaceholder")}
              onSelect={(d: DealOption) => { setDealId(d.id); setDealLabel(d.company?.name ?? d.name) }}
              onClear={() => { setDealId(null); setDealLabel("") }}
            />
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
