"use client"

/** A page of «Записано вручную» (ERP card 027): a new entry by hand, a new storno, or the one that is written. */
import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { BackToList, ManualOperation } from "@/components/erp/operation-manual"
import { ReversalOperation } from "@/components/erp/operation-reversal"
import { useOperationStart } from "@/components/erp/operation-state"
import { useLook } from "@/components/erp/work-parts"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { OperationType } from "@/lib/erp/operations"

export function OperationPage({ type }: { /** Of a new one; a written one says itself what it is. */ type?: OperationType }) {
  const t = useTranslations("erpWork.operations")
  const id = (useParams()?.id as string | undefined) ?? null
  const query = useSearchParams()
  const [look, setLook] = useLook()
  const { data, failed, take } = useOperationStart(type ? null : id)
  if (!data || !look) {
    return (
      <div className="flex-1 space-y-4 p-4 md:p-6">
        <BackToList />
        {failed ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="operation-failed">{failed}</p> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>}
      </div>
    )
  }
  const { saved } = data
  // A month of wages is «Кадры»'s to write and to take back (card 047d): here its entry is read.
  const start = saved?.wages ? { ...data.start, mayWrite: false } : data.start
  // A written one is opened on its own page: the new form does not turn into it under the hand.
  const props = { start, saved, organization: query?.get(ORGANIZATION_PARAM) ?? "", look, setLook, written: query?.get("written") === "1", onSaved: (card: NonNullable<typeof saved>) => { if (saved) take(card) } }
  if (saved?.wages) {
    return (
      <div className="flex-1">
        <p className="mx-4 mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border-2 border-primary/30 bg-card px-4 py-3 md:mx-6 md:mt-6" data-testid="operation-wages">{t("wages.text")} <Link href={`/accounting/wages?month=${saved.wages}`} className="inline-flex min-h-9 items-center font-semibold underline underline-offset-4">{t("wages.open")}</Link></p>
        <ManualOperation key={saved.id} {...props} />
      </div>
    )
  }
  return (type ?? saved?.type) === "reversal" ? <ReversalOperation key={saved?.id ?? "new"} {...props} wanted={query?.get("document") ?? ""} /> : <ManualOperation key={saved?.id ?? "new"} {...props} />
}
