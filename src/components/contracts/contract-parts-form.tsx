"use client"

/**
 * A contract in two parts on the «Şərtlər» step of «Новый договор» (owner 2026-12-08, mock «Договор из разовой и
 * ежемесячной части» — «Давай»): what is paid once, what every month, each with its lines and its own discount; the
 * VAT; how the one-time part is paid; on which day the monthly invoice is made. The contract's amount is counted here
 * as it is typed — the same functions the server counts and saves with (src/lib/clm/contract-parts.ts) — and the
 * lines become Əlavə №1 in sections when the contract is made: they are typed once.
 */
import { useMemo } from "react"
import { useTranslations } from "next-intl"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { moneyText, totalRows } from "@/lib/clm/contract-documents"
import { DEFAULT_PAYMENT_DAYS, MAX_BILLING_DAY, MAX_STAGES, type StageTrigger } from "@/lib/clm/payment-schedule"
import { contractPartsFigures, defaultBillingDay, partsProblem, type ContractPartsInput, type PartsProblem } from "@/lib/clm/contract-parts"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { cn } from "@/lib/utils"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"

/** A line as typed; a line read back from Əlavə №1 keeps its product and unit (contract-wizard-edit.ts). */
export interface PartsDraftLine { key: number; name: string; quantity: string; price: string; productId?: string | null; unit?: string | null }
export interface PartsDraftStage { key: number; percent: string; trigger: StageTrigger; eventText: string }
export interface PartsDraft {
  /** Percent, as typed: «18». */
  vatPct: string
  oneTime: { lines: PartsDraftLine[]; discount: string; stages: PartsDraftStage[] }
  monthly: { lines: PartsDraftLine[]; discount: string; billingDay: number; billingDayTouched: boolean; paymentDays: string }
}

let nextKey = 1
const key = () => nextKey++

