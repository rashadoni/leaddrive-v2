"use client"

/**
 * A campaign that is over says so first: the day it stopped, in place of the
 * planned dates. It was missed as a grey mark beside dates that ran a month
 * further, above a QR still offered for printing.
 */
import { useTranslations } from "next-intl"
import { Copy, ExternalLink, Flag, Gift, QrCode } from "lucide-react"
import { IconTile } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import type { CampaignEnd, CampaignState } from "@/lib/loyalty/campaign/admin"
import { dayText, useCopy } from "./campaign-parts"

export function EndedRow({ ended }: { ended: CampaignEnd }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  return (
    <span className="flex w-full items-center gap-2.5 rounded-xl bg-muted px-4 py-3 text-base font-semibold" data-testid="campaign-row-ended">
      <Flag className="h-5 w-5 shrink-0" aria-hidden />{ended.on ? t("ended.row", { day: dayText(ended.on) }) : t("status.over")}
    </span>
  )
}

export function CampaignEnded({ state, ended }: { state: CampaignState; ended: CampaignEnd }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const { copied, copy } = useCopy(state.url)
  const waiting = state.figures.won - state.figures.handed
  const planned = dayText(state.rules.endsOn)
  return (
    <section className="mb-5 rounded-2xl border-2 border-stone-400 bg-stone-100 p-4 text-stone-900 dark:border-stone-600 dark:bg-stone-800/60 dark:text-stone-50 sm:p-6" role="status" data-testid="campaign-ended">
      <div className="flex items-start gap-4">
        <IconTile icon={Flag} tint="stone" size="lg" className="max-sm:h-11 max-sm:w-11" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold leading-tight tracking-tight sm:text-2xl">{ended.on ? t("ended.title", { day: dayText(ended.on) }) : t("ended.titleNoDay")}</h2>
          {ended.early && <p className="mt-1.5 max-w-prose text-base leading-6" data-testid="campaign-ended-early">{ended.by ? t("ended.earlyBy", { name: ended.by, day: planned }) : t("ended.early", { day: planned })}</p>}
          <p className="mt-3 flex max-w-prose items-start gap-2.5 text-base leading-6"><QrCode className="mt-0.5 h-5 w-5 shrink-0" aria-hidden /> {t("ended.qr")}</p>
          {waiting > 0 && state.url && (
            <div data-testid="campaign-ended-prizes">
              <p className="mt-3 flex max-w-prose items-start gap-2.5 text-base leading-6"><Gift className="mt-0.5 h-5 w-5 shrink-0" aria-hidden /> <span>{t("ended.prizes", { count: waiting, day: dayText(state.rules.collectUntil) })}</span></p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="outline" asChild><a href={state.url} target="_blank" rel="noopener noreferrer"><ExternalLink /> {t("ended.open")}</a></Button>
                <Button variant="outline" onClick={copy}><Copy /> {copied === "yes" ? t("qr.copied") : t("qr.copy")}</Button>
              </div>
              {copied === "no" && <p className="mt-2 text-sm" role="alert">{t("qr.copyFailed")} <span className="select-all break-all font-mono text-xs">{state.url}</span></p>}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
