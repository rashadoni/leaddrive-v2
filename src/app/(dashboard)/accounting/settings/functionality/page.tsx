"use client"

import { useTranslations } from "next-intl"
import { Minus } from "lucide-react"
import { SettingsPage } from "@/components/erp/settings-page"
import { BLOCK, fillRow, Tag, Tile } from "@/components/erp/work-parts"
import { FUNCTIONALITY } from "@/lib/erp/functionality"

/** Which parts of the books work (ERP card 008, rule A-08): each opens its page; what is not there is named under them. Read-only. */
export default function FunctionalityPage() {
  const t = useTranslations("accountingSettings.functionality")
  return (
    <SettingsPage title={t("title")} description={t("text")}>
      <div className="@container space-y-4">
        {FUNCTIONALITY.map((area) => (
          <section key={area.id} aria-labelledby={`erp-area-${area.id}`} className={BLOCK}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 id={`erp-area-${area.id}`} className="text-lg font-bold leading-tight">{t(`areas.${area.id}` as never)}</h2><Tag tone="good">{t("isOn")}: {area.on.length}</Tag></div>
            <ul className="grid gap-2.5 @[34rem]:grid-cols-2 @[64rem]:grid-cols-4">
              {area.on.map((part, index) => <li key={part.id} className={fillRow(index, area.on.length)} data-functionality={part.id} data-state="on"><Tile picture={part.picture} name={t(`on.${part.id}` as never)} href={part.href} /></li>)}
            </ul>
            <p className="mb-2 mt-4 text-sm font-semibold text-muted-foreground">{t("notYet")}</p>
            <ul className="grid gap-x-6 gap-y-1.5 text-sm text-muted-foreground @[40rem]:grid-cols-2 @[72rem]:grid-cols-3">
              {area.later.map((id) => <li key={id} className="flex items-start gap-2 leading-snug" data-functionality={id} data-state="later"><Minus className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="min-w-0">{t(`later.${id}` as never)}</span></li>)}
            </ul>
          </section>
        ))}
      </div>
    </SettingsPage>
  )
}
