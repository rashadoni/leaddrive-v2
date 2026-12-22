"use client"

/**
 * «Bu çeki qaytar» — a return by a receipt. The cashier picks what comes back (everything that is
 * left, by default) and writes the reason; the server counts the money by the receipt's own prices
 * and records a return receipt in the open shift of whoever takes it.
 */
import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { fromCents, lineCents, toCents } from "@/lib/pos/sale"
import type { ReceiptView } from "@/lib/pos/store"
import { posMoney, posQuantity } from "@/lib/pos/text"

export interface RefundDone {
  receipt: ReceiptView
  points: "taken_back" | "kept" | null
}

const REFUSALS: Record<string, string> = {
  REASON_REQUIRED: "reasonRequired",
  NOT_YOUR_SHIFT: "notYours",
  RETURN_MORE_THAN_SOLD: "moreThanSold",
  RETURN_EMPTY: "nothing",
  NO_OPEN_SHIFT: "noShift",
}

export function RefundDialog({ receipt, onClose, onDone }: { receipt: ReceiptView; onClose: () => void; onDone: (done: RefundDone) => void }) {
  const t = useTranslations("pos.refund")
  const locale = useLocale()
  /** One key per opened dialog: a second press, or a retry after a lost answer, is the same return. */
  const [requestKey] = useState(() => `r-${crypto.randomUUID()}`)
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(receipt.lines.map((line) => [line.productId, true])))
  const [reason, setReason] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const lines = receipt.lines.filter((line) => picked[line.productId])
  const everything = lines.length === receipt.lines.length
  const amount = useMemo(() => {
    // Everything that is left comes to what is left of the money, whatever earlier returns took.
    if (everything) return fromCents(toCents(receipt.total) - toCents(receipt.returned))
    return fromCents(lines.reduce((sum, line) => sum + lineCents(toCents(line.price), line.quantity), 0))
  }, [everything, lines, receipt.returned, receipt.total])

  const submit = async () => {
    if (busy) return
    if (reason.trim().length < 3) return setProblem(t("reasonRequired"))
    if (!lines.length) return setProblem(t("nothing"))
    setBusy(true)
    setProblem(null)
    try {
      const response = await fetch(`/api/v1/pos/sales/${receipt.id}/refund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Everything left is asked for by saying nothing: the server works out what is left of each line.
        body: JSON.stringify({ requestKey, reason: reason.trim(), ...(everything ? {} : { lines: lines.map((line) => ({ productId: line.productId, quantity: line.quantity })) }) }),
      })
      const json = await response.json().catch(() => null)
      if (response.ok && json?.success) return onDone({ receipt: json.data.receipt, points: json.data.points ?? null })
      setProblem(t(REFUSALS[json?.code as string] ?? "failed"))
    } catch {
      setProblem(t("failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogHeader>
        <DialogTitle>{t("title", { number: receipt.number })}</DialogTitle>
        <DialogDescription>{t("text")}</DialogDescription>
      </DialogHeader>
      <DialogContent>
        <div className="grid gap-4" data-testid="pos-refund">
          <div>
            <div className="mb-2 text-sm font-semibold">{t("lines")}</div>
            <div className="grid gap-1.5">
              {receipt.lines.map((line) => (
                <label key={line.productId} className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={!!picked[line.productId]}
                    onChange={(event) => { setPicked((current) => ({ ...current, [line.productId]: event.target.checked })); setProblem(null) }}
                    data-testid={`pos-refund-line-${line.productId}`}
                  />
                  <span className="min-w-0 flex-1 break-words">{line.name} × {posQuantity(line.quantity, locale)}</span>
                  <span className="whitespace-nowrap tabular-nums text-muted-foreground">{posMoney(line.total, receipt.currency, locale)}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="grid gap-1.5 text-sm">
            <span className="font-semibold">{t("reason")}</span>
            <textarea
              className="min-h-[72px] rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={reason}
              maxLength={300}
              placeholder={t("reasonPlaceholder")}
              aria-invalid={problem === t("reasonRequired")}
              onChange={(event) => { setReason(event.target.value); setProblem(null) }}
              data-testid="pos-refund-reason"
            />
          </label>
          {problem ? <p className="text-sm font-medium text-destructive" role="alert" data-testid="pos-refund-problem">{problem}</p> : null}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={() => void submit()} data-testid="pos-refund-confirm">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t("confirm", { amount: posMoney(amount, receipt.currency, locale) })}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
