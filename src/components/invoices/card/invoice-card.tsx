"use client"

/**
 * One invoice (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»): how it stands and what to do with it, the
 * document as the customer reads it, its payments, its reminders, its link and everything that happened.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft, Ban, Copy, Download, FileText, Pencil, Trash2, Workflow } from "lucide-react"
import { toast } from "sonner"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { AdvanceStrip } from "@/components/finance/bank/advance-strip"
import { EQaimeStrip } from "@/components/finance/e-qaime/send/strip"
import { InvoiceProtocolCheck } from "@/components/contracts/invoice-protocol-check"
import { ConfirmDialog, DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import { checkPermission, type Role } from "@/lib/permissions"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { cn } from "@/lib/utils"
import { holdsReminders } from "@/lib/invoices/answers"
import type { InvoiceAct } from "../board/actions"
import { askInvoices, InvoiceRefused, useInvoiceWords } from "../board/kit"
import { InvoiceChain } from "../invoice-chain"
import { InvoiceSheet } from "../invoice-sheet"
import { InvoiceBooks, InvoiceShipment, useInvoiceWork } from "../invoice-shipment"
import { KeepGoods } from "@/components/products/keep-goods"
import { CardFacts, CardHistory } from "./card-history"
import { CardHero } from "./card-hero"
import type { ReminderChat } from "@/lib/invoices/whatsapp/chat"
import { ChatWidget, LinkWidget, PaymentsWidget, PlanWidget, type PayLink } from "./card-widgets"
import { cardAnswer, cardStanding, cardState, sheetOf, type CardInvoice, type CardPayment } from "./model"

export function InvoiceCard() {
  const words = useInvoiceWords()
  const { t, money, refusal } = words
  const documents = useTranslations("contractDocuments")
  const invoiceId = String(useParams()?.id ?? "")
  const router = useRouter()
  const params = useSearchParams()
  const { data: session } = useSession()
  const user = session?.user as { organizationId?: string; role?: string } | undefined
  const { canWrite, canDelete } = useInvoiceAccess()
  const books = useInvoiceWork(invoiceId)

  const [invoice, setInvoice] = useState<CardInvoice | null | "none" | "failed">(null)
  const [link, setLink] = useState<PayLink | null>(null)
  const [act, setAct] = useState<InvoiceAct | null>(null)
  const [asking, setAsking] = useState<"cancel" | "delete" | null>(null)
  const [takingOff, setTakingOff] = useState<CardPayment | null>(null)
  const [busy, setBusy] = useState(false)
  const [chain, setChain] = useState(false)
  const [reload, setReload] = useState(0)
  const [chat, setChat] = useState<ReminderChat | null>(null)

  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try {
      const next = await askInvoices<CardInvoice>(`/api/v1/invoices/${invoiceId}`)
      if (mine !== asked.current) return
      setInvoice(next)
      setReload((before) => before + 1)
      if (next.reminders?.some((one) => one.channel === "whatsapp" && one.status !== "opened")) askInvoices<ReminderChat | null>(`/api/v1/invoices/${invoiceId}/whatsapp-chat`).then((answer) => { if (mine === asked.current) setChat(answer) }, () => {})
      askInvoices<PayLink>(`/api/v1/invoices/${invoiceId}/pay-link`).then((answer) => { if (mine === asked.current) setLink(answer) }, () => {})
    } catch (error) {
      if (mine === asked.current) setInvoice((before) => (before && typeof before === "object" ? before : error instanceof InvoiceRefused && error.status === 404 ? "none" : "failed"))
    }
  }, [invoiceId])
  useEffect(() => { void read() }, [read])

  // «Yoxla və göndər» of the form lands here: the invoice is a draft until its letter is taken. The address forgets it, or a reload would ask again.
  const loaded = !!invoice && typeof invoice === "object"
  // «Xatırlat» of a late month («Hər ay») lands here the same way.
  const formAsked = params?.get("send") === "1" ? "send" : params?.get("remind") === "1" ? "remind" : params?.get("pay") === "1" ? "pay" : null
  useEffect(() => {
    if (!formAsked || !loaded) return
    if (canWrite) setAct(formAsked)
    window.history.replaceState(null, "", window.location.pathname)
  }, [formAsked, loaded, canWrite])

  if (invoice === null) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-72 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>
  if (typeof invoice === "string") return <div className="grid justify-items-center gap-4 py-20 text-center" data-testid="card-none"><p className="text-muted-foreground">{t(invoice === "none" ? "card.none" : "failed")}</p>{invoice === "failed" ? <Button variant="outline" onClick={() => { setInvoice(null); void read() }}>{t("again")}</Button> : <Button asChild variant="outline"><Link href="/invoices">{t("title")}</Link></Button>}</div>

  const state = cardState(invoice)
  const stands = cardStanding(invoice, state.group)
  const answer = cardAnswer(invoice, chat)
  const inBooks = books.data?.work.inBooks === true
  const again = () => { setAct(null); void read(); if (books.data) void books.read() }
  const setStatus = async (status: "draft" | "sent" | "cancelled"): Promise<void> => {
    setBusy(true)
    try { await askInvoices(`/api/v1/invoices/${invoice.id}`, "PUT", { status }); again() } finally { setBusy(false) }
  }
  const restore = () => void setStatus(invoice.sentAt ? "sent" : "draft").then(() => { toast.success(t("card.restored")) }, (error) => toast.error(refusal(error)))
  const copyLink = async () => {
    if (!link?.url) return void toast.error(link?.held ? t("link.held", { number: link.held.contractNumber }) : t("link.failed"))
    // A browser that gives no clipboard still lets the person take it by hand.
    try { await navigator.clipboard.writeText(link.url); toast.success(t("link.copied")) } catch { window.prompt(t("link.copy"), link.url) }
  }
  const duplicate = async () => {
    try { const copy = await askInvoices<{ id: string }>(`/api/v1/invoices/${invoice.id}/duplicate`, "POST"); router.push(`/invoices/${copy.id}`) } catch (error) { toast.error(refusal(error)) }
  }
  // An invoice of a contract gets a real act — a document of the contract with its own lines and status; its open act is
  // returned instead of a second one. Without a contract — the printable page.
  const makeAct = async () => {
    const contractId = invoice.contract?.id
    if (!contractId) return void window.open(`/api/v1/invoices/${invoice.id}/act?format=html`, "_blank")
    try {
      const made = await askInvoices<{ id: string }>(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents`, "POST", { kind: "acceptance_act", invoiceId: invoice.id })
      router.push(`/contracts/${contractId}/documents/${made.id}`)
    } catch { toast.error(documents("errCreate")) }
  }
  const pdf = (stamp: boolean) => `/api/v1/invoices/${invoice.id}/pdf?format=pdf${stamp ? "&stamp=true" : ""}`
  const mayCancel = canWrite && !books.data && invoice.paidAmount <= 0 && (state.group === "late" || state.group === "wait")
  const more = ([
    { id: "copy", label: t("more.duplicate"), sub: t("more.duplicateText"), icon: <Copy />, onClick: () => void duplicate(), hidden: !canWrite },
    { id: "bare", label: t("more.bare"), sub: t("more.bareText"), icon: <Download />, onClick: () => void window.open(pdf(false), "_blank") },
    { id: "act", label: t("more.act"), sub: t(invoice.contract ? "more.actContract" : "more.actText"), icon: <FileText />, onClick: () => void makeAct(), testId: "more-act", hidden: !!invoice.contract && !canWrite },
    { id: "chain", label: t("more.chain"), sub: t("more.chainText"), icon: <Workflow />, onClick: () => setChain(true), testId: "more-chain", hidden: !invoice.chain || !canWrite },
    { id: "cancel", label: t("more.cancel"), sub: t("more.cancelText"), icon: <Ban />, onClick: () => setAsking("cancel"), danger: true, testId: "invoice-cancel", hidden: !mayCancel },
    { id: "delete", label: t(state.group === "draft" ? "more.deleteDraft" : "more.delete"), sub: t("more.deleteText"), icon: <Trash2 />, onClick: () => setAsking("delete"), danger: true, testId: "invoice-delete", hidden: !canDelete },
  ] satisfies (MoreItem & { hidden?: boolean })[]).filter((item) => !("hidden" in item && item.hidden))
  // The page is laid out by its own width: the menu beside it may be open or folded.
  const plan = <PlanWidget invoice={invoice} state={state} answered={!!answer} held={holdsReminders(stands)} canWrite={canWrite} mayForAll={checkPermission((user?.role ?? "viewer") as Role, "settings", "write")} onSaved={() => void read()} />
  const owes = state.group === "late" || state.group === "wait" || state.group === "draft"

  return (
    <div className="grid gap-4 @container" data-testid="invoice-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-2 text-[15px]"><Link href="/invoices" data-testid="card-back"><ArrowLeft aria-hidden /><span className="max-[640px]:hidden">{t("title")}</span><span className="min-[641px]:hidden">{t("back")}</span></Link></Button>
        <MadeThrough type="invoice" id={invoice.id} />
        <HelpButton slug="invoice-detail" variant="label" />
        <span aria-hidden className="hidden basis-full max-[640px]:block" />
        <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:flex-1 max-[640px]:px-3"><a href={pdf(true)} target="_blank" rel="noreferrer"><Download aria-hidden />PDF</a></Button>
        {canWrite && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:flex-1 max-[640px]:px-3"><Link href={`/invoices/${invoice.id}/edit`} data-testid="card-edit"><Pencil aria-hidden />{t("edit")}</Link></Button>}
        <MoreActions className="!flex-none max-[640px]:!flex-1" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3" items={more} />
      </div>

      <CardHero invoice={invoice} state={state} stands={stands} answer={answer} act={act} canWrite={canWrite} inBooks={inBooks} restorable={canWrite && !books.data && invoice.status === "cancelled"} busy={busy} onAct={setAct} onDone={again} onCopyLink={() => void copyLink()} onActDocument={() => void makeAct()} onRestore={restore} onDuplicate={() => void duplicate()} onAskPaper={() => void setStatus("sent").then(() => { toast.success(t("card.markedSent")) }, (error) => toast.error(refusal(error)))} />

      {invoice.advance && owes && !inBooks && <AdvanceStrip advance={invoice.advance} kind="invoice" id={invoice.id} owed={invoice.balanceDue} draft={state.group === "draft"} canUse={canWrite} onUsed={again} />}

      <EQaimeStrip invoice={invoice} />

      {/* The books know both: what came for it and what was shipped (ERP card 036); without them — the shipment alone. */}
      {books.data ? <InvoiceBooks invoiceId={invoice.id} books={books.data} state={invoice.status} onChanged={() => { void read(); void books.read() }} /> : books.without && <InvoiceShipment invoiceId={invoice.id} />}
      {state.group !== "draft" && invoice.status !== "cancelled" && <KeepGoods kind="invoice" id={invoice.id} />}
      {invoice.contract && <InvoiceProtocolCheck invoiceId={invoice.id} contractId={invoice.contract.id} items={invoice.items.map((line) => ({ productId: line.productId ?? null, name: line.name, unitPrice: Number(line.unitPrice) }))} onRecorded={() => setReload((before) => before + 1)} />}
      <AdvisorRecordWidget entityType="invoice" entityId={invoice.id} orgId={user?.organizationId} collapsed />

      <div className="grid gap-4 @[1010px]:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
        <section aria-label={t("card.sheet")} className="grid justify-items-center rounded-[22px] bg-[#dedad6] p-3 @container @[760px]:p-6 dark:bg-black/40"><InvoiceSheet invoice={sheetOf(invoice, state.customer)} seller={invoice.seller ?? null} /></section>
        <div className={cn("grid content-start gap-4 @[640px]:grid-cols-2 @[1010px]:grid-cols-1 @[1010px]:content-stretch", owes ? (chat?.messages.length ? "@[1010px]:[grid-template-rows:auto_auto_auto_1fr]" : "@[1010px]:[grid-template-rows:auto_auto_1fr]") : "@[1010px]:[grid-template-rows:auto_1fr]")}>
          <PaymentsWidget invoice={invoice} state={state} canPay={canWrite && !inBooks} canTakeOff={canDelete && !inBooks} onPay={() => { setAct("pay"); window.scrollTo?.({ top: 0, behavior: "smooth" }) }} onTakeOff={setTakingOff} />
          {owes && plan}
          {owes && !!chat?.messages.length && <ChatWidget chat={chat} />}
          <LinkWidget link={link} onCopy={() => void copyLink()} className={cn(owes && !chat?.messages.length && "@[640px]:col-span-2 @[1010px]:col-span-1")} />
        </div>
      </div>
      <CardFacts invoice={invoice} state={state} />
      {chain && <section className="rounded-[22px] bg-card p-5 shadow-sm"><InvoiceChain invoiceId={invoice.id} documentLanguage={invoice.documentLanguage} /></section>}
      <CardHistory invoice={invoice} reload={reload} />

      <ConfirmDialog open={asking === "cancel"} onOpenChange={(open) => { if (!open) setAsking(null) }} title={t("more.cancelAsk", { number: invoice.invoiceNumber })} description={t("more.cancelWhat")} confirmLabel={t("more.cancel")}
        onConfirm={async () => { try { await setStatus("cancelled") } catch (error) { throw new Error(refusal(error)) } toast.success(t("more.cancelled"), { duration: 8000, action: { label: t("undo"), onClick: restore } }) }} />
      <DeleteConfirmDialog open={asking === "delete"} onOpenChange={(open) => { if (!open) setAsking(null) }} itemName={invoice.invoiceNumber}
        onConfirm={async () => { try { await askInvoices(`/api/v1/invoices/${invoice.id}`, "DELETE") } catch (error) { throw new Error(refusal(error)) } router.push("/invoices") }} />
      <ConfirmDialog open={!!takingOff} onOpenChange={(open) => { if (!open) setTakingOff(null) }} title={t("payments.takeOffAsk", { sum: takingOff ? money(takingOff.amount, invoice.currency) : "" })} description={t("payments.takeOffText")} confirmLabel={t("payments.takeOff")}
        onConfirm={async () => { if (!takingOff) return; try { await askInvoices(`/api/v1/invoices/${invoice.id}/payments/${takingOff.id}`, "DELETE") } catch (error) { throw new Error(refusal(error)) } setTakingOff(null); again() }} />
    </div>
  )
}
