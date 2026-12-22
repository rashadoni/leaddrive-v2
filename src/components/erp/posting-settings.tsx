"use client"

/**
 * «Проведение документов» (ERP card 013, rules A-29, A-30). One switch is shown: stock is not written off below what
 * is there, off and closed until rule B-314 is seen. The program's two other switches of this form are not shown:
 * reports always read the postings in force, and the time of a document is set by the program.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import type { PostingSettings } from "@/lib/erp/warehouses"

export function PostingSettingsForm() {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const [settings, setSettings] = useState<PostingSettings | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    warehouseRequest<{ settings: PostingSettings }>("/posting-settings").then((answer) => setSettings(answer.settings), (error) => setFailed(problemText(error)))
  }, [problemText])
  return (
    <SettingsPage title={t("posting.title")} description={t("posting.subtitle")} back={{ href: "/accounting/settings", label: t("posting.back") }}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!settings ? (!failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>) : (
        <div className="max-w-3xl rounded-xl border bg-card p-4 md:p-6" data-testid="posting-form">
          <label className="flex items-start gap-3" data-setting="allowNegativeStock">
            <input type="checkbox" className="mt-1 size-4" checked={settings.allowNegativeStock} disabled={!settings.allowNegativeStockOpen} readOnly aria-describedby="negative-stock-why" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{t("posting.allowNegativeStock")}</span>
              <span id="negative-stock-why" className="mt-1 block text-xs text-muted-foreground">{settings.allowNegativeStock ? t("posting.negativeOn") : t("posting.negativeOff")}</span>
              {!settings.allowNegativeStockOpen && <span className="mt-1 block text-xs text-muted-foreground" data-testid="negative-stock-closed">{t("posting.closedUntilLook")}</span>}
            </span>
          </label>
        </div>
      )}
    </SettingsPage>
  )
}
