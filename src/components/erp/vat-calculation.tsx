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
import { BLOCK } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, PRICE_MODES, type PriceMode } from "@/lib/erp/document-math"
import { cn } from "@/lib/utils"

export function VatCalculationForm() {
  const t = useTranslations("erpDocuments")
  const tp = useTranslations("accountingSettings.parameters")
  const said = useTranslations("erpWork.settings.vatMode")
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
        <div className={cn(BLOCK, "@container space-y-4")} data-testid="vat-calculation">
          <h2 className="text-xl font-extrabold leading-tight">{said("ask")}</h2>
          <fieldset>
            <legend className="text-sm font-semibold text-muted-foreground">{t("vatSetting.name")}</legend>
            <div className="mt-3 grid gap-3 @[36rem]:grid-cols-2" role="radiogroup" aria-label={t("vatSetting.name")}>
              {PRICE_MODES.map((mode) => (
                <label key={mode} className={cn("flex flex-col gap-3 rounded-2xl border-2 p-4 transition-colors focus-within:ring-2 focus-within:ring-ring", state.chosen === mode ? "border-primary bg-primary/8" : "border-transparent bg-muted/60", state.mayWrite ? "cursor-pointer" : "opacity-80", state.mayWrite && state.chosen !== mode && "hover:border-border hover:bg-card")}>
                  <span className="flex items-start gap-3 text-lg font-bold leading-snug">
                    <input type="radio" name="vat-calculation" value={mode} checked={state.chosen === mode} disabled={!state.mayWrite} onChange={() => setState({ ...state, chosen: mode })} data-testid={`vat-calculation-${mode}`} className="mt-1 size-5 shrink-0 accent-primary focus-visible:outline-none" />
                    <span className="min-w-0">{said(mode)}</span>
                  </span>
                  {/* What of 100 written as the price is the goods and what the tax. */}
                  <span className="flex h-11 w-full gap-1 text-sm font-bold tabular-nums" aria-hidden>
                    <span className="grid grow-[7] place-items-center rounded-lg bg-emerald-600 px-2 text-white">{said("goods", { sum: mode === "on_top" ? "100" : formatFigure("84.75", 2) })}</span>
                    <span className="grid grow-[3] place-items-center rounded-lg bg-primary px-2 text-primary-foreground">{said("tax", { sum: mode === "on_top" ? "18" : formatFigure("15.25", 2) })}</span>
                  </span>
                  <span className="text-sm leading-snug text-muted-foreground"><b className="font-semibold text-foreground">{t(`prices.modes.${mode}`)}.</b> {said(mode === "on_top" ? "onTopText" : "inSumText")}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {state.mayWrite
            ? <Button className="min-h-11 px-6" onClick={() => void save()} disabled={saving || state.chosen === state.saved} data-testid="vat-calculation-save">{saving && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("vatSetting.save")}</Button>
            : <p className="text-sm text-muted-foreground">{t("vatSetting.readOnly")}</p>}
        </div>
      )}
    </SettingsPage>
  )
}
