"use client"

import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useCallback, useEffect, useMemo, useState } from "react"

import { Hint } from "@/components/hint"
import { CallRecordingPlayer } from "@/components/voip/call-recording-player"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { VOICE_RECORD_CHANGED_EVENT, type VoiceRecordChangedDetail } from "@/lib/ai/voice/voice-confirmation"
import { PHONE_ORDER_CALLER_CANCELLED } from "@/lib/pharmacy-orders/caller-cancelled"
import { readableProductName } from "@/lib/pharmacy-orders/product-label"
import { cn } from "@/lib/utils"

import { pharmacyNeedsManagerCheck } from "@/lib/pharmacy-orders/pharmacy-identity-trust"
import { OrderPharmacy, type OrderPharmacyValue } from "./order-pharmacy"
import { OrderFieldProof, type OrderFieldProofValue } from "./order-field-proof"
import { PhoneOrderStatus, formatMoney, formatOrderDate, type PhoneOrderStatusValue } from "./phone-order-format"
import { PhoneOrderTranscript, type TranscriptTurn } from "./phone-order-transcript"

type Line = {
  id: string; position: number; status: "resolved" | "not_found"; externalId: string | null; itemCode: string | null
  productName: string | null; spokenText: string; quantity: number; unit: string; unitPrice: string | null; lineTotal: string | null
}
type Order = {
  id: string; label: string; status: PhoneOrderStatusValue; revision: number; createdAt: string; callStartedAt: string
  callerPhone: string; callerPhoneMasked: string
  /** phone | whatsapp | agent; a WhatsApp order has the conversation it was written in, a call's — the one its list was sent to. */
  source?: string; conversationId?: string | null
  /** A field agent took it on his phone: who, and the store of his visit. */
  agentName?: string | null; storeName?: string | null
  /** «Harada yazılıb»: what the order rules found, the visit and its photos; null — not an agent's order. */
  field?: OrderFieldProofValue | null
  pharmacy: OrderPharmacyValue & { guid: string | null }
  /** `from1c: false` — the organization has no 1C: the products are its own. */
  catalog: { version: string; observedAt: string; from1c?: boolean }
  total: string; currency: string
  confirmedAt: string | null; confirmedBy: string | null; rejectedAt: string | null; rejectedBy: string | null; rejectReason: string | null
  managerNotice: { status?: string; at?: string; error?: string } | null
  pharmacyReceipt: { status?: string; at?: string; error?: string; format?: string; pdfSkipped?: string
    /** The pharmacy answered its list in WhatsApp: whether it changed the order, and how many times. */
    review?: { at?: string; changed?: boolean; corrections?: number } } | null
  pharmacyNotice: { status?: string; kind?: "confirmed" | "rejected"; at?: string; error?: string; format?: string; pdfSkipped?: string } | null
  erp: Erp
  edits: number
  call: { id: string; duration: number | null; recordingPlaybackUrl: string | null; transcript?: TranscriptTurn[] } | null
  lines: Line[]
}
type Erp = {
  connection: "on" | "off" | "broken"; state: "sending" | "created" | "refused" | "unknown" | null; attemptAt: string | null
  document: { number: string | null; total: string | null; existing: boolean; manual?: boolean } | null
  errors: Array<{ code: string; position: number | null; text: string | null }>
  differences: Array<{ position: number; sentQuantity: number; quantity: number; sentPrice: string; price: string | null }>
}
type ErrorKey = "errorGeneric" | "errorStale" | "errorCatalog" | "errorCallInProgress"
  | "errorErpPending" | "errorErpUnit" | "errorErpPharmacy" | "errorErpUnavailable" | "errorErpSameSum" | "errorPharmacyUnconfirmed"
