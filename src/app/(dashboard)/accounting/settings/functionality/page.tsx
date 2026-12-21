"use client"

import { useTranslations } from "next-intl"
import { Check, Minus } from "lucide-react"
import { SettingsPage } from "@/components/erp/settings-page"
import { FUNCTIONALITY } from "@/lib/erp/functionality"

/** Which parts of the books work (ERP card 008). Read-only in the first version. */
export default function FunctionalityPage() {
  const t = useTranslations("accountingSettings.functionality")
  return (
    <SettingsPage title={t("title")} description={t("text")}>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {FUNCTIONALITY.map((area) => (
          <section key={area.id} aria-labelledby={`erp-area-${area.id}`} className="rounded-xl border bg-card p-4 md:p-5">
            <h2 id={`erp-area-${area.id}`} className="font-semibold">{t(`areas.${area.id}` as never)}</h2>
            <ul className="mt-3 divide-y">
              {area.on.map((id) => (
                <li key={id} className="flex items-center gap-x-3 gap-y-0.5 py-2.5 max-sm:flex-wrap" data-functionality={id} data-state="on">
                  <Check className="size-4 shrink-0 text-emerald-600" aria-hidden />
                  <span className="min-w-0 flex-1 text-sm font-medium">{t(`on.${id}` as never)}</span>
                  <span className="whitespace-nowrap text-xs font-medium text-emerald-700 max-sm:w-full max-sm:pl-7 dark:text-emerald-400">{t("isOn")}</span>
                </li>
              ))}
              {area.later.map((id) => (
                <li key={id} className="flex items-center gap-x-3 gap-y-0.5 py-2.5 text-muted-foreground max-sm:flex-wrap" data-functionality={id} data-state="later">
                  <Minus className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 text-sm">{t(`later.${id}` as never)}</span>
                  <span className="whitespace-nowrap text-xs max-sm:w-full max-sm:pl-7">{t("notYet")}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </SettingsPage>
  )
}
