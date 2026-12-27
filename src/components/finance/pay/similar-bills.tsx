"use client"

/** The purchase of an e-qaimə may be in the list already, written by hand: the person says whether it is that one. */
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { usePayWords } from "./kit"

export interface SimilarBill { id: string; number: string; title: string; day: string }

export function SimilarBills({ bills, onSame, onAnother, onClose }: { bills: SimilarBill[]; onSame: (bill: SimilarBill) => Promise<void>; onAnother: () => void; onClose: () => void }) {
  const { t, day } = usePayWords()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-lg">
      <DialogHeader><DialogTitle>{t("similar.title")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="grid gap-3" data-testid="similar-bills">
          <p className="text-left text-sm text-muted-foreground">{t("similar.text")}</p>
          {bills.map((bill) => (
            <div key={bill.id} className="flex flex-wrap items-center gap-3 rounded-2xl border px-3.5 py-3">
              <p className="min-w-0 flex-1"><b className="block font-semibold [overflow-wrap:anywhere]">{bill.title}</b><span className="text-sm text-muted-foreground">{bill.number}, {day(bill.day.slice(0, 10))}</span></p>
              <Button variant="outline" className="h-10 !rounded-xl" data-testid="similar-same" onClick={() => void onSame(bill)}>{t("similar.same")}</Button>
            </div>
          ))}
        </div>
      </DialogContent>
      <DialogFooter><Button variant="ghost" onClick={onClose}>{t("close")}</Button><Button data-testid="similar-another" onClick={onAnother}>{t("similar.another")}</Button></DialogFooter>
    </Dialog>
  )
}
