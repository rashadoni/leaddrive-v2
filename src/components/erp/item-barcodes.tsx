"use client"

/**
 * «Ştrixkodlar» of an item (ERP card 047e, rules B-611, B-615): the codes it has, one more by the scanner or by hand, one of
 * the company's own for what came without any, and its label. The list is the cash desk's too.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2, Plus, Printer, Trash2 } from "lucide-react"
import { BarcodeBars } from "@/components/erp/barcode-bars"
import { LABELS_PAGE } from "@/components/erp/labels"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { ItemCode } from "@/lib/erp/barcodes-store"
import { listenToScanner } from "@/lib/client/scanner"

interface Answer { codes: ItemCode[]; mayWrite: boolean }

export function ItemBarcodes({ itemId }: { itemId: string }) {
  const t = useTranslations("erpWork.codes")
  const problemText = useErpProblem()
  const { day } = useDays()
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [typed, setTyped] = useState("")
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (ask: () => Promise<Answer>) => {
    setBusy(true)
    try {
      setAnswer(await ask())
      setFailed("")
      return true
    } catch (error) {
      setFailed(error instanceof ErpError && error.code === "CODE_TAKEN" ? t("taken", { name: String(error.more.name ?? "") }) : problemText(error))
      return false
    } finally {
      setBusy(false)
    }
  }, [problemText, t])
  useEffect(() => { void run(() => warehouseRequest<Answer>(`/barcodes?item=${encodeURIComponent(itemId)}`)) }, [itemId, run])
  const give = useCallback(async (code: string) => { if (await run(() => warehouseRequest<Answer>("/barcodes", { method: "POST", body: { itemId, code } }))) setTyped("") }, [itemId, run])
  const mayWrite = answer?.mayWrite === true
  useEffect(() => (mayWrite ? listenToScanner((code) => void give(code)) : undefined), [give, mayWrite])
  const submit = (event: FormEvent) => { event.preventDefault(); if (typed.trim()) void give(typed.trim()) }
  if (!answer) return failed ? <p className="text-sm text-destructive" role="alert">{failed}</p> : <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("title")} />
  return (
    <section className="@container space-y-4 rounded-xl border bg-card p-4 md:p-6" data-testid="item-barcodes">
      <div><h2 className="text-lg font-bold">{t("title")}</h2><p className="text-sm text-muted-foreground">{t(answer.codes.length ? "text" : "none")}</p></div>
      {answer.codes.length > 0 && (
        <ul className="grid gap-3 @[34rem]:grid-cols-2">
          {answer.codes.map((one) => (
            <li key={one.code} className="flex items-center gap-3 rounded-2xl border p-3" data-testid={`code-${one.code}`}>
              <BarcodeBars code={one.code} className="h-14 w-32 shrink-0 rounded-lg p-1" />
              <span className="min-w-0 flex-1 leading-snug"><b className="block">{t(one.own ? "own" : "trade")}</b><span className="text-sm text-muted-foreground">{t("since", { day: day(one.since) })}</span></span>
              {mayWrite && <Button size="icon" variant="ghost" className="size-11 text-muted-foreground" disabled={busy} onClick={() => void run(() => warehouseRequest<Answer>(`/barcodes?item=${encodeURIComponent(itemId)}&code=${encodeURIComponent(one.code)}`, { method: "DELETE" }))} aria-label={`${t("remove")}: ${one.code}`} title={t("remove")} data-testid={`code-remove-${one.code}`}><Trash2 className="size-4.5" aria-hidden /></Button>}
            </li>
          ))}
        </ul>
      )}
      {mayWrite && (
        <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1 basis-56"><Input value={typed} maxLength={64} inputMode="numeric" onChange={(event) => setTyped(event.target.value)} placeholder={t("typeHere")} aria-label={t("typeHere")} className="h-11 rounded-xl tabular-nums" data-testid="code-typed" autoComplete="off" /><p className="mt-1 text-xs text-muted-foreground">{t("orScan")}</p></div>
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy || !typed.trim()} data-testid="code-add"><Plus className="size-4" aria-hidden /> {t("add")}</Button>
        </form>
      )}
      {failed && <p className="text-sm font-semibold text-destructive" role="alert" data-testid="code-failed">{failed}</p>}
      <div className="flex flex-wrap gap-2 border-t pt-4">
        {mayWrite && !answer.codes.some((one) => one.own) && <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void run(() => warehouseRequest<Answer>("/barcodes", { method: "POST", body: { itemId, own: true } }))} data-testid="code-own">{t("makeOwn")}</Button>}
        {mayWrite && <Button asChild variant="outline" className="min-h-11"><Link href={`${LABELS_PAGE}?items=${encodeURIComponent(itemId)}`} data-testid="code-label"><Printer className="size-4" aria-hidden /> {t("label")}</Link></Button>}
      </div>
    </section>
  )
}
