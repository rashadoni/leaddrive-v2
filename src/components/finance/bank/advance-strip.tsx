"use client"

/**
 * On the card of an invoice or a bill: the other side has paid ahead (a part of an earlier transfer left as an advance on
 * «Bank»), and one press lets that money pay this document. Nothing leaves the bank and nothing comes: only what it was for.
 */
import { Check, Loader2, Wallet } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { cents } from "@/lib/finance/open-items"
import { useApplyAdvance } from "@/lib/finance/hooks"
import type { AdvanceSeen } from "@/lib/finance/types"
import { useBankWords } from "./kit"

export function AdvanceStrip({ advance, kind, id, owed, draft = false, canUse, onUsed }: {
  advance: AdvanceSeen
  kind: "invoice" | "bill"
  id: string
  owed: number
  /** Not sent yet: nothing is paid on it, so the advance only says it is there. */
  draft?: boolean
  canUse: boolean
  onUsed: () => void
}) {
  const words = useBankWords()
  const { t, money, day } = words
  const apply = useApplyAdvance()
  const sum = Math.min(advance.total, owed)
  const left = cents(owed - sum)
  const stays = cents(advance.total - sum)
  const use = () => apply.mutate({ kind, id }, {
    onSuccess: (answer) => { toast.success(t("advance.used", { sum: money(answer.used, answer.currency) })); onUsed() },
    onError: (error) => { toast.error(words.refusal(error)); onUsed() },
  })
  return (
    <section data-testid="advance-strip" className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[22px] border border-orange-200 bg-orange-50 px-4 py-4 @[760px]:px-5 dark:border-orange-500/40 dark:bg-orange-500/15">
      <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card text-[#a53a06] shadow-sm dark:text-orange-300"><Wallet className="h-5 w-5" /></span>
      <div className="min-w-[200px] flex-1">
        <b className="block text-[17px] font-semibold leading-snug">{t(kind === "invoice" ? "advance.has" : "advance.weHave", { sum: money(advance.total, advance.currency) })}</b>
        <span className="block text-[14.5px] leading-relaxed text-muted-foreground">
          {advance.parts.length === 1 ? t(kind === "invoice" ? "advance.came" : "advance.went", { day: day(advance.parts[0].on) }) : t("advance.several", { count: advance.parts.length })}{" "}
          {draft ? t("advance.draft") : left > 0 ? t("advance.owedAfter", { left: money(left, advance.currency) }) : stays > 0 ? t("advance.stays", { left: money(stays, advance.currency) }) : t("advance.closes")}
        </span>
      </div>
      {canUse && !draft && <Button className="h-11 !rounded-xl text-[15px] max-[480px]:w-full" disabled={apply.isPending} data-testid="advance-use" onClick={use}>{apply.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("advance.use", { sum: money(sum, advance.currency) })}</Button>}
    </section>
  )
}
