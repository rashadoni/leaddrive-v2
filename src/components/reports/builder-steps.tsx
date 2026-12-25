"use client"

/** A report built by pressing: the section, what is counted and by whom, the days and conditions. Its result stands beside. */
import { Fragment, useState, type ReactNode } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Download, Mail, Save, Table2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useHomeWords } from "@/components/reports/home/home-words"
import { PROBLEMS, type SavedReport } from "@/components/reports/builder-table"
import { COUNT_COLUMN, reportField } from "@/lib/reports/fields"
import type { ReportSection } from "@/lib/reports/sections"
import { MONTH, STEP_PERIODS, countedOnce, definitionOfSteps, firstChoice, stepFields, type StepChoice, type StepField, type StepView } from "@/lib/reports/steps"
import { cn } from "@/lib/utils"
import { SectionTiles } from "./builder-start"

type Cell = string | number | null
interface Answer { columns: Array<{ key: string; type: string }>; rows: Array<Record<string, Cell>>; total: number; truncated: boolean }
const CARD = "rounded-xl border border-border bg-card p-5"
const CALLED = ["assignedTo", "company.name", "createdBy"]
const FREQUENCIES = ["daily", "weekly", "monthly"] as const

class ReportRefused extends Error { constructor(readonly code: string, readonly field?: string) { super(code) } }

function Chip({ on, onPress, children }: { on: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPress}
      className="min-h-10 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm font-medium hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10">
      {children}
    </button>
  )
}

