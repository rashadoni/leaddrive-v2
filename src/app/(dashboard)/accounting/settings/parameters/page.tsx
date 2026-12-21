"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { SettingsPage, SoonMark } from "@/components/erp/settings-page"
import { ACCOUNTING_PARAMETERS } from "@/lib/erp/settings-menu"

/** «Параметры учёта» (ERP card 008): shared by the whole tenant, without a history. */
export default function AccountingParametersPage() {
  const t = useTranslations("accountingSettings.parameters")
  return (
    <SettingsPage title={t("title")} description={t("text")}>
      <ul className="max-w-3xl divide-y rounded-xl border bg-card">
        {ACCOUNTING_PARAMETERS.map(({ id, href }) => (
          <li key={id} className="flex items-start gap-3 p-4 max-sm:flex-wrap" data-testid={`erp-parameter-${id}`}>
            <div className="min-w-0 flex-1 max-sm:basis-full">
              {href
                ? <Link href={href} className="font-semibold underline-offset-4 hover:underline">{t(`${id}.name` as never)}</Link>
                : <span className="font-semibold">{t(`${id}.name` as never)}</span>}
              <p className="mt-0.5 text-sm text-muted-foreground">{t(`${id}.text` as never)}</p>
            </div>
            {!href && <SoonMark />}
          </li>
        ))}
      </ul>
    </SettingsPage>
  )
}
