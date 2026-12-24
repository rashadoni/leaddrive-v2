"use client"

/**
 * «Haradan başlayaq?» on the panel of a warehouse where nothing has moved yet (owner 2026-12-24): what is said once before the
 * work begins, in its order. A step is done when the thing is there, wherever it was made; the card leaves with the first
 * posted document that is not the opening stock. The opening stock may be passed over: shelves may be empty on the first day.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { Block, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { WarehouseStart } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const STEPS = [
  ["organization", "organization", "/accounting/settings/organizations"], ["goods", "stock", "/warehouse/file-load"],
  ["opening", "opening", "/warehouse/opening-stock"], ["first", "receive", "/warehouse/receipts/new"],
] as const

export function FirstSteps({ start }: { start: WarehouseStart }) {
  const t = useTranslations("erpWork.start")
  const done = { organization: start.organization, goods: start.goods > 0, opening: start.opening, first: false }
  const now = !done.organization ? "organization" : !done.goods ? "goods" : !done.opening ? "opening" : "first"
  return (
    <Block title={t("title")} side={<span className="text-sm text-muted-foreground">{t("text")}</span>} className="@container" testId="first-steps">
      <ol className="grid gap-2.5 @[34rem]:grid-cols-2 @[62rem]:grid-cols-4">
        {STEPS.map(([step, picture, href], index) => (
          <li key={step} className={cn("flex flex-col gap-3 rounded-2xl border-2 p-3.5", step === now ? "border-primary bg-card" : "border-transparent bg-muted/60")} data-testid={`start-${step}`} data-done={done[step]}>
            <span className="flex items-start justify-between gap-2"><Picture name={picture} />
              {done[step] ? <span className="grid size-7 place-items-center rounded-full bg-emerald-600/12 text-emerald-700 dark:text-emerald-300"><Check className="size-4" aria-label={t("done")} /></span> : <span className="grid size-7 place-items-center rounded-full bg-muted text-sm font-bold text-muted-foreground" aria-hidden>{index + 1}</span>}</span>
            <span><b className="block leading-snug">{t(`${step}.name`)}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{done[step] && step === "goods" ? t("goods.there", { count: start.goods }) : t(`${step}.text`)}</span></span>
            {!done[step] && <Button asChild variant={step === now ? "default" : "outline"} className="mt-auto min-h-10 w-full"><Link href={href}>{t(`${step}.do`)}</Link></Button>}
          </li>
        ))}
      </ol>
    </Block>
  )
}