export function BuilderSteps({ sections, initial, view: firstView, step: firstStep, report, onBack, onTable, onSaved }: {
  sections: ReportSection[]
  initial: StepChoice
  view: StepView
  step: number
  report: SavedReport | null
  onBack: () => void
  onTable: (choice: StepChoice, section: ReportSection, report: SavedReport | null) => void
  onSaved: (report: SavedReport) => void
}) {
  const t = useTranslations("reportSteps")
  const words = useTranslations("reportBuilder")
  const { data: session } = useSession()
  const email = session?.user?.email ?? ""
  const [choice, setChoice] = useState(initial)
  const [step, setStep] = useState(firstStep)
  const [view, setView] = useState<StepView>(firstView)
  const [kept, setKept] = useState(report)
  const [name, setName] = useState(report?.name ?? "")
  const [panel, setPanel] = useState<"save" | "mail" | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)

  const section = sections.find((row) => row.entity === choice.entity)!
  const fields = stepFields(section)
  const definition = definitionOfSteps(choice, section)
  const { data, error, isFetching, isPlaceholderData: behind, refetch } = useQuery<Answer, Error>({
    queryKey: ["report-steps", session?.user?.id, definition], retry: false, placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/v1/reports/builder/preview", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(definition) })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body) throw new ReportRefused(body?.code ?? "FAILED", body?.field)
      return body
    },
  })

  const change = (patch: Partial<StepChoice>) => { setChoice((now) => ({ ...now, ...patch })); setSaid(null) }
  const entityLabel = (entity: string) => words(`entity${entity[0].toUpperCase()}${entity.slice(1)}`)
  // The table form names the field; here the question is «by whom?», and it is answered with a person or a customer.
  const label = (field: StepField) => field.label ?? (CALLED.includes(field.name) ? t(`called.${field.name.replace(".", "_")}`) : null) ?? (field.name === MONTH ? t("month") : field.name === COUNT_COLUMN ? words("recordCount") : words(reportField(choice.entity, field.name)?.tKey ?? "fieldCurrency"))
  const named = (list: readonly StepField[], key: string) => label(list.find((field) => field.name === key) ?? { name: key })
  const optionLabel = (option: { value: string; label?: string }) => option.label ?? words(option.value === "true" ? "v.yes" : option.value === "false" ? "v.no" : `v.${option.value}`)
  const title = `${named(fields.measures, choice.measure)}, ${named(fields.by, choice.by)}`

  // ── The answer, one currency at a time ──
  const groupKey = data?.columns[0].key ?? ""
  const measureKey = data?.columns.at(-1)?.key ?? COUNT_COLUMN
  const currencies = [...new Set((data?.rows ?? []).map((row) => row.currency).filter(Boolean))].map(String)
  const currency = currencies.find((code) => code === picked) ?? currencies[0] ?? ""
  const { money, number } = useHomeWords(currency)
  const rows = (data?.rows ?? []).filter((row) => currencies.length < 2 || row.currency === currency)
  const amount = (row: Record<string, Cell>) => Number(row[measureKey] ?? 0)
  const spoken = (value: number) => (reportField(choice.entity, measureKey)?.money ? money(value) : number(value))
  const groupName = (value: Cell) => (value === null || value === "" ? words("notSet") : /^\d{4}-\d{2}$/.test(String(value)) ? `${String(value).slice(5)}.${String(value).slice(2, 4)}` : String(value))
  const highest = Math.max(...rows.map(amount), 0)
  const total = measureKey === COUNT_COLUMN ? data?.total ?? 0 : data?.truncated || !countedOnce(choice, section) ? null : rows.reduce((sum, row) => sum + amount(row), 0)
  const refusal = error instanceof ReportRefused && (PROBLEMS as readonly string[]).includes(error.code)
    ? words(`problems.${error.code}`, { field: error.field ? named([...fields.measures, ...fields.by, ...fields.days], error.field) : "" }) : t("failed")

  const save = async (schedule: string | null | undefined) => {
    if (busy) return
    setBusy(true); setSaid(null)
    try {
      const response = await fetch("/api/v1/reports/builder", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(kept ? { id: kept.id } : {}), name: name.trim() || title, config: { ...definition, chartType: view === "bars" ? "bar" : view },
          // Undefined — the mailing stays as it is. Its other recipients are never dropped from here.
          ...(schedule === undefined ? {} : { scheduleFreq: schedule, scheduleEmails: [...new Set([...(kept?.scheduleEmails ?? []), ...(schedule && email ? [email.toLowerCase()] : [])])] }),
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setSaid(t("failed")); return }
      setKept(body.data); setName(body.data.name); setPanel(null)
      setSaid(schedule ? t("mailOn", { email }) : schedule === null ? t("mailStopped") : words("savedToast"))
      onSaved(body.data)
    } catch { setSaid(t("failed")) } finally { setBusy(false) }
  }
  const download = async () => {
    setSaid(null)
    const response = await fetch("/api/v1/reports/builder/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: definition, format: "xlsx" }) }).catch(() => null)
    if (!response?.ok) { setSaid(words("exportFailed")); return }
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement("a")
    link.href = url; link.download = `${(name || title).replace(/[\\/:*?"<>|]+/g, "_")}.xlsx`; link.click()
    URL.revokeObjectURL(url)
  }

  const limits = [
    ...(fields.days.length > 0 ? [t(`period.${choice.period || "all"}`)] : []),
    ...Object.entries(choice.conditions).flatMap(([key, value]) => {
      const condition = fields.conditions.find((row) => row.name === key)
      const option = condition?.options.find((row) => row.value === value)
      return condition && option ? [`${label(condition)}: ${optionLabel(option)}`] : []
    }),
  ]
  // The sign after the word is a part of the button: left outside, it would start the next line.
  const word = (to: number, text: string, sign = "") => (
    <button type="button" onClick={() => setStep(to)} className="text-left font-bold hover:bg-primary/10"><span className="border-b-2 border-primary">{text}</span>{sign && <span className="font-semibold">{sign}</span>}</button>
  )
  const own = (field: StepField) => (field.label ? <span className="ml-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">{t("own")}</span> : null)

  return (
    <div className="@container space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{kept?.name ?? t("newReport")}</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onTable(choice, section, kept)}><Table2 aria-hidden="true" className="h-4 w-4" />{t("asTable")}</Button>
          <Button variant="outline" size="sm" onClick={onBack}>{words("allReports")}</Button>
        </div>
      </header>

      <nav aria-label={t("steps")} className="flex flex-wrap gap-2">
        {[0, 1, 2].map((index) => (
          <button key={index} type="button" onClick={() => setStep(index)} aria-current={index === step ? "step" : undefined}
            className="group flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card py-1.5 pl-2 pr-3 text-sm font-medium text-muted-foreground hover:bg-muted aria-[current=step]:border-foreground aria-[current=step]:text-foreground">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-muted group-aria-[current=step]:bg-foreground group-aria-[current=step]:text-background">{index + 1}</span>
            {t(`step${index}`)}
          </button>
        ))}
      </nav>

      <div className="grid items-start gap-5 @[880px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className={cn(CARD, "space-y-5")} data-testid="report-step">
          {step === 0 && <div className="space-y-3"><h2 className="text-lg font-semibold">{t("about")}</h2><SectionTiles sections={sections} chosen={choice.entity} onPick={(next) => { if (next.entity !== choice.entity) { setChoice(firstChoice(next)); setView("bars"); setSaid(null) } setStep(1) }} /></div>}
          {step === 1 && (
            <>
              <div className="space-y-2.5"><h2 className="text-lg font-semibold">{t("what")}</h2><div className="flex flex-wrap gap-2">{fields.measures.map((field) => <Chip key={field.name} on={field.name === choice.measure} onPress={() => change({ measure: field.name })}>{label(field)}{own(field)}</Chip>)}</div></div>
              <div className="space-y-2.5"><h2 className="text-lg font-semibold">{t("by")}</h2><div className="flex flex-wrap gap-2">{fields.by.map((field) => (
                <Chip key={field.name} on={field.name === choice.by} onPress={() => { change({ by: field.name }); setView(field.name === MONTH ? "columns" : view === "columns" ? "bars" : view) }}>{label(field)}{own(field)}</Chip>
              ))}</div></div>
            </>
          )}
          {step === 2 && (
            <>
              {fields.days.length > 0 && <div className="space-y-2.5"><h2 className="text-lg font-semibold">{t("when")}</h2><div className="flex flex-wrap gap-2">{STEP_PERIODS.map((period) => <Chip key={period} on={period === choice.period} onPress={() => change({ period })}>{t(`period.${period || "all"}`)}</Chip>)}</div></div>}
              {fields.days.length > 1 && (choice.period || choice.by === MONTH) && <div className="space-y-2.5"><h2 className="text-lg font-semibold">{t("whichDay")}</h2><div className="flex flex-wrap gap-2">{fields.days.map((field) => <Chip key={field.name} on={field.name === choice.day} onPress={() => change({ day: field.name })}>{label(field)}</Chip>)}</div></div>}
              {fields.conditions.map((condition) => (
                <div key={condition.name} className="space-y-2.5" data-condition={condition.name}>
                  <h2 className="text-lg font-semibold">{label(condition)}{own(condition)}</h2>
                  <div className="flex flex-wrap gap-2">
                    <Chip on={!(condition.name in choice.conditions)} onPress={() => change({ conditions: Object.fromEntries(Object.entries(choice.conditions).filter(([key]) => key !== condition.name)) })}>{t("all")}</Chip>
                    {condition.options.map((option) => <Chip key={option.value} on={choice.conditions[condition.name] === option.value} onPress={() => change({ conditions: { ...choice.conditions, [condition.name]: option.value } })}>{optionLabel(option)}</Chip>)}
                  </div>
                </div>
              ))}
            </>
          )}
          <div className="flex justify-between gap-3 border-t border-border/60 pt-4">
            {step > 0 ? <Button variant="outline" onClick={() => setStep(step - 1)}>{t("back")}</Button> : <span />}
            {step < 2 && <Button onClick={() => setStep(step + 1)}>{t("next")}</Button>}
          </div>
        </section>

        <section className={cn(CARD, "min-w-0 space-y-4 @[880px]:sticky @[880px]:top-4")} data-testid="report-result" aria-busy={isFetching}>
          <p className="text-pretty text-xl font-semibold leading-relaxed" data-testid="report-sentence">
            {word(0, entityLabel(choice.entity), ":")} {word(1, named(fields.measures, choice.measure), ",")} {t("divided")}: {word(1, named(fields.by, choice.by), limits.length > 0 ? "," : "")}
            {limits.map((text, index) => <Fragment key={text}> {word(2, text, index < limits.length - 1 ? "," : "")}</Fragment>)}
          </p>

          {error ? <div role="alert" className="space-y-3 py-4"><p>{refusal}</p><Button variant="outline" size="sm" onClick={() => void refetch()}>{t("retry")}</Button></div>
            : !data ? <p role="status" className="py-8 text-muted-foreground">{t("loading")}</p>
            : (
              <div className={cn("space-y-4 transition-opacity", behind && "opacity-50")}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {total !== null ? <p data-testid="report-total"><b className="block text-2xl tabular-nums">{spoken(total)}</b><span className="text-sm text-muted-foreground">{t("total")}</span></p> : <span />}
                  <div className="flex flex-wrap gap-2">
                    {currencies.length > 1 && <Toggle options={currencies.map((code) => ({ value: code, label: code }))} value={currency} onPick={setPicked} />}
                    <Toggle options={(["bars", "columns", "table"] as const).map((value) => ({ value, label: t(value) }))} value={view} onPick={(value) => setView(value as StepView)} />
                  </div>
                </div>
                {rows.length === 0 ? <p className="py-6 text-muted-foreground">{t("empty")}</p>
                  : view === "bars" ? (
                    <ul className="space-y-2.5">{rows.map((row, index) => (
                      <li key={index} className="grid grid-cols-[minmax(80px,30%)_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                        <span className="break-words">{groupName(row[groupKey])}</span>
                        <span className="block h-4 rounded bg-primary" style={{ width: `${highest > 0 ? Math.max(1, (amount(row) / highest) * 100) : 0}%` }} />
                        <b className="whitespace-nowrap tabular-nums">{spoken(amount(row))}</b>
                      </li>
                    ))}</ul>
                  ) : view === "columns" ? (
                    <div className="overflow-x-auto"><div className="flex h-56 min-w-fit items-end gap-1.5">{rows.map((row, index) => (
                      <div key={index} title={`${groupName(row[groupKey])}: ${spoken(amount(row))}`} className="flex h-full min-w-9 flex-1 flex-col justify-end text-center text-xs text-muted-foreground">
                        <span className="mb-1.5 block rounded-t bg-primary" style={{ height: `${highest > 0 ? Math.max(1, (amount(row) / highest) * 85) : 0}%` }} /><span className="truncate">{groupName(row[groupKey])}</span>
                      </div>
                    ))}</div></div>
                  ) : (
                    <table className="w-full text-left text-sm">
                      <thead><tr className="text-xs text-muted-foreground"><th scope="col" className="py-2 font-medium">{named(fields.by, choice.by)}</th><th scope="col" className="py-2 text-right font-medium">{named(fields.measures, choice.measure)}</th></tr></thead>
                      <tbody>{rows.map((row, index) => <tr key={index} className="border-t border-border/60"><td className="break-words py-2 pr-4">{groupName(row[groupKey])}</td><td className="whitespace-nowrap py-2 text-right font-medium tabular-nums">{spoken(amount(row))}</td></tr>)}</tbody>
                    </table>
                  )}
                {data.truncated && <p className="text-xs text-muted-foreground">{t("firstRows", { count: data.rows.length })}</p>}
              </div>
            )}

          {panel === "save" && (
            <form className="space-y-3 rounded-lg bg-muted/60 p-4" onSubmit={(event) => { event.preventDefault(); void save(undefined) }}>
              <Label htmlFor="step-report-name">{t("name")}</Label>
              <div className="flex flex-wrap gap-2"><Input id="step-report-name" autoFocus maxLength={200} value={name} placeholder={title} onChange={(event) => setName(event.target.value)} className="min-w-0 flex-[1_1_220px]" /><Button type="submit" disabled={busy}>{t("saveNow")}</Button></div>
            </form>
          )}
          {panel === "mail" && (
            <div className="space-y-3 rounded-lg bg-muted/60 p-4">
              <p className="font-semibold">{t("mailWhen")}</p>
              <div className="flex flex-wrap gap-2">
                {FREQUENCIES.map((frequency) => <Chip key={frequency} on={kept?.scheduleFreq === frequency} onPress={() => void save(frequency)}>{t(frequency)}</Chip>)}
                {kept?.scheduleFreq && <Button variant="outline" onClick={() => void save(null)} disabled={busy}>{t("mailOff")}</Button>}
              </div>
              <p className="text-sm text-muted-foreground">{t("mailHint", { email })}</p>
            </div>
          )}
          {said && <p role="status" className="text-sm font-medium">{said}</p>}
          <div className="flex flex-wrap gap-2 border-t border-border/60 pt-4">
            <Button variant={step === 2 && !panel ? "default" : "outline"} onClick={() => setPanel(panel === "save" ? null : "save")} aria-expanded={panel === "save"}><Save aria-hidden="true" className="h-4 w-4" />{t("save")}</Button>
            {email && <Button variant="outline" onClick={() => setPanel(panel === "mail" ? null : "mail")} aria-expanded={panel === "mail"}><Mail aria-hidden="true" className="h-4 w-4" />{t("mail")}</Button>}
            <Button variant="outline" onClick={() => void download()} disabled={!data || rows.length === 0}><Download aria-hidden="true" className="h-4 w-4" />{t("download")}</Button>
          </div>
        </section>
      </div>
    </div>
  )
}

function Toggle({ options, value, onPick }: { options: Array<{ value: string; label: string }>; value: string; onPick: (value: string) => void }) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-border">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onPick(option.value)}
          className="min-h-9 border-l border-border px-3 text-sm font-medium text-muted-foreground first:border-l-0 hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background">{option.label}</button>
      ))}
    </div>
  )
}
