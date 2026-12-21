"use client"

/**
 * The payment schedule of a price protocol (owner 2026-12-02, mock «Договор после подписи», screen
 * «Протокол и оплаты»; rules — src/lib/clm/payment-schedule.ts):
 *
 *   ScheduleEditor        — on a draft: the shares of the one-time part (%, when) and the monthly
 *                           invoice's day and days to pay. Goes into the protocol's signed text.
 *   PaymentSchedulePanel  — on a signed protocol: each share's sum and where it stands, with the
 *                           button that makes its invoice, and when the next monthly one is made.
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Plus, Repeat, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { moneyText } from "@/lib/clm/contract-documents"
import {
  MAX_BILLING_DAY,
  MAX_PAYMENT_DAYS,
  MAX_STAGES,
  STAGE_TRIGGERS,
  azOrdinal,
  nextBillingDate,
  stageAmounts,
  type StageState,
  type StageTrigger,
  type Totals,
} from "@/lib/clm/payment-schedule"

type Translate = (key: string, values?: Record<string, string | number>) => string

export interface EditStage {
  key: string
  percent: string
  trigger: StageTrigger
  eventText: string
}

let stageSeq = 0
export const newStageKey = () => `s${++stageSeq}`

const percentOf = (s: string) => {
  const n = Number(s.replace(",", "."))
  return Number.isFinite(n) ? n : NaN
}

export function stagesSum(stages: EditStage[]): number {
  return Math.round(stages.reduce((sum, s) => sum + (Number.isFinite(percentOf(s.percent)) ? percentOf(s.percent) : 0), 0) * 100) / 100
}

export function ScheduleEditor({
  editable,
  stages,
  onStages,
  oneTime,
  currency,
  hasMonthly,
  billingDay,
  onBillingDay,
  paymentDays,
  onPaymentDays,
  daysProblem = null,
}: {
  editable: boolean
  stages: EditStage[]
  onStages: (next: EditStage[]) => void
  oneTime: Totals
  currency: string
  hasMonthly: boolean
  billingDay: number | null
  onBillingDay: (day: number | null) => void
  paymentDays: string
  onPaymentDays: (value: string) => void
  /** What is wrong with the payment term, said under it (the page decides when to say it). */
  daysProblem?: string | null
}) {
  const t = useTranslations("contractSchedule") as unknown as Translate
  const on = stages.length > 0
  const percents = stages.map((s) => percentOf(s.percent))
  const amounts = percents.every((p) => Number.isFinite(p)) ? stageAmounts(oneTime, percents) : null
  const sum = stagesSum(stages)
  const change = (key: string, patch: Partial<EditStage>) => onStages(stages.map((s) => (s.key === key ? { ...s, ...patch } : s)))

  return (
    <div className="space-y-4" data-testid="schedule-editor">
      <div className="space-y-2 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">{t("scheduleTitle")}</div>
            <p className="text-xs text-muted-foreground">{t("scheduleHint")}</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={on}
              disabled={!editable}
              data-testid="schedule-toggle"
              onChange={(e) => onStages(e.target.checked ? [{ key: newStageKey(), percent: "100", trigger: "signed", eventText: "" }] : [])}
            />
            {t("scheduleToggle")}
          </label>
        </div>
        {on && (
          <div className="space-y-2">
            {stages.map((stage, index) => (
              <div key={stage.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-end gap-2 max-sm:grid-cols-[5.5rem_minmax(0,1fr)]" data-testid={`stage-${index}`}>
                <div>
                  <span className="mb-1 block text-xs text-muted-foreground">{t("stagePercent")}</span>
                  <Input aria-label={t("stagePercent")} inputMode="decimal" className="text-right" value={stage.percent} disabled={!editable} onChange={(e) => change(stage.key, { percent: e.target.value })} />
                </div>
                <div className="min-w-0">
                  <span className="mb-1 block text-xs text-muted-foreground">{t("stageWhen")}</span>
                  <Select aria-label={t("stageWhen")} value={stage.trigger} disabled={!editable} onChange={(e) => change(stage.key, { trigger: e.target.value as StageTrigger })}>
                    {STAGE_TRIGGERS.map((trigger) => (
                      <option key={trigger} value={trigger}>{t(`trigger_${trigger}`)}</option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-2 max-sm:col-span-2 max-sm:justify-between">
                  <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">
                    {amounts ? `${moneyText(amounts[index].totalAmount)} ${currency}` : "—"}
                  </span>
                  {editable && (
                    <Hint text={t("removeStage")}>
                      <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("removeStage")} onClick={() => onStages(stages.filter((s) => s.key !== stage.key))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </Hint>
                  )}
                </div>
                {stage.trigger === "event" && (
                  <div className="col-span-full">
                    <Input aria-label={t("stageEvent")} placeholder={t("stageEventPlaceholder")} value={stage.eventText} disabled={!editable} onChange={(e) => change(stage.key, { eventText: e.target.value })} />
                  </div>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {editable && stages.length < MAX_STAGES ? (
                <Button variant="outline" size="sm" onClick={() => onStages([...stages, { key: newStageKey(), percent: String(Math.max(0, Math.round((100 - sum) * 100) / 100)), trigger: "event", eventText: "" }])} data-testid="add-stage">
                  <Plus className="mr-1 h-4 w-4" /> {t("addStage")}
                </Button>
              ) : <span />}
              <span className={cn("text-sm tabular-nums", Math.abs(sum - 100) < 0.005 ? "text-muted-foreground" : "font-semibold text-destructive")} data-testid="stages-sum">
                {t("stagesSum", { sum })}
              </span>
            </div>
          </div>
        )}
      </div>

      {hasMonthly && (
        <div className="space-y-2 rounded-lg border p-3" data-testid="monthly-editor">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold">{t("monthlyTitle")}</div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={billingDay !== null} disabled={!editable} data-testid="monthly-toggle" onChange={(e) => onBillingDay(e.target.checked ? 1 : null)} />
              {t("monthlyAuto")}
            </label>
          </div>
          {billingDay !== null && (
            <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
              <div>
                <span className="mb-1 block text-xs text-muted-foreground">{t("monthlyDay")}</span>
                <Select aria-label={t("monthlyDay")} value={String(billingDay)} disabled={!editable} onChange={(e) => onBillingDay(Number(e.target.value))}>
                  {Array.from({ length: MAX_BILLING_DAY }, (_, i) => i + 1).map((day) => (
                    <option key={day} value={day}>{day}</option>
                  ))}
                </Select>
              </div>
              <div>
                <span className="mb-1 block text-xs text-muted-foreground">{t("monthlyPayDays")}</span>
                <Input
                  id="schedule-payment-days"
                  aria-label={t("monthlyPayDays")}
                  inputMode="numeric"
                  value={paymentDays}
                  disabled={!editable}
                  aria-invalid={Boolean(daysProblem)}
                  className={daysProblem ? PROBLEM_FIELD : undefined}
                  onChange={(e) => onPaymentDays(e.target.value)}
                />
                {daysProblem && <FieldProblem text={daysProblem} testId="schedule-payment-days-problem" />}
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{billingDay !== null ? t("monthlyDraftNote") : t("monthlyManual")}</p>
        </div>
      )}
    </div>
  )
}

/** A payment-days field as the server takes it: whole days 0–90, else null. */
export function paymentDaysValue(value: string): number | null {
  const n = Number(value.trim())
  return Number.isInteger(n) && n >= 0 && n <= MAX_PAYMENT_DAYS ? n : null
}

export interface ScheduleView {
  sections: { one_time: Totals; monthly: Totals }
  billingDay: number | null
  paymentDays: number
  billedMonth: string | null
  /** May the viewer invoice a share: read by the server from their role. */
  canInvoice?: boolean
  stages: Array<{
    id: string
    percent: number
    trigger: StageTrigger
    eventText: string | null
    eventAt: string | null
    amount: Totals
    state: StageState
    invoice: { id: string; invoiceNumber: string; status: string } | null
  }>
}

const STATE_TONE: Partial<Record<StageState, string>> = {
  paid: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  invoiced: "bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
}

export function PaymentSchedulePanel({
  contractId,
  docId,
  schedule,
  currency,
  canInvoice,
  onChanged,
}: {
  contractId: string
  docId: string
  schedule: ScheduleView
  currency: string
  canInvoice: boolean
  onChanged: () => void
}) {
  const t = useTranslations("contractSchedule") as unknown as Translate
  const locale = useLocale()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const monthly = schedule.sections.monthly.totalAmount > 0

  if (schedule.stages.length === 0 && !monthly) return null

  const invoice = async (stageId: string) => {
    setBusy(stageId)
    setMessage(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}/stages/${encodeURIComponent(stageId)}/invoice`, { method: "POST" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        const code = String(json?.code ?? "")
        const known = ["PROTOCOL_NOT_SIGNED", "STAGE_INVOICED", "NEEDS_ACT", "CONTRACT_NOT_IN_FORCE", "INVOICES_WRITE_DENIED"]
        setMessage({ tone: "error", text: t(known.includes(code) ? `err_${code}` : "err_generic") })
        if (code === "STAGE_INVOICED") onChanged()
        return
      }
      setMessage({ tone: "ok", text: t("made", { number: json.data.invoice.invoiceNumber }) })
      onChanged()
    } catch {
      setMessage({ tone: "error", text: t("err_generic") })
    } finally {
      setBusy(null)
    }
  }

  const next = schedule.billingDay ? nextBillingDate(new Date(), schedule.billingDay, schedule.billedMonth) : null
  const day = (date: Date) => formatDate(date.toISOString(), locale, { day: "2-digit", month: "2-digit", year: "numeric" })

  return (
    <section className="space-y-2 rounded-xl border bg-card p-4" data-testid="payment-schedule">
      <div>
        <h2 className="text-base font-semibold">{t("panelTitle")}</h2>
        <p className="text-xs text-muted-foreground">{t("panelHint")}</p>
      </div>
      <div>
        {schedule.stages.map((stage) => {
          const ready = stage.state === "ready" || stage.state === "event"
          return (
            <div key={stage.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 max-sm:grid-cols-[3rem_minmax(0,1fr)]" data-testid={`stage-row-${stage.id}`} data-state={stage.state}>
              <div className="text-lg font-bold tabular-nums">{`${stage.percent} %`}</div>
              <div className="min-w-0">
                <div className="font-semibold tabular-nums">{`${moneyText(stage.amount.totalAmount)} ${currency}`}</div>
                <div className="text-xs text-muted-foreground">
                  {stage.trigger === "event" ? `${t("trigger_event")}: ${stage.eventText ?? ""}` : t(`trigger_${stage.trigger}`)}
                  {stage.invoice && (
                    <>
                      {" · "}
                      <Link href={`/invoices/${stage.invoice.id}`} className="font-medium text-foreground underline">{t("invoiceLink", { number: stage.invoice.invoiceNumber })}</Link>
                    </>
                  )}
                </div>
              </div>
              <div className="max-sm:col-start-2 max-sm:justify-self-start">
                {ready && canInvoice ? (
                  <Button size="sm" variant={stage.state === "ready" ? "default" : "outline"} disabled={busy !== null} onClick={() => void invoice(stage.id)} data-testid={`stage-invoice-${stage.id}`}>
                    {busy === stage.id && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {stage.state === "event" ? t("invoiceEvent") : t("invoiceShare")}
                  </Button>
                ) : (
                  <span className={cn("rounded-md px-1.5 py-px text-xs font-semibold", STATE_TONE[stage.state] ?? "bg-muted text-muted-foreground")}>
                    {t(`state_${stage.state}`)}
                  </span>
                )}
              </div>
            </div>
          )
        })}
        {monthly && (
          <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-3 border-t py-2.5 first:border-t-0 max-sm:grid-cols-[3rem_minmax(0,1fr)]" data-testid="monthly-row">
            <Repeat className="h-5 w-5 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <div className="font-semibold tabular-nums">{t("monthlyRow", { amount: `${moneyText(schedule.sections.monthly.totalAmount)} ${currency}` })}</div>
              <div className="text-xs text-muted-foreground">
                {schedule.billingDay && next
                  ? t("monthlyRowDetail", { day: locale === "az" ? azOrdinal(schedule.billingDay) : schedule.billingDay, next: day(next), days: schedule.paymentDays })
                  : t("monthlyManual")}
              </div>
            </div>
          </div>
        )}
      </div>
      {message && <p className={cn("text-sm", message.tone === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive")} data-testid="schedule-message">{message.text}</p>}
    </section>
  )
}
