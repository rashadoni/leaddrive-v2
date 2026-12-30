"use client"

/**
 * The card of one purchase request (tasks 3.1–3.3), since 2026-12-28 in the look of the task and quote cards: the dark
 * band says how it stands and what to do now, below — the suppliers' prices side by side and the orders made from them.
 * Prices come as null for a reader without `procurement-costs` and are not drawn. The parts — `components/procurement/request-card`.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Ban, ChevronRight, Gavel, MessageCircleQuestion, Timer, PackageCheck, RotateCw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { Block, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { LateBadge, OrderStatusBadge } from "@/components/procurement/status-badge"
import { AskSuppliers } from "@/components/procurement/request-card/ask-suppliers"
import { RequestInquiry, type InquiryData } from "@/components/procurement/request-card/request-inquiry"
import { PurposeFact } from "@/components/procurement/budget/purpose"
import { QuoteCreateDialog } from "@/components/procurement/quote-create-dialog"
import { bandActs, bestQuote, isLate, isOpen, refusalKey, requestGroup, runningAuction, runningTender, wantsTender, type RequestDetail } from "@/components/procurement/request-card/model"
import { RequestHero, type RequestAsk } from "@/components/procurement/request-card/request-hero"
import { RequestQuotes } from "@/components/procurement/request-card/request-quotes"
import { MoreActions } from "@/components/record-actions/record-actions"
import { Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { checkPermission, type Role } from "@/lib/permissions"

export default function PurchaseRequestPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const t = useTranslations("procurement.requestCard")
  const td = useTranslations("procurement.requestDetail")
  const tq = useTranslations("procurement.askFirst")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const { day } = useCardDays()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const may = { request: checkPermission(role, "purchase-requests", "write"), purchase: checkPermission(role, "procurement", "write"), readOrders: checkPermission(role, "procurement", "read") }
  const seesPrices = checkPermission(role, "procurement-costs", "read")

  const [data, setData] = useState<RequestDetail | null>(null)
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const [busy, setBusy] = useState(false)
  const [inquiry, setInquiry] = useState<InquiryData | null>(null)
  const [askOpen, setAskOpen] = useState(false)
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [asking, setAsking] = useState<RequestAsk | null>(null)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    let status = 0
    try {
      const res = await fetch(`/api/v1/procurement/requests/${id}`)
      status = res.status
      if (!res.ok) throw new Error(String(status))
      const body = await res.json() as { data: RequestDetail }
      if (read === reads.current) { setData(body.data); setProblem(null) }
    } catch {
      if (read === reads.current) setProblem(status === 404 ? "missing" : "failed")
    }
  }, [id])
  useEffect(() => { void load() }, [load])
  /** Who was asked for prices; the card stands without it when it does not come. */
  const loadInquiry = useCallback(async () => {
    if (!may.readOrders) return
    const res = await fetch(`/api/v1/procurement/requests/${id}/inquiries`).catch(() => null)
    if (res?.ok) setInquiry(((await res.json()) as { data: InquiryData }).data)
  }, [id, may.readOrders])
  useEffect(() => { void loadInquiry() }, [loadInquiry])

  /** Every change: a refusal is said in words, and the card then shows what the server holds. */
  const change = async (url: string, method: "POST" | "PATCH", body: unknown, done: (made: { id?: string }) => void) => {
    setBusy(true)
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = await res.json().catch(() => ({})) as { code?: string; data?: { id?: string } }
      if (res.ok) done(out.data ?? {})
      else toast.error(t(`refused.${refusalKey(res.status, out.code)}`))
    } catch {
      toast.error(t("refused.other"))
    } finally {
      setBusy(false)
      setAsking(null)
      void load()
    }
  }
  const url = `/api/v1/procurement/requests/${id}`
  const patch = (body: Record<string, unknown>) => void change(url, "PATCH", body, () => toast.success(tc("saved")))
  const onYes = (ask: RequestAsk) => {
    if (ask.kind === "order") void change("/api/v1/procurement/orders", "POST", { quoteId: ask.quote.id }, (made) => { toast.success(td("orderMade")); router.push(`/procurement/orders/${made.id}`) })
    else patch({ status: ask.kind === "close" ? "closed" : "cancelled" })
  }
  const remove = async () => {
    const res = await fetch(url, { method: "DELETE" })
    if (!res.ok) { toast.error(t(`refused.${refusalKey(res.status, ((await res.json().catch(() => ({}))) as { code?: string }).code)}`)); void load(); return }
    router.push("/procurement/requests")
  }

  const back = <Button variant="ghost" className="h-11 rounded-xl px-3" onClick={() => router.push("/procurement/requests")}><ArrowLeft className="mr-2 h-4 w-4" />{t("back")}</Button>

  if (!data) {
    if (!problem) return <div className="mx-auto w-full max-w-[1400px] animate-pulse space-y-4 py-4"><div className="h-11 w-48 rounded-xl bg-muted" /><div className="h-72 rounded-3xl bg-muted" /></div>
    return (
      <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`request-${problem}`}>
        <p>{t(problem)}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={() => { setProblem(null); void load() }}><RotateCw className="mr-2 h-4 w-4" />{t("again")}</Button>}
          {back}
        </div>
      </div>
    )
  }

  const today = localDay(), tender = runningTender(data) ?? runningAuction(data)
  const running = inquiry?.inquiries.find((one) => one.state === "open") ?? null
  const group = requestGroup(data, today, running !== null)
  const answered = running?.invites.filter((one) => one.state === "answered").length ?? 0
  const best = seesPrices ? bestQuote(data, today) : null
  const acts = bandActs(group, { ...may, best: best !== null })
  const person = (name: string | null, none: string) => name ?? <span className="font-normal text-muted-foreground">{none}</span>
  const facts: { key: string; label: string; value: ReactNode }[] = [
    { key: "by", label: td("requestedBy"), value: person(data.requestedBy, t("nobodyKnown")) },
    ...(data.status === "draft" ? [] : [{ key: "buyer", label: td("assignee"), value: person(data.assignedTo, t("nobodyTook")) }]),
    { key: "made", label: tc("created"), value: day(data.createdAt) },
  ]

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="request-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{back}<MadeThrough type="purchase_request" id={data.id} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton slug="procurement-requests" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
          <MoreActions
            className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3"
            items={[
              ...(may.purchase && isOpen(data.status) ? [{ id: "info", icon: <MessageCircleQuestion />, label: tq("name"), sub: tq("text"), testId: "request-more-info", onClick: () => router.push(`/procurement/info/new?request=${data.id}`) }] : []),
              ...(may.purchase && isOpen(data.status) && !acts.includes("close") ? [{ id: "close", icon: <PackageCheck />, label: t("closeRequest"), sub: t("closeSub"), testId: "request-more-close", onClick: () => setAsking({ kind: "close" }) }] : []),
              ...(may.request && ["submitted", "in_progress"].includes(data.status) ? [{ id: "cancel", icon: <Ban />, label: td("cancelRequest"), sub: t("cancelSub"), danger: true, testId: "request-more-cancel", onClick: () => setAsking({ kind: "cancel" }) }] : []),
              ...(may.request && data.status === "draft" ? [{ id: "delete", icon: <Trash2 />, label: td("delete"), sub: t("deleteSub"), danger: true, testId: "request-more-delete", onClick: () => setDeleteOpen(true) }] : []),
            ]}
          />
        </div>
      </div>

      <RequestHero
        request={data} group={group} best={best} may={may} seesPrices={seesPrices} busy={busy} asking={asking} onAsk={setAsking} onYes={onYes}
        asked={running ? t("text.asked", { count: answered, all: running.invites.length, day: day(new Date(running.dueAt).toLocaleDateString("en-CA")) }) : undefined}
        onAct={(act) => {
          if (act === "quote") setQuoteOpen(true)
          else if (act === "ask") setAskOpen(true)
          else if (act === "watch") document.getElementById("request-inquiry")?.scrollIntoView({ behavior: "smooth" })
          else if (act === "compare") document.getElementById("request-quotes")?.scrollIntoView({ behavior: "smooth" })
          else patch(act === "seen" ? { acknowledgeDealChange: true } : { status: act === "send" ? "submitted" : "in_progress" })
        }}
      />

      {(data.agreed ?? []).length > 0 && group !== "changed" && data.orders.every((order) => order.status === "cancelled") && (
        <Block title={t("agreedTitle")} testId="request-agreed">
          <p className="-mt-1 mb-3 text-muted-foreground">{t("agreedText")}</p>
          <ul className="grid gap-3 @[760px]:grid-cols-2">{data.agreed!.map((one, index) => <li key={`${one.supplierId}|${one.currency}`} className="flex flex-wrap items-center gap-3 rounded-2xl border p-3.5"><Picture name="documents/contract" /><span className="min-w-0 flex-1 basis-32"><b className="block leading-snug [overflow-wrap:anywhere]">{one.supplier}</b><span className="text-lg font-extrabold tabular-nums">{sumText(one.totalAmount, one.currency, locale)}</span></span><Button variant={index === 0 ? "default" : "outline"} className="h-11 rounded-xl" disabled={busy} onClick={() => void change(`/api/v1/procurement/suppliers/${one.supplierId}/order`, "POST", { requestId: data.id }, (made) => { toast.success(td("orderMade")); router.push(`/procurement/orders/${made.id}`) })} data-testid={`request-agreed-${one.supplierId}`}>{t("agreedOrder")}</Button></li>)}</ul>
        </Block>
      )}

      {!tender && may.purchase && isOpen(data.status) && data.orders.length === 0 && group !== "changed" && (
        <Block title={t(wantsTender(data) ? "tenderWanted" : "tenderOffer")} testId="request-tender">
          <div className="flex flex-wrap items-center gap-4"><Picture name="documents/sealed" /><p className="min-w-0 flex-1 basis-60 text-muted-foreground">{wantsTender(data) ? t("tenderWantedText", { sum: sumText(data.tenderFrom!, data.currency ?? "AZN", locale) }) : t("tenderOfferText")}</p><Button variant={wantsTender(data) ? "default" : "outline"} asChild className="h-11 rounded-xl max-[480px]:w-full"><Link href={`/procurement/tenders/new?request=${data.id}`} data-testid="request-new-tender"><Gavel className="mr-2 h-4 w-4" />{t("newTender")}</Link></Button><Button variant="outline" asChild className="h-11 rounded-xl max-[480px]:w-full"><Link href={`/procurement/auctions/new?request=${data.id}`} data-testid="request-new-auction"><Timer className="mr-2 h-4 w-4" />{t("newAuction")}</Link></Button></div>
        </Block>
      )}

      {!tender && inquiry && data.status !== "draft" && (inquiry.inquiries.length > 0 || (isOpen(data.status) && data.quotes.length === 0 && group !== "changed")) && (
        <RequestInquiry data={inquiry} requestId={data.id} canAsk={may.purchase && isOpen(data.status)} askHere={!acts.includes("ask")} seesPrices={seesPrices} onAsk={() => setAskOpen(true)} onChanged={() => { void loadInquiry(); void load() }} />
      )}

      <RequestQuotes
        request={data} best={best} canPurchase={may.purchase && !tender} seesPrices={seesPrices} addHere={!acts.includes("quote")} busy={busy}
        onAdd={() => setQuoteOpen(true)} onOrder={(quote) => setAsking({ kind: "order", quote })}
        onQuote={(quoteId, status) => void change(`/api/v1/procurement/quotes/${quoteId}`, "PATCH", { status }, () => {})}
      />

      <div className="grid items-start gap-4 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        {data.orders.length > 0 && (
          <Block title={td("ordersTitle")} testId="request-orders">
            <ul className="divide-y">
              {data.orders.map((order) => {
                const row = (
                  <>
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">{order.number}<OrderStatusBadge status={order.status} />{isLate(order) && <LateBadge />}</span>
                      <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{order.supplier.name}{order.expectedDeliveryAt && ` · ${t("expectedShort", { day: day(order.expectedDeliveryAt) })}`}</span>
                    </span>
                    {seesPrices && order.totalAmount !== null && <span className="shrink-0 font-semibold tabular-nums">{sumText(Number(order.totalAmount), order.currency, locale)}</span>}
                  </>
                )
                return (
                  <li key={order.id} data-testid={`request-order-${order.id}`}>
                    {may.readOrders ? <Link href={`/procurement/orders/${order.id}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{row}<ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden /></Link> : <div className="flex min-h-14 items-center gap-3 py-3">{row}</div>}
                  </li>
                )
              })}
            </ul>
          </Block>
        )}
        <Block title={t("about")} testId="request-about" className={cnWide(data.orders.length === 0)}>
          <dl className={`grid gap-x-6 gap-y-3 ${data.orders.length === 0 ? "@[640px]:grid-cols-3" : ""}`}>
            {facts.map((fact) => <div key={fact.key} className="min-w-0"><dt className="text-sm text-muted-foreground">{fact.label}</dt><dd className="font-semibold [overflow-wrap:anywhere]" data-testid={`request-fact-${fact.key}`}>{fact.value}</dd></div>)}
          </dl>
          <div className="mt-3 empty:hidden"><PurposeFact department={data.department ?? null} category={data.category ?? null} mayEdit={may.request && !["closed", "cancelled", "ordered"].includes(data.status)} busy={busy} onSave={(next) => patch({ ...next })} /></div>
          {data.note && <p className="mt-3 max-w-[80ch] whitespace-pre-wrap border-t pt-3 [overflow-wrap:anywhere]" data-testid="request-note">{data.note}</p>}
        </Block>
      </div>

      <AskSuppliers open={askOpen} onOpenChange={setAskOpen} requestId={data.id} running={running !== null} asked={running?.invites.map((one) => one.supplier.id) ?? []} onAsked={() => { void loadInquiry(); void load() }} />
      <QuoteCreateDialog open={quoteOpen} onOpenChange={setQuoteOpen} requestId={data.id} items={data.items} onCreated={() => void load()} />
      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={remove} title={td("confirmDelete")} itemName={data.title} />
    </div>
  )
}

/** Without orders the facts take the whole row. */
const cnWide = (alone: boolean) => (alone ? "@[860px]:col-span-2" : "")
