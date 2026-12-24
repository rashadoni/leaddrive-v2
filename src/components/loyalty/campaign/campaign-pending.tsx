"use client"

/**
 * A change of a running campaign's rules, waiting for a second person. It stands at the top of the campaign on every
 * tab: until it is approved shoppers live by the old rules, and whoever changed them takes the new ones for working.
 */
import { useTranslations } from "next-intl"
import { ArrowRight, CheckCircle2, Hourglass } from "lucide-react"
import { IconTile } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import type { RulesChange } from "@/lib/loyalty/campaign/rules"
import { useChangeValue } from "./campaign-overview"
import { momentText } from "./campaign-parts"

function useRow() {
  const t = useTranslations("slice2.loyaltyCampaigns.pending")
  const show = useChangeValue()
  return (change: RulesChange): { label: string; now: string; after: string } => {
    const name = change.name ?? ""
    switch (change.what) {
      case "product_added":
        return { label: t("rows.product"), now: "—", after: name }
      case "product_removed":
        return { label: t("rows.product"), now: name, after: "—" }
      case "product_changed":
        return { label: t("rows.product"), now: t("oldNames"), after: t("newNames", { name }) }
      case "prize_added":
        return { label: t("rows.prize"), now: "—", after: t("prizeAdded", { name, count: Number(change.to ?? 0) }) }
      case "prize_removed":
        return { label: t("rows.prize"), now: name, after: "—" }
      case "prize_name":
        return { label: t("rows.prize_name"), now: name, after: show(change, "to") }
      default:
        return { label: t(`rows.${change.what}`, { name }), now: show(change, "from"), after: show(change, "to") }
    }
  }
}

export function CampaignPending({ state, busy, onAct }: { state: CampaignState; busy: boolean; onAct: (action: "approve_change" | "withdraw_change") => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns.pending")
  const row = useRow()
  const { pending } = state
  if (!pending) return null
  return (
    <section className="mb-5 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-50 sm:p-6" role="status" data-testid="campaign-pending">
      <div className="flex items-start gap-4">
        <IconTile icon={Hourglass} tint="amber" size="lg" className="max-sm:h-11 max-sm:w-11" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold leading-tight tracking-tight sm:text-2xl">{t("title")}</h2>
          <p className="mt-1.5 max-w-prose text-base leading-6">{t("text")} {pending.mine ? t("own") : t("others")}</p>
        </div>
      </div>

      <table className="mt-5 block w-full overflow-hidden rounded-xl border border-amber-300 bg-card text-left text-foreground dark:border-amber-800 sm:table sm:border-separate sm:border-spacing-0">
        <thead className="max-sm:sr-only">
          <tr className="text-sm">
            <th scope="col" className="w-2/5 px-5 py-3 font-normal"><span className="sr-only">{t("what")}</span></th>
            <th scope="col" className="px-5 py-3 font-semibold text-emerald-800 dark:text-emerald-200"><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" aria-hidden /> {t("now")}</span></th>
            <th scope="col" className="px-5 py-3 font-semibold text-amber-900 dark:text-amber-200"><span className="inline-flex items-center gap-1.5"><Hourglass className="h-4 w-4" aria-hidden /> {t("after")}</span></th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {pending.changes.map((change, index) => {
            const { label, now, after } = row(change)
            return (
              <tr key={`${change.what}-${change.name ?? ""}-${index}`} className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:border-border max-sm:px-4 max-sm:py-3 max-sm:[&:not(:first-child)]:border-t" data-testid="pending-row">
                <th scope="row" className="min-w-0 break-words text-sm font-normal text-muted-foreground max-sm:col-span-2 max-sm:mb-1.5 sm:border-t sm:border-border sm:px-5 sm:py-3.5">{label}</th>
                <td className="min-w-0 break-words text-lg font-bold tabular-nums sm:border-t sm:border-border sm:px-5 sm:py-3.5">
                  <span className="block text-xs font-semibold text-emerald-800 dark:text-emerald-200 sm:hidden">{t("now")}</span>{now}
                </td>
                <td className="min-w-0 break-words text-lg tabular-nums text-muted-foreground sm:border-t sm:border-border sm:px-5 sm:py-3.5">
                  <span className="block text-xs font-semibold text-amber-900 dark:text-amber-200 sm:hidden">{t("after")}</span>
                  <span className="inline-flex items-center gap-2"><ArrowRight className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden />{after}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">{t("by", { name: pending.byName, at: momentText(pending.at) })}</p>
        {state.mayManage && (
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col">
            <Button variant="outline" onClick={() => onAct("withdraw_change")} aria-disabled={busy} data-testid="campaign-withdraw-change">{t("withdraw")}</Button>
            {!pending.mine && <Button onClick={() => onAct("approve_change")} aria-disabled={busy} data-testid="campaign-approve-change">{t("approve")}</Button>}
          </div>
        )}
      </div>
    </section>
  )
}
