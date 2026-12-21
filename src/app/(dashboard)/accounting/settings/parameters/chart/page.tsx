"use client"

import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { SettingsPage } from "@/components/erp/settings-page"

/** «Настройка плана счетов» (ERP card 009): what the accounts are analysed by. Shown, not changed, in the first version. */
export default function ChartSetupPage() {
  const t = useTranslations("erpChart.setup")
  const tp = useTranslations("accountingSettings.parameters")
  return (
    <SettingsPage title={t("title")} description={t("text")} back={{ href: "/accounting/settings/parameters", label: tp("title") }}>
      <dl className="max-w-4xl divide-y rounded-xl border bg-card">
        <div className="grid gap-1 p-4 md:grid-cols-[18rem_1fr] md:gap-6 md:p-5" data-testid="erp-chart-setup-vat">
          <dt className="font-semibold">{t("vat.name")}</dt><dd className="text-sm leading-6">{t("vat.value")}</dd>
        </div>
        <div className="grid gap-1 p-4 md:grid-cols-[18rem_1fr] md:gap-6 md:p-5" data-testid="erp-chart-setup-stock">
          <dt className="font-semibold">{t("stock.name")}</dt>
          <dd className="space-y-3 text-sm leading-6">
            <p>{t("stock.value")}</p>
            <ul className="space-y-2">
              <li className="flex items-start gap-2.5"><Check className="mt-1 size-4 shrink-0 text-emerald-600" aria-hidden />{t("stock.items")}</li>
              <li><label className="flex items-start gap-2.5"><input type="checkbox" checked disabled readOnly className="mt-1 size-4 shrink-0" data-testid="erp-stock-batches" />{t("stock.batches")}</label></li>
              <li>
                <label className="flex items-start gap-2.5"><input type="checkbox" checked={false} disabled readOnly className="mt-1 size-4 shrink-0" data-testid="erp-stock-warehouses" />{t("stock.warehouses")}</label>
                {/* The list opens only with the box on, and the first version does not turn it on. */}
                <select disabled aria-label={t("stock.warehouses")} className="ml-6 mt-1.5 h-9 max-w-full rounded-lg border border-input bg-muted px-3 text-sm text-muted-foreground" data-testid="erp-stock-warehouses-by">
                  <option>{t("stock.byQuantity")}</option>
                  <option>{t("stock.byQuantityAndAmount")}</option>
                </select>
              </li>
            </ul>
          </dd>
        </div>
        <div className="grid gap-1 p-4 md:grid-cols-[18rem_1fr] md:gap-6 md:p-5" data-testid="erp-chart-setup-money">
          <dt className="font-semibold">{t("money.name")}</dt><dd className="text-sm leading-6">{t("money.value")}</dd>
        </div>
      </dl>
    </SettingsPage>
  )
}
