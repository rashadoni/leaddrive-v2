"use client"

/**
 * One payment (owner 2026-12-27, docs/mockups/we-pay — «Давай, строй»): how it stands and what to do with it, the
 * supplier's own document, where to send the money, what was paid and everything that happened. The person who agrees and
 * the person who pays open the same page.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Ban, Copy, Paperclip, Pencil, Repeat, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { PANEL } from "@/components/invoices/board/kit"
import { CardWidget } from "@/components/invoices/card/card-widgets"
import { MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import { BILL_FILE_ACCEPT, billFileRefusal } from "@/lib/finance/bills"
import type { PayCard as Card } from "@/lib/finance/pay/card"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { AdvanceStrip } from "../bank/advance-strip"
import { askPay, LINK, PAY_API, PayRefused, Requisites, usePayWords } from "./kit"
import { OrderStrip } from "./order-strip"
import { PayCardHero, type HeroForm } from "./pay-card-hero"
import { PayFacts, PayHistory, PaymentsWidget } from "./pay-card-parts"
import { EQaimeSheet, PayDocument } from "./pay-document"
import { NoAccountYet, RequisitesForm } from "./requisites-form"

export function PayCardPage() {
  const words = usePayWords()
  const { t, refusal } = words
  const key = String(useParams()?.id ?? "")
  const router = useRouter()
  const { canWrite, canDelete } = useFinanceAccess()
  const [card, setCard] = useState<Card | null | "none" | "failed">(null)
  const [form, setForm] = useState<HeroForm | null>(null)
  const [asking, setAsking] = useState<"cancel" | "delete" | "hide" | null>(null)
  const [writing, setWriting] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const next = await askPay<Card>(`${PAY_API}/${key}`)
      if (mine === latest.current) setCard(next)
    } catch (error) {
      if (mine === latest.current) setCard((before) => (before && typeof before === "object" ? before : error instanceof PayRefused && error.status === 404 ? "none" : "failed"))
    }
  }, [key])
  useEffect(() => { void read() }, [read])

  if (card === null) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-72 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>
  if (typeof card === "string") return <div className="grid justify-items-center gap-4 py-20 text-center" data-testid="card-none"><p className="text-muted-foreground">{t(card === "none" ? "card.none" : "failed")}</p>{card === "failed" ? <Button variant="outline" onClick={() => { setCard(null); void read() }}>{t("again")}</Button> : <Button asChild variant="outline"><Link href="/finance/pay">{t("title")}</Link></Button>}</div>

  const { row } = card
  const bill = row.kind === "bill" ? row.key.slice(5) : null
  const again = () => { setForm(null); void read() }
  const press = async (act: () => Promise<unknown>, said: string, then: () => void = again) => { try { await act(); toast.success(said); then() } catch (error) { toast.error(refusal(error)) } }
  const move = (to: string) => askPay(`${PAY_API}/${row.key}/move`, "POST", { to })
  const consent = (answer: string, reason?: string) => askPay(`${PAY_API}/${row.key}/consent`, "POST", { answer, reason })
  const editable = canWrite && (row.kind === "eqaime" || (row.group !== "off" && !(row.kind === "order" && !["new", "ask", "no"].includes(row.group))))
  const cancellable = canWrite && row.kind !== "eqaime" && row.paid <= 0 && !["paid", "off"].includes(row.group)
  const attach = async (file: File) => {
    const wrong = billFileRefusal(file)
    if (wrong) return void toast.error(t(`refused.${wrong}`))
    const body = new FormData()
    body.append("file", file)
    const response = await fetch(`/api/finance/payables/${bill}/files`, { method: "POST", body })
    if (!response.ok) { const answer = await response.json().catch(() => ({})) as { code?: string }; return void toast.error(answer.code && t.has(`refused.${answer.code}`) ? t(`refused.${answer.code}`) : t("refused.other")) }
    toast.success(t("document.attached"))
    void read()
  }
  const more = ([
    { id: "again", label: t("more.again"), sub: t("more.againText"), icon: <Copy />, onClick: () => router.push(`/finance/pay/new?copy=${row.key}`), hidden: !canWrite || row.kind === "eqaime" },
    { id: "monthly", label: t("more.monthly"), sub: t("more.monthlyText"), icon: <Repeat />, onClick: () => router.push(row.group === "paid" || !row.dueDate ? `/finance/pay/new?copy=${row.key}&monthly=1` : `/finance/pay/new?of=${row.key}&monthly=1`), hidden: !canWrite || row.kind !== "bill" || !!card.monthlyId || row.group === "off" },
    { id: "attach", label: t("document.attach"), sub: t("more.attachText"), icon: <Paperclip />, onClick: () => picker.current?.click(), hidden: !canWrite || !bill },
    { id: "hide", label: t("more.hide"), sub: t("more.hideText"), icon: <Ban />, onClick: () => setAsking("hide"), hidden: !canWrite || row.kind !== "eqaime", testId: "more-hide" },
    { id: "cancel", label: t("more.cancel"), sub: t("more.cancelText"), icon: <Ban />, onClick: () => setAsking("cancel"), danger: true, testId: "more-cancel", hidden: !cancellable },
    { id: "delete", label: t("more.delete"), sub: t("more.deleteText"), icon: <Trash2 />, onClick: () => setAsking("delete"), danger: true, testId: "more-delete", hidden: !canDelete || !bill },
  ] satisfies (MoreItem & { hidden?: boolean })[]).filter((item) => !("hidden" in item && item.hidden))
  const file = card.files[0]
  const document = file && bill ? <PayDocument source={{ name: file.name, mime: file.mime, url: `/api/finance/payables/${bill}/files/${file.id}` }} />
    : card.eqaime ? card.eqaime.pdf ? <PayDocument source={{ name: `${card.eqaime.number}.pdf`, mime: "application/pdf", url: `/api/finance/e-qaime/${card.eqaime.id}/pdf` }} /> : <EQaimeSheet invoice={card.eqaime} />
    : null

  return (
    <div className="grid gap-4 @container" data-testid="pay-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-2 text-base"><Link href="/finance/pay" data-testid="card-back"><ArrowLeft aria-hidden /><span className="max-[640px]:hidden">{t("title")}</span><span className="min-[641px]:hidden">{t("back")}</span></Link></Button>
        <span className="max-[480px]:hidden"><HelpButton slug="finance-bills" variant="label" /></span>
        {editable && row.kind !== "eqaime" && <Button asChild variant="outline" className="h-11 !rounded-xl text-base"><Link href={`/finance/pay/new?of=${row.key}`} data-testid="card-edit"><Pencil aria-hidden />{t("edit")}</Link></Button>}
        <MoreActions className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap text-base" items={more} />
      </div>

      <PayCardHero card={card} form={form} canWrite={canWrite} onForm={setForm} onDone={again} onConsent={(answer, reason) => press(() => consent(answer, reason), t(`consent.${answer === "yes" ? "given" : answer === "no" ? "refusedNow" : answer === "back" ? "back" : "reminded"}`))} onSend={() => press(() => move("send"), t("form.added"))} onRestore={() => press(() => move("restore"), t("card.restored"))} />

      {card.advance && bill && <AdvanceStrip advance={card.advance} kind="bill" id={bill} owed={row.balance} draft={row.group === "new"} canUse={canWrite} onUsed={again} />}

      {card.purchase && bill && <OrderStrip purchase={card.purchase} billId={bill} currency={row.currency} canWrite={canWrite} open={!["paid", "off"].includes(row.group)} onDone={again} />}

      <div className="grid gap-4 @[900px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* On a computer the facts fill the column under the document; on a phone they come after where to send the money. */}
        <div className="contents @[900px]:grid @[900px]:min-w-0 @[900px]:grid-rows-[1fr_auto] @[900px]:gap-4">
        <section aria-label={t("document.name")} className={cn("grid justify-items-center gap-4 rounded-[22px] bg-[#dedad6] p-3 @container @[600px]:p-4 dark:bg-black/40", document && "content-start")}>
          {document ?? (
            <div className="grid min-h-[240px] w-full max-w-[680px] content-center justify-items-center gap-3 rounded-2xl bg-card p-6 text-center" data-testid="no-document">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/documents/archive.svg" alt="" className="h-12 w-12" /><b className="text-xl font-semibold">{t("document.none")}</b>
              {bill && canWrite && <><p className="max-w-[44ch] text-sm text-muted-foreground">{t("document.noneText")}</p><Button variant="outline" className="h-11 !rounded-xl" data-testid="attach" onClick={() => picker.current?.click()}><Paperclip aria-hidden />{t("document.attach")}</Button></>}
            </div>
          )}
          {card.files.length > 1 && bill && <ul className="flex w-full max-w-[680px] flex-wrap gap-x-4 gap-y-1 px-1 text-sm">{card.files.slice(1).map((one) => <li key={one.id}><a className={LINK} href={`/api/finance/payables/${bill}/files/${one.id}`} target="_blank" rel="noreferrer">{one.name}</a></li>)}</ul>}
        </section>
        <PayFacts card={card} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 [&>*:last-child]:grow">
          {row.group !== "paid" && row.group !== "off" && (
            <CardWidget className="@[760px]:p-6" titleClassName="text-xl" testId="card-requisites" icon="/icons/accounting/bank.svg" title={t("requisites.title")} action={canWrite && row.party.companyId && !writing && (card.requisites.account || card.requisites.voen) ? <Button variant="outline" className="h-10 !rounded-xl" onClick={() => setWriting(true)}>{t("change")}</Button> : undefined}>
              {writing && row.party.companyId ? <RequisitesForm companyId={row.party.companyId} card={card.requisites} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); void read() }} />
                : <Requisites card={card.requisites} row={row} missing={<NoAccountYet companyId={row.party.companyId} payKey={row.key} onSaved={() => void read()} />} />}
            </CardWidget>
          )}
          <PaymentsWidget card={card} canDelete={canDelete} onTakeBack={(payment) => press(() => askPay(`${PAY_API}/${row.key}/payments/${payment.id}`, "DELETE"), t("pay.takenBack"))} />
        </div>
      </div>
      {bill ? <AdvisorRecordWidget entityType="bill" entityId={bill} /> : row.kind === "order" && <AdvisorRecordWidget entityType="payment_order" entityId={row.key.slice(6)} />}
      {card.notes && <section className={cn(PANEL, "p-6")}><h2 className="mb-1 text-xl font-bold">{t("facts.notes")}</h2><p className="whitespace-pre-line [overflow-wrap:anywhere]">{card.notes}</p></section>}
      <PayHistory card={card} />

      <input ref={picker} type="file" hidden accept={BILL_FILE_ACCEPT} data-testid="attach-input" onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) void attach(chosen); event.target.value = "" }} />
      <ConfirmDialog open={asking === "cancel"} onOpenChange={(open) => { if (!open) setAsking(null) }} title={t("more.cancelAsk")} description={t("more.cancelText")} confirmLabel={t("more.cancel")} onConfirm={() => press(() => move("cancel"), t("card.cancelled"))} />
      <ConfirmDialog open={asking === "hide"} onOpenChange={(open) => { if (!open) setAsking(null) }} title={t("more.hideAsk")} description={t("more.hideText")} confirmLabel={t("more.hide")} confirmVariant="default" onConfirm={() => press(() => move("hide"), t("card.hidden"), () => router.push("/finance/pay"))} />
      <ConfirmDialog open={asking === "delete"} onOpenChange={(open) => { if (!open) setAsking(null) }} title={t("more.deleteAsk", { number: row.number })} description={t(row.paid > 0 ? "more.deletePaid" : "more.deleteText")} confirmLabel={t("more.delete")} onConfirm={() => press(() => askPay(`/api/finance/payables/${bill}`, "DELETE"), t("card.deleted"), () => router.push("/finance/pay"))} />
    </div>
  )
}
