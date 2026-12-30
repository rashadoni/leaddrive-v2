"use client"

/**
 * The card of one supplier order (tasks 3.3–3.6), since 2026-12-28 in the look of the request card: the dark band says how
 * the order stands and what to do now, below — the lines with what arrived, who approves, the supplier and the history.
 * A button the server would refuse is not drawn: the rules are the API's own (`mayActOnStep`, the status sets), gathered in
 * `components/procurement/order-card/model.ts`.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft, Ban, CalendarClock, Factory, FileDown, Mail, PackageCheck, RotateCw, Truck } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { ContractLine } from "@/components/procurement/contract-line"
import { OrderAbout, OrderApproval, OrderBudget, OrderHistory, OrderLines } from "@/components/procurement/order-card/order-blocks"
import { ReceiveDialog, SendDialog, type Letter } from "@/components/procurement/order-card/order-dialogs"
import { OrderHero, type OrderAsk } from "@/components/procurement/order-card/order-hero"
import { OrderPapers, useOrderMoney } from "@/components/procurement/order-card/order-papers"
import { OrderSupplier } from "@/components/procurement/order-card/order-supplier"
import { ToWarehouse } from "@/components/procurement/order-card/to-warehouse"
import { allowedActs, bandActs, isEditable, pendingStep, refusalKey, type OrderAct, type OrderDetail, type OrderStep } from "@/components/procurement/order-card/model"
import { OrderQuality } from "@/components/procurement/supplier-card/quality"
import { OrderLinesDialog } from "@/components/procurement/order-lines-dialog"
import { MoreActions } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { checkPermission, type Role } from "@/lib/permissions"
import { mayActOnStep } from "@/lib/procurement/approval"
import type { Receiving } from "@/lib/procurement/stock-receipt"

export default function PurchaseOrderPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const tc = useTranslations("procurement.common")
  const tr = useTranslations("procurement.common.role")
  const { data: session } = useSession()
  const user = session?.user as { id?: string; role?: string } | undefined
  const role = (user?.role || "viewer") as Role, me = user?.id || ""
  const purchase = checkPermission(role, "procurement", "write"), prices = checkPermission(role, "procurement-costs", "read")

  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<OrderAsk | null>(null)
  const [over, setOver] = useState<{ over: number; currency: string; name: string } | null>(null)
  const [why, setWhy] = useState<{ budgetReason?: string; tenderReason?: string }>({})
  const [sendMode, setSendMode] = useState<"send" | "email" | null>(null)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [linesOpen, setLinesOpen] = useState(false)
  const [stockOpen, setStockOpen] = useState(false)
  const [receiving, setReceiving] = useState<(Receiving & { mayWrite: boolean }) | null>(null)
  const modules = useOrgModules()
  const keepsStock = modules.has("warehouse"), financed = modules.has("finance") && checkPermission(role, "finance", "read")
  const [money, readMoney] = useOrderMoney(id, financed, order?.items.map((item) => item.receivedQuantity).join())
  const reads = useRef(0)
  const url = `/api/v1/procurement/orders/${id}`

  const load = useCallback(async () => {
    const read = ++reads.current
    let status = 0
    try {
      const res = await fetch(`/api/v1/procurement/orders/${id}`)
      status = res.status
      if (!res.ok) throw new Error(String(status))
      const body = await res.json() as { data: OrderDetail }
      if (read === reads.current) { setOrder(body.data); setProblem(null) }
    } catch {
      if (read === reads.current) setProblem(status === 404 ? "missing" : "failed")
    }
  }, [id])
  useEffect(() => { void load() }, [load])
  const status = order?.status
  useEffect(() => {
    if (!keepsStock || !status) return
    let live = true
    fetch(`/api/v1/procurement/orders/${id}/receipt`).then(async (res) => (res.ok ? ((await res.json()) as { data: Receiving & { mayWrite: boolean } }).data : null)).then((data) => { if (live) setReceiving(data) }, () => {})
    return () => { live = false }
  }, [id, keepsStock, status])

  /** Every change: a refusal is said in words and leaves what was typed on the screen; the card then shows what the server holds. */
  const change = async (path: string, method: "POST" | "PATCH", body: unknown, done: (out: { emailed?: boolean }) => void) => {
    setBusy(true)
    try {
      const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = await res.json().catch(() => ({})) as { code?: string; budget?: { over: number; currency: string; name: string }; data?: { emailed?: boolean } }
      // A letter that did not leave answers 502 and says so in `emailed`.
      if (res.ok || out.data?.emailed === false) done(out.data ?? {})
      else if (out.code === "TENDER_NEEDED") setAsking("tender")
      else if (out.code === "BUDGET_OVER") { setOver(out.budget ?? null); setAsking("budget") }
      else {
        const why = refusalKey(res.status, out.code)
        toast.error(t(`refused.${why}`))
        // The order is no longer what the open question was about.
        if (why === "moved") { setAsking(null); setSendMode(null); setReceiveOpen(false) }
      }
    } catch {
      toast.error(t("refused.other"))
    } finally {
      setBusy(false)
      void load()
    }
  }
  const saved = () => { toast.success(tc("saved")); setAsking(null) }
  const act = (action: string, comment?: string) => void change(`${url}/actions`, "POST", { action, ...(comment ? { comment } : {}) }, saved)

  const agreeDay = () => void change(url, "PATCH", { expectedDeliveryAt: order?.supplierDay, deliveryNote: t("agreedNote") }, saved)
  const onAct = (what: OrderAct) => {
    if (what === "send" || what === "email") setSendMode(what)
    else if (what === "receive") setReceiveOpen(true)
    else if (what === "stock") setStockOpen(true)
    else if (what === "agree_day") agreeDay()
    else if (what === "lines") setLinesOpen(true)
    else if (what === "reject" || what === "cancel" || what === "date") setAsking(what)
    else if (what === "seen") void change(url, "PATCH", { acknowledgeDealChange: true }, saved)
    else act(what)
  }
  const onYes = (ask: OrderAsk, answer: { text: string; day: string }) => {
    if (ask === "date") void change(url, "PATCH", { expectedDeliveryAt: answer.day, ...(answer.text ? { deliveryNote: answer.text } : {}) }, saved)
    // The two reasons may be asked one after the other: what was said stays with the next press.
    else if (ask === "budget" || ask === "tender") { const said = { ...why, [ask === "budget" ? "budgetReason" : "tenderReason"]: answer.text }; setWhy(said); void change(`${url}/actions`, "POST", { action: "submit", ...said }, saved) }
    else act(ask, answer.text)
  }
  const onSend = (letter: Letter | null) => {
    const mode = sendMode
    const done = (out: { emailed?: boolean }) => {
      if (!letter) toast.success(tc("saved"))
      else if (out.emailed) toast.success(td("emailed"))
      else toast.error(mode === "send" ? td("emailFailed") : t("mailFailedNow"))
      setSendMode(null)
    }
    if (mode === "email" && letter) void change(`${url}/email`, "POST", { to: letter.to, lang: letter.lang, ...(letter.message ? { message: letter.message } : {}) }, done)
    else void change(`${url}/actions`, "POST", { action: "send", ...(letter ? { emailTo: letter.to, emailLang: letter.lang, ...(letter.message ? { emailMessage: letter.message } : {}) } : {}) }, done)
  }

  const back = <Button variant="ghost" className="h-11 rounded-xl px-3" onClick={() => router.push("/procurement/orders")}><ArrowLeft className="mr-2 h-4 w-4" />{t("back")}</Button>

  if (!order) {
    if (!problem) return <div className="mx-auto w-full max-w-[1400px] animate-pulse space-y-4 py-4"><div className="h-11 w-48 rounded-xl bg-muted" /><div className="h-72 rounded-3xl bg-muted" /></div>
    return (
      <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`order-${problem}`}>
        <p>{t(problem)}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={() => { setProblem(null); void load() }}><RotateCw className="mr-2 h-4 w-4" />{t("again")}</Button>}
          {back}
        </div>
      </div>
    )
  }

  const step = pendingStep(order)
  const may = { purchase, prices, stock: Boolean(receiving?.mayWrite && !receiving.refusal && receiving.lines.length > 0), decide: order.status === "pending_approval" && step !== null && !order.anotherPerson && mayActOnStep(step, order, { userId: me, role }) }
  const allowed = allowedActs(order, may), shown = bandActs(order, may)
  const rest = (what: OrderAct) => allowed.has(what) && !shown.includes(what)
  const approver = (one: OrderStep) => (one.approverUserId ? order.people?.[one.approverUserId] || t("someone") : one.approverRole && tr.has(one.approverRole) ? tr(one.approverRole as never) : one.approverRole || t("someone"))

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="order-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{back}<MadeThrough type="purchase_order" id={order.id} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton slug="procurement-orders" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
          {prices && <Button variant="outline" asChild className="h-11 rounded-xl px-3"><a href={`${url}/pdf`} target="_blank" rel="noreferrer" data-testid="order-pdf"><FileDown className="mr-1.5 h-4 w-4" />{td("pdf")}</a></Button>}
          <MoreActions
            className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3"
            items={[
              ...(rest("receive") ? [{ id: "receive", icon: <PackageCheck />, label: td("receive"), sub: t("receiveSub"), testId: "order-more-receive", onClick: () => onAct("receive") }] : []),
              ...(rest("in_production") ? [{ id: "production", icon: <Factory />, label: t("making"), sub: t("makingSub"), testId: "order-more-in_production", onClick: () => onAct("in_production") }] : []),
              ...(rest("in_transit") ? [{ id: "transit", icon: <Truck />, label: t("onTheWay"), sub: t("onTheWaySub"), testId: "order-more-in_transit", onClick: () => onAct("in_transit") }] : []),
              ...(rest("date") ? [{ id: "date", icon: <CalendarClock />, label: td("changeDate"), sub: t("dateSub"), testId: "order-more-date", onClick: () => onAct("date") }] : []),
              ...(rest("email") ? [{ id: "email", icon: <Mail />, label: td("emailAgain"), sub: t("emailSub"), testId: "order-more-email", onClick: () => onAct("email") }] : []),
              ...(rest("cancel") ? [{ id: "cancel", icon: <Ban />, label: td("cancelOrder"), sub: t("cancelSub"), danger: true, testId: "order-more-cancel", onClick: () => onAct("cancel") }] : []),
            ]}
          />
        </div>
      </div>

      <OrderHero order={order} may={may} me={me} busy={busy} asking={asking} short={over} onAsk={setAsking} onYes={onYes} onAct={onAct} approver={approver} mayOpenRequest={checkPermission(role, "purchase-requests", "read")} />

      <OrderPapers order={order} receiving={receiving} money={money} seesPrices={prices} mayBill={financed && prices && checkPermission(role, "finance", "write")} receiveAbove={shown.includes("stock")} onToWarehouse={() => setStockOpen(true)} onChanged={readMoney} />

      <div className="grid items-start gap-4 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        {/* One column on a phone: whom to call and who decides stand above the long history. */}
        <div className="contents @[860px]:grid @[860px]:min-w-0 @[860px]:gap-4">
          <OrderLines order={order} seesPrices={prices} mayEdit={isEditable(order) && rest("lines")} onEdit={() => setLinesOpen(true)} />
          <div className="order-last min-w-0"><OrderHistory order={order} /></div>
        </div>
        <div className="contents @[860px]:grid @[860px]:min-w-0 @[860px]:gap-4"><OrderQuality order={order} mayMark={purchase} onChanged={() => void load()} />{order.status !== "cancelled" && <ContractLine contract={order.contract ?? null} party={order.supplier.name} onAsk={purchase && prices && order.items.length ? async () => { const res = await fetch(`${url}/contract`, { method: "POST" }); if (!res.ok) throw new Error(String(res.status)); await load() } : undefined} />}<OrderSupplier order={order} mayAct={purchase} seesPrices={prices} busy={busy} agreeAbove={shown.includes("agree_day")} onAgreeDay={agreeDay} /><OrderBudget order={order} mayEdit={purchase && isEditable(order)} busy={busy} onSave={(next) => void change(url, "PATCH", next, saved)} /><OrderApproval order={order} approver={approver} /><OrderAbout order={order} /></div>
      </div>

      <SendDialog mode={sendMode} order={order} seesPrices={prices} busy={busy} onClose={() => setSendMode(null)} onSend={onSend} />
      <ReceiveDialog key={receiveOpen ? "open" : "shut"} open={receiveOpen} order={order} busy={busy} onClose={() => setReceiveOpen(false)} onReceive={(items) => void change(`${url}/receive`, "POST", { items }, () => { toast.success(tc("saved")); setReceiveOpen(false) })} />
      {receiving && <ToWarehouse open={stockOpen} onOpenChange={setStockOpen} orderId={order.id} receiving={receiving} />}
      <OrderLinesDialog
        open={linesOpen} onOpenChange={setLinesOpen} busy={busy}
        lines={order.items.map((item) => ({ name: item.name, unit: item.unit, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice ?? 0), requestItemId: item.requestItemId, dealLineItemId: item.dealLineItemId }))}
        onSave={(items) => void change(url, "PATCH", { items }, () => { toast.success(tc("saved")); setLinesOpen(false) })}
      />
    </div>
  )
}
