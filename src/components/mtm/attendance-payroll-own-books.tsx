"use client"

/**
 * An approved month in the company's own «Mühasibat» (ERP card 047d, rules D-11.1, D-11.5, D-11.6; mock-up docs/mockups/payroll-to-accounting): one press writes
 * it by one document. A company without «Mühasibat» does not see this at all — it takes the file.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Notice } from "@/components/mtm/attendance-document-parts"
import { PAYROLL_API as API, usePayrollRefusal } from "@/components/mtm/attendance-payroll-slip"
import { formatDate } from "@/lib/format-date"
import type { PayrollEntryView } from "@/lib/mtm/payroll-to-books"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

const ROUND = "min-h-12 rounded-full px-6 text-[15px]", LINK = "inline-flex min-h-11 items-center font-semibold underline underline-offset-4"

export function PayrollOwnBooks({ month, version, onKnown }: { month: string; /** Asked again when the work of a unit was named anew. */ version: string; onKnown: (available: boolean) => void }) {
  const t = useTranslations("payrollBooks.own"), locale = useLocale(), refusal = usePayrollRefusal()
  const [view, setView] = useState<PayrollEntryView | null>(null), [entity, setEntity] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true
    void askJson(`${API}/books/entry?month=${month}`).then((answer) => {
      if (!live) return
      const next = answer.ok ? answer.data as PayrollEntryView : null
      setView(next); setBusy(false); onKnown(next?.available ?? false)
    })
    return () => { live = false }
  }, [month, version, turn, onKnown])
  const send = async () => {
    if (!view) return
    if (!view.written && view.entities.length > 1 && !entity) { setProblem(t("which")); return }
    setBusy(true); setProblem("")
    const answer = await askJson(`${API}/books/entry`, "POST", { month, ...(entity ? { legalEntityId: entity } : {}) })
    if (!answer.ok) setProblem(refusal(answer.body).text)
    setTurn((was) => was + 1)
  }
  if (!view?.available) return null
  const button = (word: string, testId: string) => <Button type="button" className={ROUND} disabled={busy} onClick={() => void send()} data-testid={testId}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{word}</Button>
  return (
    <section className={cn("mt-4 rounded-2xl border-2 p-4 sm:p-5", view.written && !view.changed ? "border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/30" : "border-orange-400/70 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-950/25")} data-testid="own-books">
      {view.written ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="min-w-0 flex-1 basis-72">
            <p className="flex items-center gap-2.5 text-lg font-bold leading-snug"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white"><Check className="h-5 w-5" aria-hidden="true" /></span>{t("sent")}</p>
            <p className="mt-1.5 max-w-prose">{view.closed ? t("closed", { day: formatDate(`${view.closed}T00:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) }) : view.changed ? t("changed") : t("sentAbout")}</p>
          </div>
          {view.changed && !view.closed ? button(t("again"), "own-books-again") : null}
          <OpenInBooks month={month} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="min-w-0 flex-1 basis-72"><p className="max-w-prose">{t("about")}</p>
            {view.entities.length > 1 ? (
              <fieldset className="mt-3"><legend className="font-semibold">{t("which")}</legend><div className="mt-2 grid gap-2 @[34rem]:grid-cols-2">{view.entities.map((one) => <label key={one.id} className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 bg-card px-3.5 py-2.5", entity === one.id ? "border-orange-600" : "border-border")}><input type="radio" name="own-books-entity" className="h-5 w-5 shrink-0 accent-orange-600" checked={entity === one.id} onChange={() => { setEntity(one.id); setProblem("") }} />{one.name}</label>)}</div></fieldset>
            ) : null}
          </div>
          {button(t("send"), "own-books-send")}
        </div>
      )}
      {problem ? <div className="mt-3"><Notice tone="error" testId="own-books-problem">{problem}</Notice></div> : null}
    </section>
  )
}

/** Whoever keeps the pay need not have «Mühasibat» open. */
function OpenInBooks({ month }: { month: string }) {
  const t = useTranslations("payrollBooks.own"), modules = useOrgModules()
  return modules.has("accounting") ? <Link href={`/accounting/wages?month=${month}`} className={LINK} data-testid="own-books-open">{t("open")}</Link> : null
}
