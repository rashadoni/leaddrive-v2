"use client"

/** Budgets from Excel: the file is read first, every line says whether it is fine, and only then the good ones are written. */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Download, Loader2, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { sumText } from "@/components/record-card/look"
import type { FileRow } from "@/lib/procurement/budget/file"
import { budgetRequest, useBudgetRefusal, usePeriod } from "./parts"

export function BudgetFile({ open, onOpenChange, currency, onMade }: { open: boolean; onOpenChange: (open: boolean) => void; currency: string; onMade: () => void }) {
  const t = useTranslations("procurement.budgets"), locale = useLocale(), refusal = useBudgetRefusal(), period = usePeriod()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null), [read, setRead] = useState<{ rows: FileRow[]; good: number } | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState("")
  useEffect(() => { if (open) { setFile(null); setRead(null); setSaid("") } }, [open])
  const body = (one: File, apply: boolean) => { const form = new FormData(); form.set("file", one); if (apply) form.set("apply", "1"); return form }
  const pick = async (one: File | undefined) => {
    if (!one) return
    setBusy(true); setSaid(""); setRead(null); setFile(one)
    try { setRead(await budgetRequest("/budgets/file", "POST", body(one, false))) } catch (error) { setSaid(refusal(error)) } finally { setBusy(false) }
  }
  const write = async () => {
    if (!file) return
    setBusy(true); setSaid("")
    try { const { made } = await budgetRequest<{ made: number }>("/budgets/file", "POST", body(file, true)); toast.success(t("file.made", { count: made })); onOpenChange(false); onMade() } catch (error) { setSaid(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }} widthClassName="max-w-[44rem]">
      <DialogHeader><DialogTitle>{t("file.title")}</DialogTitle><DialogDescription>{t("file.text")}</DialogDescription></DialogHeader>
      <DialogContent>
        <div className="space-y-4" data-testid="budget-file">
          <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" aria-label={t("file.pick")} data-testid="budget-file-input" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = "" }} />
          <div className="flex flex-wrap gap-2.5"><Button type="button" variant={read ? "outline" : "default"} className="h-11 rounded-xl" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}{t(read ? "file.other" : "file.pick")}</Button><Button variant="outline" asChild className="h-11 rounded-xl"><a href={`/api/v1/procurement/budgets/file?lang=${locale}`}><Download className="mr-2 size-4" />{t("file.sample")}</a></Button></div>
          {said && <p className="font-medium text-destructive" role="alert" data-testid="budget-file-problem">{said}</p>}
          {read && <ul className="divide-y rounded-2xl border" data-testid="budget-file-rows">{read.rows.map((row) => (
            <li key={row.row} className="flex items-start gap-3 px-3.5 py-2.5">{row.problem ? <X className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden /> : <Check className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden />}<span className="min-w-0 flex-1"><b className="block [overflow-wrap:anywhere]">{row.department || t("file.row", { n: row.row })}</b><span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{row.category || t("anything")}{row.start && row.end && ` · ${period(row.start, row.end)}`}</span>{row.problem && <span className="block text-sm font-medium text-destructive">{t(`file.problem.${row.problem}`)}</span>}</span>{row.amount > 0 && <span className="shrink-0 font-semibold tabular-nums">{sumText(row.amount, currency, locale)}</span>}</li>
          ))}</ul>}
        </div>
      </DialogContent>
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("no")}</Button><Button type="button" disabled={busy || !read?.good} onClick={() => void write()} data-testid="budget-file-write">{t("file.write", { count: read?.good ?? 0 })}</Button></DialogFooter>
    </Dialog>
  )
}
