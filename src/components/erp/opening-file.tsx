"use client"

/**
 * «Ввод остатков» from a table (rule A-82, ERP card 017): the blank to fill in, the filled file read into the document's
 * lines, and the rows that did not become lines — each with its number in the file and what is wrong. Nothing is written
 * until the document is; the organization and the date are the document's own.
 */
import { useState, type ChangeEvent } from "react"
import { useTranslations } from "next-intl"
import { Download, FileUp, Loader2 } from "lucide-react"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import type { BadRow, OpeningLine } from "@/lib/erp/opening-stock"

/** The first bad rows are named; a table with more of them is mended at its cause, not row by row. */
const BAD_SHOWN = 50

export function OpeningFile({ replaces, onTake }: { replaces: boolean; onTake: (lines: OpeningLine[]) => void }) {
  const t = useTranslations("erpDocuments.openingFile")
  const problems = useTranslations("erpNomenclature.load")
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [read, setRead] = useState<{ lines: number; bad: BadRow[]; ignored: string[] } | null>(null)

  const blank = async () => {
    const res = await fetch("/api/v1/warehouse/documents/opening/file").catch(() => null)
    if (!res?.ok) {
      setFailed(problemText(new ErpError(res ? "FAILED" : "OFFLINE", res?.status ?? 0)))
      return
    }
    const url = URL.createObjectURL(await res.blob())
    const link = document.createElement("a")
    link.href = url
    link.download = "opening-stock.xlsx"
    link.click()
    URL.revokeObjectURL(url)
  }
  const picked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    const form = new FormData()
    form.set("file", file)
    setBusy(true)
    setFailed("")
    setRead(null)
    try {
      const answer = await warehouseRequest<{ lines: OpeningLine[]; bad: BadRow[]; ignored: string[] }>("/documents/opening/file", { form })
      if (answer.lines.length) onTake(answer.lines)
      setRead({ lines: answer.lines.length, bad: answer.bad, ignored: answer.ignored })
    } catch (error) {
      const columns = error instanceof ErpError ? (error.more.columns as string[] | undefined) : undefined
      setFailed(columns?.length ? problems("missingColumns", { columns: columns.join(", ") }) : problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 md:p-5" data-testid="opening-file">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("text")}{replaces ? ` ${t("replaces")}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void blank()} data-testid="opening-blank"><Download className="size-4" aria-hidden /> {t("blank")}</Button>
          <Button asChild variant="outline" size="sm">
            <label className={busy ? "pointer-events-none opacity-60" : "cursor-pointer"}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileUp className="size-4" aria-hidden />} {t("pick")}
              <input type="file" accept=".xlsx,.csv" className="sr-only" onChange={(event) => void picked(event)} data-testid="opening-pick" />
            </label>
          </Button>
        </div>
      </div>
      {failed && <p className="text-sm text-destructive" role="alert" data-testid="opening-failed">{failed}</p>}
      {read && (
        <div className="space-y-2 text-sm" role="status" data-testid="opening-read">
          <p className="font-medium">{t("taken", { count: read.lines })}</p>
          {read.ignored.length > 0 && <p className="text-muted-foreground">{problems("ignored", { names: read.ignored.join(", ") })}</p>}
          {read.bad.length > 0 && (
            <div className="relative overflow-x-auto rounded-lg border">
              <p className="border-b px-3 py-2 font-medium">{t("bad", { count: read.bad.length })}</p>
              <table className="w-full min-w-[24rem] text-sm" data-testid="opening-bad">
                <tbody>
                  {read.bad.slice(0, BAD_SHOWN).flatMap((row) => row.problems.map((problem, index) => (
                    <tr key={`${row.row}-${index}`} className="border-b last:border-b-0" data-row={row.row}>
                      <td className="px-3 py-1.5 tabular-nums">{problems("row")} {row.row}</td>
                      <td className="px-3 py-1.5">{problem.column}</td>
                      <td className="px-3 py-1.5">{problems(`problems.${problem.problem}`)}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
              {read.bad.length > BAD_SHOWN && <p className="px-3 py-2 text-muted-foreground">{t("badMore", { count: read.bad.length - BAD_SHOWN })}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
