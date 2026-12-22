"use client"

/**
 * «Параметры учёта → НДС → Способ расчёта НДС» (ERP card 014, rule N-09a): «Əlavə ƏDV» or «ƏDV cəmi», one for the
 * whole tenant, «НДС сверху» until someone changes it. A new document opens with it; a written one keeps its own.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { SettingsPage } from "@/components/erp/settings-page"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { PRICE_MODES, type PriceMode } from "@/lib/erp/document-math"
import { cn } from "@/lib/utils"

export function VatCalculationForm() {
  const t = useTranslations("erpDocuments")
  const tp = useTranslations("accountingSettings.parameters")
  const problemText = useErpProblem()
  const [state, setState] = useState<{ saved: PriceMode; chosen: PriceMode; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    erpRequest<{ vatCalculation: PriceMode; mayWrite: boolean }>("/parameters")
      .then((answer) => setState({ saved: answer.vatCalculation, chosen: answer.vatCalculation, mayWrite: answer.mayWrite }), (error) => setFailed(problemText(error)))
  }, [problemText])
  const save = async () => {
    if (!state) return
    setSaving(true)
    try {
      const answer = await erpRequest<{ vatCalculation: PriceMode }>("/parameters", { method: "PUT", body: { vatCalculation: state.chosen } })
      setState({ ...state, saved: answer.vatCalculation, chosen: answer.vatCalculation })
      setFailed("")
      toast.success(t("vatSetting.saved"))
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <SettingsPage title={t("vatSetting.title")} description={t("vatSetting.text")} back={{ href: "/accounting/settings/parameters", label: tp("title") }}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!state ? (!failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>) : (
        <div className="max-w-3xl space-y-4 rounded-xl border bg-card p-4 md:p-6" data-testid="vat-calculation">
          <fieldset>
            <legend className="text-sm font-semibold">{t("vatSetting.name")}</legend>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t("vatSetting.name")}>
              {PRICE_MODES.map((mode) => (
                <label key={mode} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", state.chosen === mode && "border-primary bg-primary/5 font-medium", state.mayWrite ? "cursor-pointer" : "opacity-70")}>
                  <input type="radio" name="vat-calculation" value={mode} checked={state.chosen === mode} disabled={!state.mayWrite} onChange={() => setState({ ...state, chosen: mode })} data-testid={`vat-calculation-${mode}`} />
                  {t(`prices.modes.${mode}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {state.mayWrite
            ? <Button onClick={() => void save()} disabled={saving || state.chosen === state.saved} data-testid="vat-calculation-save">{saving && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("vatSetting.save")}</Button>
            : <p className="text-xs text-muted-foreground">{t("vatSetting.readOnly")}</p>}
        </div>
      )}
    </SettingsPage>
  )
}
