"use client"

/** A page of a payment (ERP card 032): a new one, or the one that is written — in the look this person works in. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { currencyPaymentAddress } from "@/components/erp/currency-parts"
import { GO } from "@/components/erp/payment-parts"
import { PaymentSheet } from "@/components/erp/payment-sheet"
import { kindOfPage, paymentPage, usePayment, usePaymentStart, type Asked, type PaymentStart } from "@/components/erp/payment-state"
import { PaymentSteps, PaymentText } from "@/components/erp/payment-steps"
import { LookSwitch, useLook, type Look } from "@/components/erp/work-parts"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { MoneyJournalName, MoneyKind } from "@/lib/erp/money-documents"
import type { PaymentCard } from "@/lib/erp/payments-store"
import { cn } from "@/lib/utils"

function BackToJournal({ journal }: { journal: MoneyJournalName }) {
  const t = useTranslations("erpWork.money.journal")
  return <Link href={`/accounting/${journal}`} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="back-to-journal"><ArrowLeft className="size-4" aria-hidden /> {t(`${journal}.title`)}</Link>
}

export function PaymentPage({ journal }: { journal: MoneyJournalName }) {
  const t = useTranslations("erpWork.payment")
  const params = useParams<{ way: string; id: string }>()
  const query = useSearchParams()
  const router = useRouter()
  const [look, setLook] = useLook()
  const kind = kindOfPage(journal, params?.way)
  const id = params?.id && params.id !== "new" ? params.id : null
  const asked: Asked = {
    organization: query?.get(ORGANIZATION_PARAM) ?? "", operation: query?.get("operation") ?? "", account: query?.get("account") ?? "", counterpartyId: query?.get("counterparty") ?? "", counterpartyName: query?.get("name") ?? "", rest: query?.get("rest") ?? "",
    to: query?.get("to") ?? "", sum: query?.get("sum") ?? "", then: query?.get("then") ?? "", against: query?.get("against") ?? "",
  }
  const { data, failed, take } = usePaymentStart(kind ?? "bank_out", id, asked.organization, id ? {} : { invoice: query?.get("invoice") ?? "", line: query?.get("line") ?? "", crmInvoice: query?.get("crmInvoice") ?? "", crmPayment: query?.get("crmPayment") ?? "" })
  /** A payment in currency has a page of its own (card 047j). */
  const inCurrency = Boolean(data?.saved?.currency)
  useEffect(() => { if (inCurrency && id) router.replace(currencyPaymentAddress(id)) }, [id, inCurrency, router])
  if (!kind || !data || !look || inCurrency) {
    return (
      <div className="flex-1 space-y-4 p-4 md:p-6">
        <BackToJournal journal={journal} />
        {failed || !kind ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="payment-failed">{failed || t("noPage")}</p> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>}
      </div>
    )
  }
  return <PaymentOpen key={`${id ?? "new"}|${asked.operation}|${asked.counterpartyId}|${data.start.based?.documentId ?? data.start.line?.id ?? data.start.crm?.invoice.id ?? ""}`} journal={journal} kind={kind} start={data.start} saved={data.saved} asked={asked} look={look} setLook={setLook} fresh={query?.get("posted") === "1"} take={take} />
}

function PaymentOpen({ journal, kind, start, saved, asked, look, setLook, fresh, take }: {
  journal: MoneyJournalName; kind: MoneyKind; start: PaymentStart; saved: PaymentCard | null; asked: Asked; look: Look; setLook: (look: Look) => void; /** It was posted a moment ago. */ fresh: boolean; take: (saved: PaymentCard) => Promise<void>
}) {
  const t = useTranslations("erpWork.money.journal")
  const router = useRouter()
  const work = usePayment({ kind, start, saved, asked, onSaved: (card) => (saved ? take(card) : undefined) })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!saved)
  const page = `/accounting/${journal}`
  const looks = <LookSwitch look={look} onChange={setLook} />
  const done = (id: string, posted: boolean) => {
    // A new one is opened on its own page; a draft is put away, as in the warehouse.
    if (!posted) router.push(page)
    // The deposit account was filled for a payment that waits: back to it (card 040a).
    else if (!saved && asked.then) router.push(paymentPage("bank_out", asked.then))
    else if (saved) { setEditing(false); router.replace(`${paymentPage(kind, id)}?posted=1`) }
    else router.replace(`${paymentPage(kind, id)}?posted=1`)
  }
  return (
    <>
      {look === "sheet" ? (
        <PaymentSheet work={work} looks={looks} back={{ href: page, label: t(`${journal}.sheet`) }} onPress={(action) => void work.press(action)} onWrite={async (how, then) => {
          const card = await work.write(how)
          if (!card) return
          if (then === "close") router.push(page)
          else if (!saved) router.replace(paymentPage(kind, card.id))
        }} />
      ) : (
        <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="payment-page">
          <BackToJournal journal={journal} />
          {saved && !editing ? <PaymentText work={work} looks={looks} fresh={fresh} onEdit={() => setEditing(true)} /> : <PaymentSteps work={work} looks={looks} onDone={done} />}
        </div>
      )}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}
