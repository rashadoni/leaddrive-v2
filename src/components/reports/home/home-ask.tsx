"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getCurrencySymbol } from "@/lib/constants"
import { COUNT_COLUMN, reportField, type ReportDefinition } from "@/lib/reports/fields"
import { dayText, useHomeWords } from "./home-words"

type Cell = string | number | null
interface Answer { definition: ReportDefinition; conditions: Array<{ field: string; op: string; value: string }>; columns: Array<{ key: string; type: string }>; rows: Array<Record<string, Cell>>; total: number; grouped: boolean }
const SAID = ["NOT_UNDERSTOOD", "BUDGET", "NO_AI", "RATE_LIMITED", "FORBIDDEN", "FIELD_HIDDEN"]

/** A question answered by a report of the builder: by a ready one, or by one Da Vinci writes from the reader's words. */
export function HomeAsk({ own, ready, maySave, currency }: { own: boolean; ready: string[]; maySave: boolean; currency: string }) {
  const { t, code, number } = useHomeWords(currency)
  const words = useTranslations("reportBuilder")
  const { data: session } = useSession()
  const email = session?.user?.email ?? ""
  const [question, setQuestion] = useState("")
  const [asked, setAsked] = useState<{ name: string; ready: string | null } | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [mail, setMail] = useState<"saving" | "saved" | "failed" | null>(null)

  const ask = async (name: string, key: string | null) => {
    if (busy || !name.trim()) return
    setBusy(true); setAsked({ name, ready: key }); setAnswer(null); setProblem(null); setMail(null)
    try {
      const response = await fetch(`/api/v1/reports/ask?${new URLSearchParams(key ? { ready: key } : { q: name })}`)
      const body = await response.json()
      if (response.ok) setAnswer(body)
      else setProblem(SAID.includes(body.code) ? body.code : "FAILED")
    } catch { setProblem("FAILED") } finally { setBusy(false) }
  }
  const save = async () => {
    if (!answer || !asked) return
    setMail("saving")
    try {
      const response = await fetch("/api/v1/reports/builder", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: asked.name.slice(0, 200), config: { ...answer.definition, chartType: "table" }, scheduleFreq: "weekly", scheduleEmails: [email] }),
      })
      setMail(response.ok ? "saved" : "failed")
    } catch { setMail("failed") }
  }

  const label = (key: string) => (key === COUNT_COLUMN ? words("recordCount") : words(reportField(answer!.definition.entity, key)?.tKey ?? "fieldCurrency"))
  const shown = (key: string, type: string, row: Record<string, Cell>) => {
    const value = row[key]
    if (value === null || value === undefined || value === "") return t("ask.nobody")
    if (type === "number") {
      const money = reportField(answer!.definition.entity, key)?.money
      return `${number(Number(value))}${money && row.currency ? ` ${getCurrencySymbol(String(row.currency))}` : ""}`
    }
    return type === "date" ? dayText(String(value)) : code(String(value))
  }
  // Bars of a group: by its amount, else by how many records it holds; two currencies are not one scale.
  const measure = answer?.grouped ? answer.columns.filter((column) => column.type === "number").at(-1)?.key : undefined
  const scale = (row: Record<string, Cell>) => Math.max(...answer!.rows.filter((other) => other.currency === row.currency).map((other) => Number(other[measure!] ?? 0)), 0)
  const conditions = answer?.conditions.map(({ field, op, value }) => {
    const known = op === "date_range" ? /^this_(week|month|quarter|year)$/.exec(value)?.[1] : null
    return `${label(field)}: ${known ? t(`period.${known}`) : value.replaceAll("_", " ")}`
  })

  return (
    <section aria-labelledby="home-ask" className="rounded-xl border border-border bg-card p-5 @[700px]:p-6">
      <h2 id="home-ask" className="text-lg font-semibold">{t("ask.title")}</h2>
      <p className="text-sm text-muted-foreground">{t(own ? "ask.hint" : "ask.hintReady")}</p>
      {own && (
        <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(question.trim(), null) }}>
          <Input value={question} maxLength={300} onChange={(event) => setQuestion(event.target.value)} aria-label={t("ask.title")} placeholder={t("ask.placeholder")} className="h-11 min-w-0 flex-[1_1_260px]" />
          <Button type="submit" className="h-11" disabled={busy}>{busy && !asked?.ready ? t("loading") : t("ask.go")}</Button>
        </form>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {ready.map((key) => (
          <button key={key} type="button" aria-pressed={asked?.ready === key} disabled={busy} onClick={() => void ask(t(`ask.${key}`), key)}
            className="min-h-9 rounded-full border border-border px-3 py-1.5 text-left text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background">
            {t(`ask.${key}`)}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {busy && <p className="mt-4 text-sm text-muted-foreground">{t("loading")}</p>}
        {problem && <p role="alert" className="mt-4 text-sm">{t(`ask.${problem}`)}</p>}
        {answer && (
          <div className="mt-4 space-y-3 border-t border-border pt-4" data-testid="home-answer">
            <p className="text-xs text-muted-foreground">
              {t("ask.counted", { entity: words(`entity${answer.definition.entity[0].toUpperCase()}${answer.definition.entity.slice(1)}`), total: number(answer.total) })}
              {conditions && conditions.length > 0 && <>{" · "}{t("ask.filters", { list: conditions.join("; ") })}</>}
            </p>
            {answer.rows.length === 0 ? <p className="text-sm">{t("recordsEmpty")}</p> : measure ? (
              <ul className="space-y-2.5">
                {answer.rows.map((row, index) => (
                  <li key={index} className="grid grid-cols-[minmax(80px,30%)_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                    <span className="min-w-0 break-words">{shown(answer.columns[0].key, answer.columns[0].type, row)}</span>
                    <span className="block h-4 rounded bg-primary" style={{ width: `${scale(row) > 0 ? Math.max(1, (Number(row[measure] ?? 0) / scale(row)) * 100) : 0}%` }} />
                    <b className="whitespace-nowrap tabular-nums">{shown(measure, "number", row)}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr>{answer.columns.map((column) => <th key={column.key} scope="col" className="whitespace-nowrap py-2 pr-4 text-xs font-medium text-muted-foreground">{label(column.key)}</th>)}</tr></thead>
                  <tbody>{answer.rows.map((row, index) => <tr key={index} className="border-t border-border/60">{answer.columns.map((column) => <td key={column.key} className="py-2 pr-4 align-top">{shown(column.key, column.type, row)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
            {maySave && email && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {mail === "saved" ? <p role="status">{t("ask.weeklyDone", { email })}</p>
                  : <Button variant="outline" onClick={() => void save()} disabled={mail === "saving"}><Mail aria-hidden="true" className="h-4 w-4" />{t("ask.weekly")}</Button>}
                {mail === "failed" && <p role="alert">{t("ask.weeklyFailed")}</p>}
                {mail === "saved" && <Link href="/reports/builder" className="font-medium underline">{t("ask.open")}</Link>}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