/** «1 234,5» → 1234.5; empty — NaN, so the check names it. */
const num = (text: string) => (text.trim() === "" ? Number.NaN : Number(text.replace(/\s/g, "").replace(",", ".")))
/** An empty discount is no discount. */
const pctOf = (text: string) => (text.trim() === "" ? 0 : num(text))
const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00.000Z`) : null)
const dayText = (date: Date | null) => (date ? date.toISOString().slice(0, 10).split("-").reverse().join(".") : "…")
const blankLine = (): PartsDraftLine => ({ key: key(), name: "", quantity: "1", price: "" })

export function emptyPartsDraft(vatRate: number, start: string): PartsDraft {
  const startDay = day(start)
  return {
    vatPct: String(Math.round(vatRate * 10000) / 100),
    oneTime: { lines: [blankLine()], discount: "", stages: [{ key: key(), percent: "100", trigger: "signed", eventText: "" }] },
    monthly: { lines: [blankLine()], discount: "", billingDay: startDay ? defaultBillingDay(startDay) : 1, billingDayTouched: false, paymentDays: String(DEFAULT_PAYMENT_DAYS) },
  }
}

/** A row nobody typed in is not a line: the default empty row of a part with nothing in it is left out. */
const isTyped = (line: PartsDraftLine) => line.name.trim() !== "" || line.price.trim() !== ""
const typedLines = (lines: PartsDraftLine[]) => lines.filter(isTyped)

/** «1234.5» → «1234,5»: a number as the form shows it. */
const numText = (n: number) => String(Math.round(n * 1_000_000) / 1_000_000).replace(".", ",")

/**
 * Əlavə №1 read back into the form, when a contract is edited (src/lib/clm/contract-wizard-edit.ts): its lines, each
 * part's discount, the payment order, the days. The monthly invoice's day was chosen already — it no longer follows
 * the start.
 */
export function partsDraftOf(input: ContractPartsInput): PartsDraft {
  const rows = (lines: ContractPartsInput["oneTime"]["lines"]) =>
    lines.map((line) => ({ key: key(), name: line.name, quantity: numText(line.quantity), price: numText(line.unitPrice), productId: line.productId ?? null, unit: line.unit ?? null }))
  return {
    vatPct: String(Math.round(input.vatRate * 10000) / 100),
    oneTime: {
      lines: input.oneTime.lines.length > 0 ? rows(input.oneTime.lines) : [blankLine()],
      discount: input.oneTime.discountPct ? numText(input.oneTime.discountPct) : "",
      stages: input.oneTime.stages.map((stage) => ({ key: key(), percent: numText(stage.percent), trigger: stage.trigger, eventText: stage.eventText ?? "" })),
    },
    monthly: {
      lines: input.monthly.lines.length > 0 ? rows(input.monthly.lines) : [blankLine()],
      discount: input.monthly.discountPct ? numText(input.monthly.discountPct) : "",
      billingDay: input.monthly.billingDay,
      billingDayTouched: true,
      paymentDays: String(input.monthly.paymentDays),
    },
  }
}

/** What the server takes (`terms.parts`). */
export function partsInputOf(draft: PartsDraft): ContractPartsInput {
  const lines = (rows: PartsDraftLine[]) =>
    typedLines(rows).map((row) => ({
      ...(row.productId ? { productId: row.productId } : {}),
      ...(row.unit ? { unit: row.unit } : {}),
      name: row.name,
      quantity: num(row.quantity),
      unitPrice: num(row.price),
    }))
  return {
    vatRate: Math.round(num(draft.vatPct) * 100) / 10000,
    oneTime: {
      lines: lines(draft.oneTime.lines),
      discountPct: pctOf(draft.oneTime.discount),
      stages: draft.oneTime.stages.map((s) => ({ percent: num(s.percent), trigger: s.trigger, eventText: s.trigger === "event" ? s.eventText.trim() || null : null })),
    },
    monthly: {
      lines: lines(draft.monthly.lines),
      discountPct: pctOf(draft.monthly.discount),
      billingDay: draft.monthly.billingDay,
      paymentDays: num(draft.monthly.paymentDays),
    },
  }
}

/** The figures and the problem for the days the contract runs; null figures — the start is not a day yet. */
export function useContractParts(draft: PartsDraft, start: string, end: string) {
  return useMemo(() => {
    const from = day(start)
    if (!from) return { figures: null, problem: null }
    const input = partsInputOf(draft)
    const to = day(end)
    return { figures: contractPartsFigures(input, from, to), problem: partsProblem(input, from, to) }
  }, [draft, start, end])
}

type Translate = ReturnType<typeof useTranslations>

/** What keeps the two parts from being a contract, in the person's words. */
export function partsProblemText(t: Translate, problem: { code: PartsProblem | string; section?: "one_time" | "monthly"; line?: number } | null): string | null {
  if (!problem) return null
  const part = problem.section === "monthly" ? t("partMonthly") : t("partOneTime")
  const line = (problem.line ?? 0) + 1
  switch (problem.code) {
    case "NO_LINES": return t("probNoLines")
    case "TOO_MANY_LINES": return t("probTooManyLines")
    case "LINE_NAME": return t("probLineName", { part, line })
    case "LINE_QUANTITY": return t("probLineQuantity", { part, line })
    case "LINE_PRICE": return t("probLinePrice", { part, line })
    case "DISCOUNT": return t("probDiscount", { part })
    case "VAT": return t("probVat")
    case "NO_STAGES":
    case "NO_ONE_TIME_LINES": return t("probNoStages")
    case "TOO_MANY_STAGES": return t("probTooManyStages", { max: MAX_STAGES })
    case "STAGE_PERCENT": return t("probStagePercent")
    case "STAGE_EVENT": return t("probStageEvent")
    case "STAGES_SUM": return t("probStagesSum")
    case "BILLING_DAY": return t("probBillingDay")
    case "PAYMENT_DAYS": return t("probPaymentDays")
    case "NO_MONTHLY_INVOICE": return t("probNoMonthlyInvoice")
    case "NOTHING_TO_PAY": return t("probNothingToPay")
    default: return t("probOther")
  }
}

/**
 * The cell a problem of the two parts is in — the test id of the field to outline and to jump to. A line's number is
 * counted among the lines typed (`partsInputOf`), the row on the screen among all of them.
 */
export function partsProblemTarget(problem: { code: PartsProblem | string; section?: "one_time" | "monthly"; line?: number } | null, draft: PartsDraft): string | null {
  if (!problem) return null
  const section = problem.section === "monthly" ? "monthly" : "one_time"
  const rowOf = (part: "one_time" | "monthly", typedIndex: number) => {
    const rows = part === "monthly" ? draft.monthly.lines : draft.oneTime.lines
    let seen = -1
    for (const [index, line] of rows.entries()) {
      if (isTyped(line)) seen += 1
      if (seen === typedIndex) return index
    }
    return 0
  }
  const stages = draft.oneTime.stages
  const lastStage = Math.max(0, stages.length - 1)
  switch (problem.code) {
    case "LINE_NAME": return `parts-${section}-name-${rowOf(section, problem.line ?? 0)}`
    case "LINE_QUANTITY": return `parts-${section}-quantity-${rowOf(section, problem.line ?? 0)}`
    case "LINE_PRICE": return `parts-${section}-price-${rowOf(section, problem.line ?? 0)}`
    case "DISCOUNT": return `parts-${section}-discount`
    case "VAT": return "parts-vat"
    case "NO_LINES":
    case "TOO_MANY_LINES":
    case "NO_ONE_TIME_LINES":
    case "NOTHING_TO_PAY": return "parts-one_time-name-0"
    case "NO_STAGES":
    case "TOO_MANY_STAGES": return stages.length > 0 ? `parts-stage-percent-${lastStage}` : "parts-stage-add"
    case "STAGE_PERCENT": {
      const bad = stages.findIndex((stage) => !(num(stage.percent) > 0 && num(stage.percent) <= 100) || Math.abs(Math.round(num(stage.percent) * 100) - num(stage.percent) * 100) > 1e-6)
      return `parts-stage-percent-${bad >= 0 ? bad : 0}`
    }
    case "STAGE_EVENT": {
      const bad = stages.findIndex((stage) => stage.trigger === "event" && !stage.eventText.trim())
      return `parts-stage-event-${bad >= 0 ? bad : 0}`
    }
    case "STAGES_SUM": return `parts-stage-percent-${lastStage}`
    case "BILLING_DAY":
    case "NO_MONTHLY_INVOICE": return "parts-billing-day"
    case "PAYMENT_DAYS": return "parts-payment-days"
    default: return "parts-one_time-name-0"
  }
}

/** The problem shown on the parts: which cell, and what it says. */
export interface PartsMark { target: string; text: string }

const cell = "h-9 min-w-0"

function Lines({
  section,
  lines,
  currency,
  placeholder,
  onChange,
  mark,
}: {
  section: "one_time" | "monthly"
  lines: PartsDraftLine[]
  currency: string
  placeholder: string
  onChange: (lines: PartsDraftLine[]) => void
  mark?: PartsMark | null
}) {
  const t = useTranslations("contractParts")
  const set = (k: number, patch: Partial<PartsDraftLine>) => onChange(lines.map((line) => (line.key === k ? { ...line, ...patch } : line)))
  return (
    <div className="space-y-2" role="table" aria-label={t(section === "monthly" ? "monthlyTitle" : "oneTimeTitle")}>
      <div className="hidden grid-cols-[minmax(0,1fr)_4.5rem_7rem_7rem_2rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid" role="row">
        <span role="columnheader">{t("colName")}</span>
        <span role="columnheader" className="text-right">{t("colQuantity")}</span>
        <span role="columnheader" className="text-right">{t("colPrice", { currency })}</span>
        <span role="columnheader" className="text-right">{t("colSum")}</span>
        <span />
      </div>
      {lines.map((line, index) => {
        const sum = num(line.quantity) * num(line.price)
        const bad = (field: "name" | "quantity" | "price") => mark?.target === `parts-${section}-${field}-${index}`
        const rowMark = bad("name") || bad("quantity") || bad("price")
        return (
          <div key={line.key}>
          <div
            className="grid grid-cols-[minmax(0,1fr)_2rem] gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_7rem_7rem_2rem] sm:items-center sm:border-0 sm:p-0"
            role="row"
            data-testid={`parts-${section}-line-${index}`}
          >
            <Input
              className={cn(cell, bad("name") && PROBLEM_FIELD)}
              aria-invalid={bad("name") || undefined}
              value={line.name}
              placeholder={placeholder}
              maxLength={500}
              autoComplete={NO_AUTOFILL}
              aria-label={t("colName")}
              onChange={(e) => set(line.key, { name: e.target.value })}
              data-testid={`parts-${section}-name-${index}`}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 w-8 px-0 sm:order-last"
              onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
              aria-label={t("removeLine")}
              data-testid={`parts-${section}-remove-${index}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            <div className="col-span-2 grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:col-span-1 sm:contents">
              <Input
                className={cn(cell, "text-right tabular-nums", bad("quantity") && PROBLEM_FIELD)}
                aria-invalid={bad("quantity") || undefined}
                inputMode="decimal"
                value={line.quantity}
                aria-label={t("colQuantity")}
                autoComplete={NO_AUTOFILL}
                onChange={(e) => set(line.key, { quantity: e.target.value })}
                data-testid={`parts-${section}-quantity-${index}`}
              />
              <Input
                className={cn(cell, "text-right tabular-nums", bad("price") && PROBLEM_FIELD)}
                aria-invalid={bad("price") || undefined}
                inputMode="decimal"
                value={line.price}
                placeholder="0,00"
                aria-label={t("colPrice", { currency })}
                autoComplete={NO_AUTOFILL}
                onChange={(e) => set(line.key, { price: e.target.value })}
                data-testid={`parts-${section}-price-${index}`}
              />
              <span className="truncate text-right text-sm font-medium tabular-nums" data-testid={`parts-${section}-sum-${index}`}>
                {Number.isFinite(sum) ? moneyText(Math.round(sum * 100) / 100) : "—"}
              </span>
            </div>
          </div>
          {rowMark && mark && <FieldProblem text={mark.text} testId={`parts-${section}-problem-${index}`} />}
          </div>
        )
      })}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...lines, blankLine()])} data-testid={`parts-${section}-add`}>
        <Plus className="mr-1 h-3.5 w-3.5" />
        {t("addLine")}
      </Button>
    </div>
  )
}

