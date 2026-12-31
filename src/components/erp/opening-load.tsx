"use client"

/** Debts and advances from a table (ERP card 042, rules A-79, A-82): the blank, the filled file read into rows of the screen, and the rows that were not read — with their number and the reason. */
import { useState, type ChangeEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Download, FileUp, Loader2, X } from "lucide-react"
import { asksVat, newRow, typed, type OpeningWork } from "@/components/erp/opening-state"
import { GO } from "@/components/erp/payment-parts"
import { accountingUpload, ErpError, useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import type { DebtRow } from "@/lib/erp/opening-debts"
import type { BadRow } from "@/lib/erp/opening-stock"
import { cn } from "@/lib/utils"

const BAD_SHOWN = 50

export function OpeningLoad({ work, onClose }: { work: OpeningWork; onClose: () => void }) {
  const t = useTranslations("erpWork.opening.load")
  const problems = useTranslations("erpNomenclature.load")
  const problemText = useErpProblem()
  const modules = useOrgModules()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [read, setRead] = useState<{ lines: number; bad: BadRow[] } | null>(null)
  const blank = async () => {
    const res = await fetch("/api/v1/accounting/opening/file").catch(() => null)
    if (!res?.ok) { setFailed(problemText(new ErpError(res ? "FAILED" : "OFFLINE", res?.status ?? 0))); return }
    const url = URL.createObjectURL(await res.blob())
    const link = document.createElement("a")
    link.href = url
    link.download = "opening-debts.xlsx"
    link.click()
    URL.revokeObjectURL(url)
  }
  const picked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    const form = new FormData()
    form.set("file", file)
    form.set("section", work.section)
    setBusy(true)
    setFailed("")
    setRead(null)
    try {
      const answer = await accountingUpload<{ lines: DebtRow[]; bad: BadRow[] }>("/opening/file", form)
      if (answer.lines.length) work.add(...answer.lines.map(({ amount, includesVat, ...line }) => newRow(work.section, { ...line, amount: typed(amount), includesVat, vatKind: includesVat ? "vat18" : "exempt", currencyAmount: typed(line.currencyAmount), ...(asksVat(work.section, line.debtKind) ? { vatWaits: includesVat } : {}) })))
      setRead({ lines: answer.lines.length, bad: answer.bad })
    } catch (error) {
      const columns = error instanceof ErpError ? (error.more.columns as string[] | undefined) : undefined
      setFailed(columns?.length ? problems("missingColumns", { columns: columns.join(", ") }) : problemText(error))
    } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3 rounded-2xl bg-muted/60 p-4" data-testid="opening-load">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="font-bold leading-snug">{t("title")}</h2><p className="text-sm leading-snug text-muted-foreground">{t("text")}</p></div><Button size="icon" variant="ghost" className="size-9" aria-label={t("close")} title={t("close")} onClick={onClose} data-testid="load-close"><X className="size-4" aria-hidden /></Button></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-h-10 bg-card" onClick={() => void blank()} data-testid="load-blank"><Download className="size-4" aria-hidden /> {t("blank")}</Button>
        <Button asChild variant="outline" className="min-h-10 bg-card"><label className={busy ? "pointer-events-none opacity-60" : "cursor-pointer"}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileUp className="size-4" aria-hidden />} {t("pick")}<input type="file" accept=".xlsx,.csv" className="sr-only" onChange={(event) => void picked(event)} data-testid="load-pick" /></label></Button>
      </div>
      {failed && <p className="text-sm text-destructive" role="alert" data-testid="load-failed">{failed}</p>}
      {read && (
        <div className="space-y-2 text-sm" role="status" data-testid="load-read">
          <p className="font-semibold">{t("taken", { count: read.lines })}</p>
          {read.bad.length > 0 && <div className="rounded-xl border bg-card"><p className="border-b px-3 py-2 font-semibold">{t("bad", { count: read.bad.length })}</p><ul className="divide-y" data-testid="load-bad">{read.bad.slice(0, BAD_SHOWN).flatMap((row) => row.problems.map((problem, index) => <li key={`${row.row}-${index}`} className="flex flex-wrap gap-x-4 px-3 py-1.5"><span className="tabular-nums">{problems("row")} {row.row}</span><span>{problem.column}</span><span className="text-destructive">{problems(`problems.${problem.problem}`)}</span></li>))}</ul></div>}
          {read.bad.some((row) => row.problems.some((one) => one.problem === "unknownParty")) && <p data-testid="load-no-party">{t("noParty")} <Link href={modules.has("warehouse") ? "/warehouse/counterparties" : "/companies"} className={cn("font-semibold hover:underline", GO)}>{t("parties")}</Link></p>}
        </div>
      )}
    </div>
  )
}