const ERROR_KEYS: Record<string, ErrorKey> = {
  stale_revision: "errorStale", not_pending: "errorStale", catalog_unavailable: "errorCatalog", call_in_progress: "errorCallInProgress",
  erp_pending: "errorErpPending", erp_unit: "errorErpUnit", erp_pharmacy: "errorErpPharmacy", erp_unavailable: "errorErpUnavailable",
  pharmacy_unconfirmed: "errorPharmacyUnconfirmed", erp_same_sum: "errorErpSameSum",
}
/** Refusal codes the card names in words; any other shows 1C's own text (docs/zeytun-1c-create-order-request.md). */
const ERP_REASONS: Record<string, string> = {
  аптека_не_найдена: "pharmacy", товар_не_найден: "product", нет_остатка: "stock", неверное_количество: "quantity",
  нет_договора: "contract", склад_не_найден: "warehouse", прочее: "other", http_401: "access", http_403: "access",
}
type CatalogItem = { externalId: string; itemCode: string; name: string; price: { amount: string; per: string } | null }
type Picker = { mode: "pick"; line: Line } | { mode: "add" }

const CARD = "rounded-xl border border-border bg-card shadow-[0_1px_3px_rgba(0,0,0,0.05)]"

export function PhoneOrderCard({ orderId }: { orderId: string }) {
  const t = useTranslations("pharmacyPhoneOrders")
  const locale = useLocale()
  const [order, setOrder] = useState<Order | null>(null)
  // A message key, translated when drawn: the loaders below must not depend on `t`.
  const [error, setError] = useState<ErrorKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [picker, setPicker] = useState<Picker | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [editing, setEditing] = useState<{ lineId: string; quantity: string } | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(`/api/v1/pharmacy-orders/${orderId}`, { cache: "no-store" })
    if (!response.ok) { setError("errorGeneric"); return }
    setOrder((await response.json()).data)
  }, [orderId])
  useEffect(() => { void load() }, [load])
  // Голосовая правка ЭТОГО заказа только что записана: показать новые строки.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<VoiceRecordChangedDetail>).detail
      if (detail?.entityType === "phone_order" && detail.entityId === orderId) void load()
    }
    window.addEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
  }, [load, orderId])

  const act = useCallback(async (body: Record<string, unknown>) => {
    if (!order) return false
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/v1/pharmacy-orders/${orderId}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, revision: order.revision }),
      })
      if (response.ok) { setOrder((await response.json()).data); return true }
      const code = (await response.json().catch(() => ({})))?.error
      setError(ERROR_KEYS[code] ?? "errorGeneric")
      if (code === "stale_revision" || code === "not_pending" || code === "erp_pending") await load()
      return false
    } finally { setBusy(false) }
  }, [load, order, orderId])

  if (!order) {
    return <div className="px-7 py-6 text-sm text-muted-foreground">{t(error ?? "loading")}</div>
  }

  const pending = order.status === "pending_review"
  // Written in WhatsApp (whatsapp-orders/agent.ts), not taken on a call.
  const chat = order.source === "whatsapp"
  // Taken by a field agent on his phone (agent-orders.ts): nobody called, and there is no number to ring.
  const byAgent = order.source === "agent"
  const own = order.catalog.from1c === false
  const found = order.lines.filter(line => line.status === "resolved").length
  const missing = order.lines.length - found
  const testCall = order.pharmacy.identification === "test_call"
  const pharmacyName = order.pharmacy.company?.name ?? order.pharmacy.name ?? (testCall ? t("testCallName") : "—")
  const noticeStatus = order.managerNotice?.status
  // With 1C taking orders, a line 1C cannot take (no price: not in 1C's base
  // unit) or an unknown pharmacy keeps «Подтвердить» shut, as the server does.
  const erpOn = order.erp.connection === "on"
  const unpriced = erpOn ? order.lines.filter(line => line.status === "resolved" && !line.unitPrice).length : 0
  const noPharmacy = erpOn && !order.pharmacy.guid
  const erpWaiting = order.erp.state === "sending" || order.erp.state === "unknown"
  // A pharmacy only named on the call is confirmed by a manager first, with or without 1C (pharmacy-identity-trust.ts).
  const pharmacyUnchecked = pharmacyNeedsManagerCheck(order.pharmacy.identification)
  const confirmBlock = missing ? "confirmBlocked" : unpriced ? "confirmBlockedUnit" : noPharmacy ? "confirmBlockedPharmacy"
    : pharmacyUnchecked ? "confirmBlockedPharmacyCheck" : null

  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-5 sm:px-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/orders" className="text-xs text-muted-foreground hover:text-foreground">{t("back")} › {order.label}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-[22px] font-bold tracking-tight">{order.label}</h1>
            <PhoneOrderStatus status={order.status} label={t(`status.${order.status}`)} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{byAgent ? t("metaAgent", { date: formatOrderDate(order.callStartedAt, locale), name: order.agentName ?? t("sourceAgent") })
            : t(chat ? "metaWhatsApp" : "meta", { date: formatOrderDate(order.callStartedAt, locale) })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:pt-4">
          <Button asChild variant="outline"><a href={`/api/v1/pharmacy-orders/${order.id}/export`}>{t("export")}</a></Button>
          <Hint text={t("pdfHint")}>
            <Button asChild variant="outline"><a href={`/api/v1/pharmacy-orders/${order.id}/export/pdf`}>{t("downloadPdf")}</a></Button>
          </Hint>
          {order.conversationId ? (
            <Button asChild variant="outline"><Link href={`/inbox?conversation=${encodeURIComponent(order.conversationId)}`}>{t("openChat")}</Link></Button>
          ) : null}
          {byAgent ? null : <Button asChild variant="outline"><a href={`tel:${order.callerPhone}`}>{t("call")}</a></Button>}
          {pending ? (
            <>
              <Button variant="outline" className="text-red-600" disabled={busy || erpWaiting} onClick={() => setRejecting(true)}>{t("reject")}</Button>
              <Hint text={confirmBlock ? t(confirmBlock) : erpWaiting ? t("confirmHintErpRetry") : erpOn ? t(byAgent ? "confirmHintErpAgent" : "confirmHintErp") : t(own ? "confirmHintOwn" : "confirmHint")}
                wrap={Boolean(confirmBlock) || erpOn}>
                <Button disabled={busy || Boolean(confirmBlock)} onClick={async () => {
                  setConfirming(true)
                  // After an answer that was not clear the click is the manager's word: send it again (orders.ts).
                  try { await act(order.erp.state === "unknown" ? { action: "confirm", erp: "resend" } : { action: "confirm" }) } finally { setConfirming(false) }
                }}>
                  {confirming && erpOn ? t("confirmSending") : erpWaiting ? t("confirmRetry") : t(own ? "confirmOwn" : "confirm")}
                </Button>
              </Hint>
            </>
          ) : null}
        </div>
      </div>

      {error ? <p role="alert" className="rounded-xl border border-border bg-card px-4 py-2 text-sm text-red-600 shadow-[inset_3px_0_0_#dc2626]">{t(error)}</p> : null}
      {pending ? <ErpBanner erp={order.erp} busy={busy} onExists={() => void act({ action: "confirm", erp: "exists" })} /> : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi title={t("kpiTotal")} sub={t("kpiTotalSub", { date: formatOrderDate(order.catalog.observedAt, locale, false) })}>
          {formatMoney(order.total, locale)} <span className="text-base font-semibold text-muted-foreground">{order.currency}</span>
        </Kpi>
        <Kpi title={t("kpiLines")} sub={<>
          <span className="font-semibold text-emerald-600">{t("kpiFound", { count: found })}</span>
          {missing ? <> · <span className="font-semibold text-amber-600">{t("kpiReview", { count: missing })}</span></> : null}
        </>}>{order.lines.length}</Kpi>
        <Kpi title={t("kpiPharmacy")} small sub={<span className={cn("inline-flex items-center gap-1.5 font-semibold", testCall ? "text-muted-foreground" : "text-emerald-600")}>
          <span className={cn("h-1.5 w-1.5 rounded-full", testCall ? "bg-zinc-400" : "bg-emerald-500")} />
          {t(`identification.${order.pharmacy.identification}`)}
        </span>}>{pharmacyName}</Kpi>
        <Kpi title={t(byAgent ? "kpiTaken" : chat ? "kpiWrote" : "kpiCall")} sub={byAgent ? order.agentName ?? "" : order.callerPhoneMasked}>{formatOrderDate(order.callStartedAt, locale, "time")}</Kpi>
      </div>

      {byAgent && order.field ? <OrderFieldProof field={order.field} takenAt={order.callStartedAt} /> : null}

      <section className={cn(CARD, "overflow-hidden")}>
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <h2 className="text-sm font-semibold">{t("linesTitle")}</h2>
          {pending ? <Button size="sm" variant="outline" disabled={busy || erpWaiting} onClick={() => setPicker({ mode: "add" })}>{t("addLine")}</Button> : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="w-8 py-2 pl-4 font-medium">#</th>
                <th className="py-2 font-medium">{t("colProduct")}</th>
                {byAgent ? null : <th className="py-2 font-medium">{t("colSpoken")}</th>}
                <th className="py-2 pr-5 text-right font-medium">{t("colQty")}</th>
                <th className="py-2 text-right font-medium">{t("colPrice")}</th>
                <th className="py-2 pr-4 text-right font-medium">{t("colAmount")}</th>
                {pending ? <th className="py-2 pr-4" /> : null}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {order.lines.map(line => {
                const unresolved = line.status === "not_found"
                const isEditing = editing?.lineId === line.id
                return (
                  <tr key={line.id} className={cn("border-t border-border align-top", unresolved && "shadow-[inset_3px_0_0_#f59e0b]")}>
                    <td className={cn("py-2 pl-4", unresolved ? "font-semibold text-amber-600" : "text-muted-foreground")}>{line.position}</td>
                    <td className="py-2 pr-3">
                      {unresolved ? (
                        <>
                          <div className="font-semibold text-amber-700 dark:text-amber-500">{t("notFound")}</div>
                          <div className="text-[11px] text-muted-foreground">{byAgent ? t("notFoundAgent", { name: line.spokenText }) : t("notFoundHint")}</div>
                        </>
                      ) : (
                        <>
                          <div className="font-semibold">{line.productName ? readableProductName(line.productName) : null}</div>
                          <div className="text-[11px] text-muted-foreground">{line.itemCode ? t("code", { code: line.itemCode }) : null}</div>
                        </>
                      )}
                    </td>
                    {byAgent ? null : <td className="py-2 pr-3 italic text-muted-foreground">«{line.spokenText}»</td>}
                    <td className="py-2 pr-5 text-right">
                      {isEditing ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Input aria-label={t("colQty")} className="h-8 w-20 text-right" inputMode="numeric" value={editing.quantity}
                            onChange={event => setEditing({ lineId: line.id, quantity: event.target.value.replace(/\D/g, "") })} />
                          <Button size="sm" className="h-8 px-3" disabled={busy || !Number(editing.quantity)}
                            onClick={async () => { if (await act({ action: "set_quantity", lineId: line.id, quantity: Number(editing.quantity) })) setEditing(null) }}>{t("save")}</Button>
                        </span>
                      ) : pending && !erpWaiting ? (
                        <button type="button" className="rounded-md px-1 underline decoration-dotted underline-offset-4 hover:bg-muted/60"
                          onClick={() => setEditing({ lineId: line.id, quantity: String(line.quantity) })}>{line.quantity} {line.unit}</button>
                      ) : `${line.quantity} ${line.unit}`}
                    </td>
                    <td className="py-2 text-right">
                      {line.unitPrice ? formatMoney(line.unitPrice, locale)
                        : unresolved ? <span className="text-muted-foreground">—</span>
                        : <Hint text={t("noPriceHint")}><span tabIndex={0} className="text-muted-foreground">{t("noPrice")}</span></Hint>}
                    </td>
                    <td className="py-2 pr-4 text-right font-semibold">{line.lineTotal ? formatMoney(line.lineTotal, locale) : "—"}</td>
                    {pending ? (
                      <td className="whitespace-nowrap py-1.5 pr-4 text-right">
                        <Button size="sm" variant="outline" className="h-7 px-2.5" disabled={busy || erpWaiting} onClick={() => setPicker({ mode: "pick", line })}>{unresolved ? t("pick") : t("change")}</Button>
                        {order.lines.length > 1 ? (
                          <Button size="sm" variant="outline" className="ml-1.5 h-7 px-2.5 text-red-600" disabled={busy || erpWaiting} onClick={() => void act({ action: "remove_line", lineId: line.id })}>{t("remove")}</Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
              <tr className="border-t border-border bg-muted/40">
                <td />
                <td className="py-2.5 font-semibold" colSpan={byAgent ? 3 : 4}>
                  {missing ? t("totalRowMissing", { count: found, missing }) : t("totalRow", { count: found })}
                </td>
                <td className="py-2.5 pr-4 text-right text-base font-bold">{formatMoney(order.total, locale)} {order.currency}</td>
                {pending ? <td /> : null}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {order.call?.transcript?.length ? <PhoneOrderTranscript turns={order.call.transcript} className={cn(CARD, "overflow-hidden")} /> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <section className={cn(CARD, "px-4 py-3")}>
          <h2 className="text-sm font-semibold">{t("pharmacyTitle")}</h2>
          <OrderPharmacy orderId={order.id} pharmacy={order.pharmacy} busy={busy || erpWaiting || order.erp.state === "created"}
            onSet={companyId => act({ action: "set_pharmacy", companyId })} />
        </section>
        <section className={cn(CARD, "px-4 py-3")}>
          <h2 className="text-sm font-semibold">{t(byAgent ? "historyTitleAgent" : "historyTitle")}</h2>
          {order.call ? (
            <div className="mt-2">
              <CallRecordingPlayer url={order.call.recordingPlaybackUrl} callDurationSeconds={order.call.duration} callLabel={order.label} />
            </div>
          ) : null}
          <ol className="mt-2 space-y-1 text-sm">
            <HistoryRow at={order.callStartedAt} locale={locale}>{byAgent
              ? order.storeName ? t("historyAgentVisit", { name: order.agentName ?? t("sourceAgent"), store: order.storeName }) : t("historyAgent", { name: order.agentName ?? t("sourceAgent") })
              : t(chat ? "historyWrote" : "historyCalled")}</HistoryRow>
            <HistoryRow at={order.createdAt} locale={locale}>{t(byAgent ? "historyAgentSent" : "historySaved")}</HistoryRow>
            {noticeStatus === "sent" ? <HistoryRow at={order.managerNotice?.at} locale={locale}><span className="text-emerald-600">{t("historyNoticeSent")}</span></HistoryRow> : null}
            {noticeStatus === "failed" ? <HistoryRow at={order.managerNotice?.at} locale={locale}><span className="text-red-600">{t("historyNoticeFailed")}</span><FailureReason error={order.managerNotice?.error} /></HistoryRow> : null}
            {noticeStatus === "no_recipient" ? <HistoryRow at={order.managerNotice?.at} locale={locale}><span className="text-muted-foreground">{t("historyNoticeNoRecipient")}</span></HistoryRow> : null}
            {noticeStatus === "not_connected" ? <HistoryRow at={order.managerNotice?.at} locale={locale}><span className="text-muted-foreground">{t("historyNoticeOff")}</span></HistoryRow> : null}
            <PharmacyReceiptRow receipt={order.pharmacyReceipt} locale={locale} />
            {order.edits ? <HistoryRow at={undefined} locale={locale}>{t("historyEdits", { count: order.edits })}</HistoryRow> : null}
            {order.confirmedAt ? <HistoryRow at={order.confirmedAt} locale={locale}>{t("historyConfirmed", { name: order.confirmedBy ?? t("someone") })}</HistoryRow> : null}
            {order.erp.state === "created" && order.erp.document ? <HistoryRow at={order.confirmedAt ?? undefined} locale={locale}>
              <span className="text-emerald-600">{order.erp.document.manual ? t("historyErpManual")
                : order.erp.document.number === null ? t("historyErpCreatedNoNumber")
                : t(order.erp.document.existing ? "historyErpExisting" : "historyErpCreated", { number: order.erp.document.number })}</span>
              {order.erp.differences.map(diff => <span key={diff.position} className="block text-xs text-amber-700 dark:text-amber-500">
                {t("historyErpDifference", { position: diff.position, sentQuantity: diff.sentQuantity, quantity: diff.quantity,
                  sentPrice: formatMoney(diff.sentPrice, locale), price: diff.price === null ? "—" : formatMoney(diff.price, locale) })}</span>)}
            </HistoryRow> : null}
            {order.rejectedAt ? <HistoryRow at={order.rejectedAt} locale={locale}>{order.rejectReason === PHONE_ORDER_CALLER_CANCELLED && !order.rejectedBy
              ? t("historyCallerCancelled")
              : t("historyRejected", { name: order.rejectedBy ?? t("someone"), reason: order.rejectReason ?? "" })}</HistoryRow> : null}
            <PharmacyNoticeRow notice={order.pharmacyNotice} locale={locale} />
          </ol>
        </section>
      </div>

      {picker ? (
        <ProductPicker orderId={order.id} picker={picker} busy={busy} onClose={() => setPicker(null)}
          onChoose={async (item, quantity, unit) => {
            const done = picker.mode === "pick"
              ? await act({ action: "pick_product", lineId: picker.line.id, externalId: item.externalId })
              : await act({ action: "add_line", externalId: item.externalId, quantity, unit })
            if (done) setPicker(null)
          }} />
      ) : null}
      {rejecting ? <RejectDialog busy={busy} onClose={() => setRejecting(false)}
        onReject={async reason => { if (await act({ action: "reject", reason })) setRejecting(false) }} /> : null}
    </div>
  )
}

/** Where the order stands with 1C before it is confirmed: refused (each line's reason), or sent with no clear answer. */
function ErpBanner({ erp, busy, onExists }: { erp: Erp; busy: boolean; onExists: () => void }) {
  const t = useTranslations("pharmacyPhoneOrders")
  if (erp.connection === "broken") {
    return <p role="status" className="rounded-xl border border-border bg-card px-4 py-2 text-sm text-red-600 shadow-[inset_3px_0_0_#dc2626]">{t("erpBroken")}</p>
  }
  if (erp.state === "sending") {
    return <p role="status" className="rounded-xl border border-border bg-card px-4 py-2 text-sm text-amber-700 shadow-[inset_3px_0_0_#f59e0b] dark:text-amber-500">
      {t("erpSending")}</p>
  }
  if (erp.state === "unknown") {
    // 1C cannot be asked what it holds: the manager looks there and says which it is.
    return <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2 text-sm shadow-[inset_3px_0_0_#f59e0b]">
      <p className="min-w-0 flex-1 text-amber-700 dark:text-amber-500">{t("erpUnknown")}</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={onExists}>{t("erpExists")}</Button>
    </div>
  }
  if (erp.state !== "refused") return null
  return (
    <div role="alert" className="rounded-xl border border-border bg-card px-4 py-2 text-sm shadow-[inset_3px_0_0_#dc2626]">
      <p className="font-semibold text-red-600">{t("erpRefused")}</p>
      <ul className="mt-1 space-y-0.5">
        {erp.errors.map((error, index) => {
          // A code the card does not name is 1C's own: its words say more than the code does.
          const known = ERP_REASONS[error.code] ? t(`erpReason.${ERP_REASONS[error.code]}`) : null
          const reason = known ?? error.text ?? error.code
          return <li key={index}>
            {error.position === null ? reason : t("erpRefusedLine", { position: error.position, reason })}
            {known && error.text ? <span className="text-muted-foreground"> — {error.text}</span> : null}
          </li>
        })}
      </ul>
    </div>
  )
}

function Kpi({ title, sub, small, children }: { title: string; sub: React.ReactNode; small?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn(CARD, "flex min-w-0 flex-col gap-2 p-4")}>
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <div className={cn("truncate font-bold leading-none tracking-tight tabular-nums", small ? "text-lg" : "text-2xl")}>{children}</div>
      <div className="text-[11px] text-muted-foreground">{sub}</div>
    </div>
  )
}

/** What happened to the pharmacy's WhatsApp list sent when the call ended. */
function PharmacyReceiptRow({ receipt, locale }: { receipt: Order["pharmacyReceipt"]; locale: string }) {
  const t = useTranslations("pharmacyPhoneOrders")
  if (!receipt?.status || receipt.status === "sending") return null
  const [text, colour] = receipt.status === "sent" ? [t("historyPharmacyReceiptSent"), "text-emerald-600"]
    : receipt.status === "failed" ? [t("historyPharmacyFailed"), "text-red-600"]
    : receipt.status === "no_number" ? [t("historyPharmacyNoNumber"), "text-muted-foreground"]
    : [t("historyPharmacyOff"), "text-muted-foreground"]
  const review = receipt.status === "sent" ? receipt.review : undefined
  return <>
    <HistoryRow at={receipt.at} locale={locale}><span className={colour}>{text}</span><DeliveryFormat message={receipt} />
      {receipt.status === "failed" ? <FailureReason error={receipt.error} /> : null}</HistoryRow>
    {review ? <HistoryRow at={review.at} locale={locale}>
      <span className={review.changed ? "text-amber-700 dark:text-amber-500" : "text-emerald-600"} data-testid="pharmacy-review">
        {review.changed ? t("historyPharmacyCorrected", { count: review.corrections ?? 1 }) : t("historyPharmacyAgreed")}</span>
    </HistoryRow> : null}
  </>
}

/** What happened to the pharmacy's WhatsApp message about the decision. */
function PharmacyNoticeRow({ notice, locale }: { notice: Order["pharmacyNotice"]; locale: string }) {
  const t = useTranslations("pharmacyPhoneOrders")
  if (!notice?.status || notice.status === "sending") return null
  const rejected = notice.kind === "rejected"
  const [text, colour] = notice.status === "sent" ? [t(rejected ? "historyPharmacyRejectedSent" : "historyPharmacyConfirmedSent"), "text-emerald-600"]
    : notice.status === "failed" ? [t("historyPharmacyFailed"), "text-red-600"]
    : notice.status === "agent" ? [t("historyAgentTold"), "text-emerald-600"]
    : notice.status === "no_number" ? [t("historyPharmacyNoNumber"), "text-muted-foreground"]
    : [t("historyPharmacyOff"), "text-muted-foreground"]
  return <HistoryRow at={notice.at} locale={locale}><span className={colour}>{text}</span><DeliveryFormat message={notice} />
    {notice.status === "failed" ? <FailureReason error={notice.error} /> : null}</HistoryRow>
}

/** Whether the pharmacy got the order as its PDF, or as text and why. */
function DeliveryFormat({ message }: { message: { format?: string; pdfSkipped?: string } }) {
  const t = useTranslations("pharmacyPhoneOrders")
  if (message.format === "pdf") return <span className="text-muted-foreground"> · {t("historyAsPdf")}</span>
  // The list went by the older template: its words do not ask the pharmacy for corrections (manager-notice.ts).
  if (message.format === "received") return <span className="block text-xs text-muted-foreground">{t("historyReceiptOldTemplate")}</span>
  if (!message.pdfSkipped) return null
  return <span className="block text-xs text-muted-foreground">
    {message.pdfSkipped === "not_utility" ? t("historyPdfNotUtility") : t("historyPdfFailed", { reason: message.pdfSkipped })}</span>
}

/** Meta's reason, when it is one the manager can act on (131042: the WhatsApp account's payment). */
function FailureReason({ error }: { error: string | undefined }) {
  const t = useTranslations("pharmacyPhoneOrders")
  return error === "meta_131042" ? <span className="block text-xs text-muted-foreground">{t("historyMetaPayment")}</span> : null
}

function HistoryRow({ at, locale, children }: { at: string | undefined; locale: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{at ? formatOrderDate(at, locale, "time") : ""}</span>
      <span>{children}</span>
    </li>
  )
}

function ProductPicker({ orderId, picker, busy, onClose, onChoose }: {
  orderId: string; picker: Picker; busy: boolean; onClose: () => void
  onChoose: (item: CatalogItem, quantity: number, unit: string) => Promise<void>
}) {
  const t = useTranslations("pharmacyPhoneOrders")
  const locale = useLocale()
  const [text, setText] = useState(picker.mode === "pick" ? picker.line.spokenText : "")
  const [result, setResult] = useState<{ observedAt?: string; items: CatalogItem[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState<CatalogItem | null>(null)
  const [quantity, setQuantity] = useState("1")
  const [unit, setUnit] = useState("qutu")

  useEffect(() => {
    const query = text.trim()
    if (query.length < 2) return
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/v1/pharmacy-orders/${orderId}/catalog?q=${encodeURIComponent(query)}`, { cache: "no-store" })
      setFailed(!response.ok)
      setResult(response.ok ? (await response.json()).data : null)
    }, 300)
    return () => clearTimeout(timer)
  }, [orderId, text])

  const adding = picker.mode === "add"
  const title = adding ? t("pickerAddTitle") : t("pickerTitle")
  // A query under two letters shows nothing, whatever the last answer was.
  const shown = text.trim().length >= 2 ? result : null
  const items = useMemo(() => shown?.items ?? [], [shown])

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <DialogContent>
        <Input autoFocus value={text} placeholder={t("pickerSearch")} onChange={event => { setText(event.target.value); setChosen(null) }} />
        {shown?.observedAt ? <p className="mt-1 text-[11px] text-muted-foreground">{t("pickerFrom", { date: formatOrderDate(shown.observedAt, locale, false) })}</p> : null}
        {failed ? <p className="mt-3 text-sm text-red-600">{t("errorCatalog")}</p> : null}
        {shown && !items.length ? <p className="mt-3 text-sm text-muted-foreground">{t("pickerEmpty")}</p> : null}
        <ul className="mt-3 divide-y divide-border">
          {items.map(item => (
            <li key={item.externalId} className={cn("flex items-center justify-between gap-3 py-2", chosen?.externalId === item.externalId && "bg-muted/40")}>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{readableProductName(item.name)}</div>
                <div className="text-[11px] text-muted-foreground">
                  {t("code", { code: item.itemCode })}{item.price ? ` · ${formatMoney(item.price.amount, locale)} AZN / ${item.price.per}` : ""}
                </div>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                if (!adding) { void onChoose(item, 0, ""); return }
                setChosen(item)
                if (item.price) setUnit(item.price.per)
              }}>{t("pickerChoose")}</Button>
            </li>
          ))}
        </ul>
        {adding && chosen ? (
          <div className="mt-3 flex items-end gap-3">
            <label className="text-xs text-muted-foreground">{t("pickerQty")}
              <Input className="mt-1 w-24" inputMode="numeric" value={quantity} onChange={event => setQuantity(event.target.value.replace(/\D/g, ""))} />
            </label>
            <label className="text-xs text-muted-foreground">{t("pickerUnit")}
              <Input className="mt-1 w-28" value={unit} onChange={event => setUnit(event.target.value)} />
            </label>
          </div>
        ) : null}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        {adding ? <Button disabled={busy || !chosen || !Number(quantity) || !unit.trim()}
          onClick={() => chosen && void onChoose(chosen, Number(quantity), unit.trim())}>{t("pickerAdd")}</Button> : null}
      </DialogFooter>
    </Dialog>
  )
}

function RejectDialog({ busy, onClose, onReject }: { busy: boolean; onClose: () => void; onReject: (reason: string) => Promise<void> }) {
  const t = useTranslations("pharmacyPhoneOrders")
  const [reason, setReason] = useState("")
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("rejectTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <label className="text-xs text-muted-foreground">{t("rejectReason")}
          <Textarea className="mt-1" rows={3} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
        </label>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button variant="outline" className="text-red-600" disabled={busy || !reason.trim()} onClick={() => void onReject(reason.trim())}>{t("rejectSubmit")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