export function ContractPartsForm({
  draft,
  onChange,
  start,
  end,
  currency,
  orgVatRate,
  mark = null,
}: {
  draft: PartsDraft
  onChange: (draft: PartsDraft) => void
  /** What keeps the parts from being a contract, at its cell — once the person tried to go on. */
  mark?: PartsMark | null
  /** `YYYY-MM-DD`: the contract's first and last day (an empty end — no end). */
  start: string
  end: string
  currency: string
  /** The organization's VAT, a fraction: offered among the choices. */
  orgVatRate: number
}) {
  const t = useTranslations("contractParts")
  const { figures } = useContractParts(draft, start, end)
  const input = partsInputOf(draft)
  const m = (n: number) => `${moneyText(n)} ${currency}`
  const vatChoices = [...new Set([0, 18, Math.round(orgVatRate * 10000) / 100, num(draft.vatPct)].filter((n) => Number.isFinite(n) && n >= 0 && n <= 100))].sort((a, b) => a - b)
  const vatRate = input.vatRate
  const rows = (section: "one_time" | "monthly", label: string) => {
    const lines = (section === "monthly" ? input.monthly.lines : input.oneTime.lines).map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice }))
    if (!lines.every((line) => Number.isFinite(line.quantity) && Number.isFinite(line.unitPrice)) || !Number.isFinite(vatRate)) return []
    const pct = section === "monthly" ? input.monthly.discountPct : input.oneTime.discountPct
    return totalRows(lines, vatRate, Number.isFinite(pct) ? pct : 0, { gross: t("rowGross"), discount: t("rowDiscount"), subtotal: t("rowNet"), vat: t("rowVat", { rate: Math.round(vatRate * 10000) / 100 }) }, label)
  }
  const setOneTime = (patch: Partial<PartsDraft["oneTime"]>) => onChange({ ...draft, oneTime: { ...draft.oneTime, ...patch } })
  const setMonthly = (patch: Partial<PartsDraft["monthly"]>) => onChange({ ...draft, monthly: { ...draft.monthly, ...patch } })
  const stagesSum = Math.round(draft.oneTime.stages.reduce((sum, s) => sum + (Number.isFinite(num(s.percent)) ? num(s.percent) : 0), 0) * 100) / 100
  const hasOneTime = input.oneTime.lines.length > 0
  const hasMonthly = input.monthly.lines.length > 0
  const bad = (testId: string) => mark?.target === testId
  const say = (testId: string) => (bad(testId) && mark ? <FieldProblem text={mark.text} testId={`${testId}-problem`} /> : null)

  const totals = (section: "one_time" | "monthly", label: string) => {
    const list = rows(section, label)
    if (list.length === 0) return null
    return (
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 rounded-lg bg-muted/50 px-3 py-2 text-sm" data-testid={`parts-${section}-totals`}>
        {list.map((row, index) => (
          <div key={index} className="contents">
            <dt className={row.bold ? "font-semibold" : "text-muted-foreground"}>{row.label}</dt>
            <dd className={`text-right tabular-nums ${row.bold ? "font-semibold" : ""}`}>{m(row.amount)}</dd>
          </div>
        ))}
      </dl>
    )
  }

  return (
    <div className="space-y-4" data-testid="contract-parts">
      <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-end">
        <div>
          <Label htmlFor="parts-vat">{t("vat")}</Label>
          <Select id="parts-vat" className={cn(bad("parts-vat") && PROBLEM_FIELD)} value={draft.vatPct} onChange={(e) => onChange({ ...draft, vatPct: e.target.value })} data-testid="parts-vat">
            {vatChoices.map((rate) => (
              <option key={rate} value={String(rate)}>
                {rate === 0 ? t("vatNone") : t("vatOption", { rate })}
              </option>
            ))}
          </Select>
          {say("parts-vat")}
        </div>
        <p className="text-xs text-muted-foreground">{t("pricesWithoutVat")}</p>
      </div>

      {/* ── What is paid once ── */}
      <section className="space-y-3 rounded-lg border p-3" data-testid="parts-one-time">
        <div>
          <h4 className="text-sm font-semibold">{t("oneTimeTitle")}</h4>
          <p className="text-xs text-muted-foreground">{t("oneTimeHint")}</p>
        </div>
        <Lines section="one_time" lines={draft.oneTime.lines} currency={currency} placeholder={t("namePlaceholderOneTime")} onChange={(lines) => setOneTime({ lines })} mark={mark} />
        <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start">
          <div>
            <Label htmlFor="parts-one-time-discount">{t("discount")}</Label>
            <Input id="parts-one-time-discount" className={cn(bad("parts-one_time-discount") && PROBLEM_FIELD)} aria-invalid={bad("parts-one_time-discount") || undefined} inputMode="decimal" value={draft.oneTime.discount} placeholder="0" autoComplete={NO_AUTOFILL} onChange={(e) => setOneTime({ discount: e.target.value })} data-testid="parts-one_time-discount" />
            {say("parts-one_time-discount")}
          </div>
          {totals("one_time", t("rowTotalOneTime"))}
        </div>
        {hasOneTime && (
          <div className="space-y-2" data-testid="parts-stages">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium">{t("stagesTitle")}</span>
              <span className={`text-xs tabular-nums ${stagesSum === 100 ? "text-muted-foreground" : "text-destructive"}`} data-testid="parts-stages-sum">{t("stagesSum", { sum: String(stagesSum).replace(".", ",") })}</span>
            </div>
            {draft.oneTime.stages.map((stage, index) => {
              const set = (patch: Partial<PartsDraftStage>) => setOneTime({ stages: draft.oneTime.stages.map((s) => (s.key === stage.key ? { ...s, ...patch } : s)) })
              const share = figures?.shares[index]?.totalAmount
              const stageMark = bad(`parts-stage-percent-${index}`) || bad(`parts-stage-event-${index}`)
              return (
                <div key={stage.key}>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)_2rem] items-center gap-2 sm:grid-cols-[5rem_12rem_minmax(0,1fr)_7rem_2rem]" data-testid={`parts-stage-${index}`}>
                  <Input className={cn(cell, "text-right tabular-nums", bad(`parts-stage-percent-${index}`) && PROBLEM_FIELD)} aria-invalid={bad(`parts-stage-percent-${index}`) || undefined} inputMode="decimal" value={stage.percent} aria-label={t("stagePercent")} autoComplete={NO_AUTOFILL} onChange={(e) => set({ percent: e.target.value })} data-testid={`parts-stage-percent-${index}`} />
                  <Select aria-label={t("stageWhen")} value={stage.trigger} onChange={(e) => set({ trigger: e.target.value as StageTrigger })} data-testid={`parts-stage-when-${index}`}>
                    <option value="signed">{t("whenSigned")}</option>
                    <option value="event">{t("whenEvent")}</option>
                    <option value="act">{t("whenAct")}</option>
                  </Select>
                  <Button type="button" variant="ghost" size="sm" className="h-9 w-8 px-0 sm:order-last" onClick={() => setOneTime({ stages: draft.oneTime.stages.filter((s) => s.key !== stage.key) })} aria-label={t("removeStage")} data-testid={`parts-stage-remove-${index}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                  <div className="col-span-3 sm:col-span-1">
                    {stage.trigger === "event" && (
                      <Input className={cn(cell, bad(`parts-stage-event-${index}`) && PROBLEM_FIELD)} aria-invalid={bad(`parts-stage-event-${index}`) || undefined} value={stage.eventText} maxLength={300} placeholder={t("eventPlaceholder")} aria-label={t("whenEvent")} autoComplete={NO_AUTOFILL} onChange={(e) => set({ eventText: e.target.value })} data-testid={`parts-stage-event-${index}`} />
                    )}
                  </div>
                  <span className="col-span-3 text-right text-sm tabular-nums text-muted-foreground sm:col-span-1" data-testid={`parts-stage-amount-${index}`}>
                    {share !== undefined && Number.isFinite(share) ? m(share) : ""}
                  </span>
                </div>
                {stageMark && mark && <FieldProblem text={mark.text} testId={`parts-stage-problem-${index}`} />}
                </div>
              )
            })}
            {draft.oneTime.stages.length < MAX_STAGES && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOneTime({ stages: [...draft.oneTime.stages, { key: key(), percent: String(Math.max(0, Math.round((100 - stagesSum) * 100) / 100)).replace(".", ","), trigger: "act", eventText: "" }] })}
                data-testid="parts-stage-add"
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                {t("addStage")}
              </Button>
            )}
            {say("parts-stage-add")}
          </div>
        )}
      </section>

      {/* ── What is paid every month ── */}
      <section className="space-y-3 rounded-lg border p-3" data-testid="parts-monthly">
        <div>
          <h4 className="text-sm font-semibold">{t("monthlyTitle")}</h4>
          <p className="text-xs text-muted-foreground">{t("monthlyHint")}</p>
        </div>
        <Lines section="monthly" lines={draft.monthly.lines} currency={currency} placeholder={t("namePlaceholderMonthly")} onChange={(lines) => setMonthly({ lines })} mark={mark} />
        <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start">
          <div className="space-y-3">
            <div>
              <Label htmlFor="parts-monthly-discount">{t("discount")}</Label>
              <Input id="parts-monthly-discount" className={cn(bad("parts-monthly-discount") && PROBLEM_FIELD)} aria-invalid={bad("parts-monthly-discount") || undefined} inputMode="decimal" value={draft.monthly.discount} placeholder="0" autoComplete={NO_AUTOFILL} onChange={(e) => setMonthly({ discount: e.target.value })} data-testid="parts-monthly-discount" />
              {say("parts-monthly-discount")}
            </div>
            <div>
              <Label htmlFor="parts-billing-day">{t("billingDay")}</Label>
              <Select id="parts-billing-day" className={cn(bad("parts-billing-day") && PROBLEM_FIELD)} value={String(draft.monthly.billingDay)} onChange={(e) => setMonthly({ billingDay: Number(e.target.value), billingDayTouched: true })} data-testid="parts-billing-day">
                {Array.from({ length: MAX_BILLING_DAY }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={String(d)}>
                    {d}
                  </option>
                ))}
              </Select>
              {say("parts-billing-day")}
            </div>
            <div>
              <Label htmlFor="parts-payment-days">{t("paymentDays")}</Label>
              <Input id="parts-payment-days" className={cn(bad("parts-payment-days") && PROBLEM_FIELD)} aria-invalid={bad("parts-payment-days") || undefined} inputMode="numeric" value={draft.monthly.paymentDays} autoComplete={NO_AUTOFILL} onChange={(e) => setMonthly({ paymentDays: e.target.value })} data-testid="parts-payment-days" />
              {say("parts-payment-days")}
            </div>
          </div>
          <div className="space-y-2">
            {totals("monthly", t("rowTotalMonthly"))}
            {hasMonthly && figures && (
              <p className="text-xs text-muted-foreground" data-testid="parts-invoices">
                {figures.invoices.count === 0
                  ? t("invoicesNone")
                  : figures.invoices.open
                    ? t("invoicesOpen", { first: dayText(figures.invoices.first) })
                    : t("invoicesCount", { count: figures.invoices.count, first: dayText(figures.invoices.first), last: dayText(figures.invoices.last) })}
              </p>
            )}
          </div>
        </div>
      </section>

      {figures && (hasOneTime || hasMonthly) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5" data-testid="parts-summary">
          <span className="text-sm text-muted-foreground">
            {[
              hasOneTime ? t("summaryOneTime", { amount: m(figures.oneTime.totalAmount) }) : null,
              hasMonthly ? t("summaryMonthly", { amount: m(figures.monthly.totalAmount), count: figures.invoices.count }) : null,
            ]
              .filter(Boolean)
              .join(" + ")}
          </span>
          <span className="text-base font-semibold tabular-nums" data-testid="parts-amount">
            {t("summaryAmount", { amount: m(figures.amount) })}
          </span>
        </div>
      )}
    </div>
  )
}
