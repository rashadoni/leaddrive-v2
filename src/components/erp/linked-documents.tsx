"use client"

/**
 * «Связанные документы» (rule D-1.1, ERP card 016): the tree a document stands in — the CRM invoice or the first
 * document, and under each what was made from it. It only reads.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, CircleDashed, FileText, Loader2, Trash2, X } from "lucide-react"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { ADVANCE_INVOICE_KIND, BOOK_PAGES, documentDateText, hasSums, OPERATION_KIND, type DocumentKind } from "@/lib/erp/documents"
import type { LinkedDocument } from "@/lib/erp/linked-documents-store"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { cn } from "@/lib/utils"

const STATE_ICON = { draft: CircleDashed, posted: Check, marked: Trash2 } as const

export function LinkedDocuments({ kind, id, version, onClose }: { kind: DocumentKind; id: string; version: string; onClose: () => void }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [linked, setLinked] = useState<LinkedDocument[] | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ linked: LinkedDocument[] }>(`/documents/${kind}/${id}/linked`)
      .then((answer) => { if (live) { setLinked(answer.linked); setFailed("") } })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  // `version`: the document was written again, its place in the tree may be another.
  }, [id, kind, problemText, version])
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5" aria-label={t("commands.linked")} data-testid="linked-documents">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("commands.linked")}</h2>
        <Button variant="ghost" size="sm" onClick={onClose} data-testid="linked-close"><X className="size-4" aria-hidden /> {t("pick.close")}</Button>
      </div>
      {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
      {!linked && !failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />}
      {linked && (
        <ul className="divide-y text-sm">
          {linked.map((one) => {
            const Icon = one.state ? STATE_ICON[one.state] : FileText
            const name = t("linked.named", { kind: one.kind === OPERATION_KIND ? t("linked.reversal") : t(`kinds.${one.kind}` as never), number: one.number, date: one.kind === "invoice" ? one.date.split("-").reverse().join(".") : documentDateText(one.date) })
            return (
              <li key={`${one.kind}-${one.id}`} className={cn("flex items-center gap-2 py-2", one.state === "marked" && "text-muted-foreground line-through")} style={{ paddingLeft: `${one.depth * 1.5}rem` }}
                data-linked={one.id} data-depth={one.depth}>
                <Icon className={cn("size-4 shrink-0", one.state === "posted" ? "text-emerald-600" : "text-muted-foreground")} aria-label={one.state ? t(`states.${one.state}`) : undefined} />
                {one.current
                  ? <span className="font-semibold" aria-current="true">{name}</span>
                  : <Link href={one.kind === "invoice" ? `/invoices/${one.id}` : `${BOOK_PAGES[one.kind]}/${one.id}`} className="hover:underline">{name}</Link>}
                {one.total !== null && one.kind !== OPERATION_KIND && (one.kind === "invoice" || isMoneyKind(one.kind) || one.kind === ADVANCE_INVOICE_KIND || hasSums(one.kind)) && <span className="ml-auto whitespace-nowrap tabular-nums text-muted-foreground">{formatFigure(one.total, SCALE.money)} {one.currency}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
