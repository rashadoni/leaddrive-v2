"use client"

/**
 * «Kassa» — the till (docs/module-plans/trial-and-pos.md, stage 1; owner 2026-12-22, mock
 * `docs/mockups/trial-and-pos` — «Давай»): goods on the left, the receipt on the right. A product is
 * pressed or its barcode scanned and it lands on the receipt; «Ödəniş al» asks how the customer pays
 * and shows the change; «Çeki çıxar» records the sale and shows the receipt as a strip of paper.
 *
 * The screen sends products and quantities; the server counts the money from the catalog with the
 * same functions this file shows it with (`lib/pos/sale.ts`). A sale carries one key for as long as
 * the cart stands, so a second press — or a retry after a lost answer — is the same receipt.
 *
 * The receipt is not fiscal until an e-kassa device is connected (stage 2) — the screen says so on
 * every receipt. A barcode scanner needs no click: a scan anywhere on the page lands on the receipt
 * (`lib/loyalty/till-scanner.ts`, the reader the loyalty till uses).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, ArrowRight, Banknote, CheckCircle2, Gift, Loader2, Minus, Plus, Printer, ScanBarcode, Search, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createScanReader } from "@/lib/loyalty/till-scanner"
import {
  cashSuggestions, countCart, fromCents, readBarcode, settlePayment,
  type PaymentProblem, type PosCartLine, type PosItem, type PosMethod,
} from "@/lib/pos/sale"
import type { PosContext, ReceiptView, ShiftView } from "@/lib/pos/store"
import { posMoney, posQuantity, receiptText } from "@/lib/pos/text"
import { ReceiptPaper, useReceiptWords } from "./receipt-paper"
import { RefundDialog, type RefundDone } from "./refund-dialog"

interface Till {
  context: PosContext
  shift: ShiftView | null
  cashier: string
  maySell: boolean
  answersForDesk: boolean
  loyalty: boolean
}

interface Member {
  contactId: string
  name: string
  points: number
  phone: string | null
}

type Points = { earned: number; balance: number } | { refused: string } | null

type DetectorLike = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>> }
type DetectorMaker = new (options?: { formats?: string[] }) => DetectorLike

const PAYMENT_PROBLEMS: Record<PaymentProblem, string> = { cash_short: "cashShort", bad_amount: "badAmount", split_whole: "splitWhole", bad_method: "failed" }
const CARD = "rounded-2xl border border-border bg-card"
const FIELD = "h-12 w-full rounded-xl border border-input bg-background px-4 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
const newKey = () => `s-${crypto.randomUUID()}`

async function api<T>(path: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; code: string; extra: Record<string, unknown> }> {
  try {
    const response = await fetch(path, init ? { ...init, headers: { "content-type": "application/json" } } : undefined)
    const json = await response.json().catch(() => null)
    if (response.ok && json?.success) return { ok: true, data: json.data as T }
    return { ok: false, code: typeof json?.code === "string" ? json.code : "FAILED", extra: (json ?? {}) as Record<string, unknown> }
  } catch {
    return { ok: false, code: "FAILED", extra: {} }
  }
}

export function PosTill() {
  const t = useTranslations("pos")
  const locale = useLocale()
  const words = useReceiptWords()
  const [till, setTill] = useState<Till | null>(null)
  const [failed, setFailed] = useState(false)
  const [items, setItems] = useState<PosItem[]>([])
  const [found, setFound] = useState({ total: 0, sellable: 0 })
  const [known, setKnown] = useState<Record<string, PosItem>>({})
  const [query, setQuery] = useState("")
  const [searched, setSearched] = useState("")
  const [cart, setCart] = useState<PosCartLine[]>([])
  const [saleKey, setSaleKey] = useState(newKey)
  const [step, setStep] = useState<"cart" | "pay">("cart")
  const [method, setMethod] = useState<PosMethod>("cash")
  const [given, setGiven] = useState<string | null>(null)
  const [cardPart, setCardPart] = useState("")
  const [notice, setNotice] = useState<{ tone: "info" | "bad"; text: string } | null>(null)
  const [pendingCode, setPendingCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ receipt: ReceiptView; points: Points; member: Member | null; returned?: "taken_back" | "kept" | null } | null>(null)
  const [refund, setRefund] = useState<ReceiptView | null>(null)
  const [opening, setOpening] = useState("")
  const [openProblem, setOpenProblem] = useState(false)
  const [member, setMember] = useState<Member | null>(null)
  const [memberQuery, setMemberQuery] = useState<string | null>(null)
  const [memberProblem, setMemberProblem] = useState(false)
  const [camera, setCamera] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const frameRef = useRef(0)

  const money = useCallback((amount: number) => posMoney(amount, till?.context.currency ?? "", locale), [locale, till?.context.currency])
  const remember = useCallback((list: PosItem[]) => setKnown((current) => ({ ...current, ...Object.fromEntries(list.map((item) => [item.id, item])) })), [])

  useEffect(() => {
    let stale = false
    void api<Till>("/api/v1/pos/till").then((answer) => {
      if (stale) return
      if (answer.ok) setTill(answer.data)
      else setFailed(true)
    })
    return () => { stale = true }
  }, [])

  // The goods: asked again a moment after the cashier stops typing.
  useEffect(() => {
    if (!till?.shift) return
    let stale = false
    const timer = setTimeout(async () => {
      const answer = await api<{ items: PosItem[]; total: number; sellable: number }>(`/api/v1/pos/catalog?q=${encodeURIComponent(query.trim())}`)
      if (stale || !answer.ok) return
      setItems(answer.data.items)
      setFound({ total: answer.data.total, sellable: answer.data.sellable })
      setSearched(query.trim())
      remember(answer.data.items)
    }, query ? 250 : 0)
    return () => { stale = true; clearTimeout(timer) }
  }, [query, remember, till?.shift])

  const counted = useMemo(() => {
    const catalog = new Map(Object.values(known).map((item) => [item.id, item]))
    return countCart(cart, catalog, till?.context.vatPct ?? 0)
  }, [cart, known, till?.context.vatPct])
  const totalCents = counted.ok ? counted.cart.totalCents : 0
  const quantityOf = (productId: string) => cart.find((line) => line.productId === productId)?.quantity ?? 0

  const add = useCallback((item: PosItem, by = 1) => {
    remember([item])
    setNotice(null)
    setStep("cart")
    setCart((current) => {
      const standing = current.find((line) => line.productId === item.id)
      if (!standing) return by > 0 ? [...current, { productId: item.id, quantity: by }] : current
      const next = Math.round((standing.quantity + by) * 1000) / 1000
      return next > 0 ? current.map((line) => (line.productId === item.id ? { ...line, quantity: next } : line)) : current.filter((line) => line.productId !== item.id)
    })
  }, [remember])

  const clear = useCallback(() => {
    setCart([]); setStep("cart"); setMethod("cash"); setGiven(null); setCardPart(""); setSaleKey(newKey()); setMember(null); setMemberQuery(null); setNotice(null); setPendingCode(null)
  }, [])

  /** A scanned or typed code: the product it stands for lands on the receipt; an unknown code may be given to a product. */
  const takeCode = useCallback(async (raw: string) => {
    const code = readBarcode(raw)
    if (!code || !till?.shift || done) return
    const local = Object.values(known).find((item) => item.barcodes.includes(code))
    if (local) return add(local)
    const answer = await api<{ item: PosItem }>(`/api/v1/pos/catalog?barcode=${encodeURIComponent(code)}`)
    if (answer.ok) return add(answer.data.item)
    setNotice({ tone: "bad", text: t("barcode.unknown", { code }) })
    setPendingCode(till.maySell ? code : null)
  }, [add, done, known, t, till])

  const onScan = useRef(takeCode)
  useEffect(() => { onScan.current = takeCode })
  useEffect(() => {
    const read = createScanReader()
    const listen = (event: KeyboardEvent) => {
      const { code, swallow } = read(event)
      if (swallow) { event.preventDefault(); event.stopPropagation() }
      if (code) void onScan.current(code)
    }
    window.addEventListener("keydown", listen, true)
    return () => window.removeEventListener("keydown", listen, true)
  }, [])

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(frameRef.current)
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setCamera(false)
  }, [])
  useEffect(() => stopCamera, [stopCamera])

  const startCamera = useCallback(async () => {
    const Detector = (window as unknown as { BarcodeDetector?: DetectorMaker }).BarcodeDetector
    if (!Detector || !navigator.mediaDevices?.getUserMedia) return setNotice({ tone: "bad", text: t("cameraNone") })
    setNotice(null)
    setCamera(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
      streamRef.current = stream
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play() }
      const detector = new Detector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"] })
      let last = ""
      let lastAt = 0
      const tick = async () => {
        if (!videoRef.current || !streamRef.current) return
        try {
          const codes = await detector.detect(videoRef.current)
          const value = codes[0]?.rawValue
          // The same code held in front of the camera is one scan, not one a frame.
          if (value && (value !== last || Date.now() - lastAt > 2000)) { last = value; lastAt = Date.now(); void onScan.current(value) }
        } catch { /* a frame that would not read — the next one will */ }
        frameRef.current = requestAnimationFrame(tick)
      }
      frameRef.current = requestAnimationFrame(tick)
    } catch {
      stopCamera()
      setNotice({ tone: "bad", text: t("cameraDenied") })
    }
  }, [stopCamera, t])

  const press = async (item: PosItem) => {
    if (!pendingCode) return add(item)
    const code = pendingCode
    const answer = await api<{ item: PosItem }>("/api/v1/pos/barcodes", { method: "POST", body: JSON.stringify({ productId: item.id, code }) })
    if (answer.ok) {
      setItems((current) => current.map((row) => (row.id === item.id ? answer.data.item : row)))
      add(answer.data.item)
      setPendingCode(null)
      return setNotice({ tone: "info", text: t("barcode.bound", { name: item.name }) })
    }
    setNotice({ tone: "bad", text: answer.code === "BARCODE_TAKEN" ? t("barcode.taken", { name: String(answer.extra.productName ?? "") }) : t("barcode.failed") })
    setPendingCode(null)
  }

  const openShift = async () => {
    if (busy) return
    setBusy(true)
    const answer = await api<{ shift: ShiftView }>("/api/v1/pos/shift", { method: "POST", body: JSON.stringify({ openingCash: opening.trim() === "" ? "0" : opening }) })
    setBusy(false)
    if (!answer.ok) return setOpenProblem(true)
    setTill((current) => (current ? { ...current, shift: answer.data.shift } : current))
  }

  const findMember = async () => {
    const code = (memberQuery ?? "").trim()
    if (!code) return
    setMemberProblem(false)
    try {
      const response = await fetch("/api/v1/loyalty-accounts/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })
      const json = await response.json().catch(() => null)
      const row = json?.member
      if (!response.ok || !row?.contactId) return setMemberProblem(true)
      setMember({ contactId: row.contactId, name: row.name || "—", points: Number(row.points) || 0, phone: typeof row.phone === "string" ? row.phone : null })
      setMemberQuery(null)
    } catch {
      setMemberProblem(true)
    }
  }

  const settled = useMemo(
    () => settlePayment(totalCents, { method, cashGiven: method === "card" ? null : given, cardPart: method === "split" ? cardPart : null }),
    [cardPart, given, method, totalCents],
  )

  const issue = async () => {
    if (busy || !counted.ok) return
    if (!settled.ok) return setNotice({ tone: "bad", text: t(`problem.${PAYMENT_PROBLEMS[settled.problem]}`) })
    setBusy(true)
    setNotice(null)
    const answer = await api<{ receipt: ReceiptView; points: Points }>("/api/v1/pos/sales", {
      method: "POST",
      body: JSON.stringify({ requestKey: saleKey, lines: cart, payment: { method, cashGiven: method === "card" ? null : given, cardPart: method === "split" ? cardPart : null }, contactId: member?.contactId ?? null }),
    })
    setBusy(false)
    if (answer.ok) {
      setDone({ receipt: answer.data.receipt, points: answer.data.points, member })
      return clear()
    }
    if (answer.code === "NO_OPEN_SHIFT") { setTill((current) => (current ? { ...current, shift: null } : current)); return setNotice({ tone: "bad", text: t("problem.noShift") }) }
    if (answer.code === "CART_UNKNOWN_PRODUCT" || answer.code === "CART_NO_PRICE") {
      const gone = String(answer.extra.productId ?? "")
      setCart((current) => current.filter((line) => line.productId !== gone))
      setStep("cart")
      return setNotice({ tone: "bad", text: t("problem.productGone") })
    }
    if (answer.code === "UNKNOWN_CUSTOMER" || answer.code === "LOYALTY_OFF") { setMember(null); return setNotice({ tone: "bad", text: t("problem.customer") }) }
    const payment = /^PAYMENT_(.+)$/.exec(answer.code)?.[1].toLowerCase() as PaymentProblem | undefined
    setNotice({ tone: "bad", text: t(`problem.${payment && PAYMENT_PROBLEMS[payment] ? PAYMENT_PROBLEMS[payment] : "failed"}`) })
  }

  if (failed) return <p className="rounded-2xl border border-destructive/40 bg-destructive/10 px-5 py-4 text-sm text-destructive" data-testid="pos-failed">{t("loadFailed")}</p>
  if (!till) return <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="pos-loading"><Loader2 className="h-4 w-4 animate-spin" />{t("loading")}</p>

  // ── No open shift ─────────────────────────────────────────────────────────
  if (!till.shift) {
    return (
      <div className={`${CARD} mx-auto grid max-w-xl gap-4 p-6`} data-testid="pos-open-shift">
        <div>
          <h2 className="text-xl font-bold">{t("open.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{till.maySell ? t("open.text") : t("viewOnly")}</p>
        </div>
        {notice ? <p className="text-sm font-medium text-destructive" role="alert">{notice.text}</p> : null}
        {till.maySell ? (
          <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void openShift() }}>
            <label className="grid gap-1.5 text-sm font-semibold">
              {t("open.cashLabel")}
              <input className={FIELD} inputMode="decimal" value={opening} placeholder="0,00" aria-invalid={openProblem} onChange={(event) => { setOpening(event.target.value); setOpenProblem(false) }} data-testid="pos-opening-cash" />
            </label>
            {openProblem ? <p className="text-sm font-medium text-destructive" role="alert" data-testid="pos-opening-problem">{t("open.badAmount")}</p> : null}
            <Button type="submit" className="h-12 justify-self-start px-6 text-[15px] font-bold" disabled={busy} data-testid="pos-open-button">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{t("open.button")}
            </Button>
          </form>
        ) : null}
      </div>
    )
  }

  // ── The receipt that was just issued ──────────────────────────────────────
  if (done) {
    const { receipt } = done
    const methodWord = receipt.cardAmount > 0 && receipt.cashAmount > 0 ? t("payment.split") : receipt.cardAmount > 0 ? t("payment.card") : t("payment.cash")
    const message = receiptText(receipt, till.context.company, words, locale)
    const phone = (done.member?.phone ?? "").replace(/\D/g, "")
    const whatsapp = `https://wa.me/${phone.length >= 9 ? phone : ""}?text=${encodeURIComponent(message)}`
    const points = done.points
    return (
      <div className={`${CARD} overflow-hidden`} data-testid="pos-done">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
          <h2 className="text-xl font-bold">{t("done.title", { number: receipt.number })}</h2>
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">{t("shiftChip", { number: receipt.shiftNumber, name: receipt.cashierName })}</span>
        </div>
        <div className="flex flex-wrap items-start gap-6 p-6">
          <ReceiptPaper receipt={receipt} company={till.context.company} />
          <div className="grid min-w-0 flex-1 basis-[280px] gap-3">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <div className="font-semibold" data-testid="pos-done-title">{receipt.kind === "refund" ? t("done.returned") : t("done.sold")}</div>
                <div className="text-sm text-muted-foreground">{t("done.line", { amount: money(receipt.total), method: methodWord })}</div>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3" data-testid="pos-not-fiscal">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <div className="font-semibold">{t("done.notFiscalTitle")}</div>
                <div className="text-sm text-muted-foreground">{t("done.notFiscalText")}</div>
              </div>
            </div>
            {points || done.returned ? (
              <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3" data-testid="pos-points">
                <Gift className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="text-sm">
                  {done.returned ? (
                    <div className="font-semibold">{done.returned === "taken_back" ? t("refund.pointsBack") : t("refund.pointsKept")}</div>
                  ) : points && "earned" in points ? (
                    <>
                      <div className="font-semibold">{t("done.pointsTitle", { name: done.member?.name ?? receipt.customerName ?? "", points: points.earned })}</div>
                      {points.balance >= 0 ? <div className="text-muted-foreground">{t("done.pointsBalance", { balance: points.balance })}</div> : null}
                    </>
                  ) : (
                    <div className="font-semibold">{points && "refused" in points && points.refused === "AWARD_LIMIT" ? t("done.pointsLimit") : t("done.pointsRefused")}</div>
                  )}
                </div>
              </div>
            ) : null}
            <div className="mt-1 flex flex-wrap gap-3">
              <Button className="h-12 px-6 text-[15px] font-bold" onClick={() => setDone(null)} data-testid="pos-new-sale">
                {t("done.newSale")}<ArrowRight className="ml-2 h-4 w-4" />
              </Button>
              <Button variant="outline" className="h-12 px-5 text-[15px]" onClick={() => window.print()} data-testid="pos-print">
                <Printer className="mr-2 h-4 w-4" />{t("done.print")}
              </Button>
              <Button asChild variant="outline" className="h-12 px-5 text-[15px]">
                <a href={whatsapp} target="_blank" rel="noopener noreferrer" data-testid="pos-whatsapp"><Send className="mr-2 h-4 w-4" />{t("done.whatsapp")}</a>
              </Button>
            </div>
            {receipt.kind === "sale" && till.maySell ? (
              <button type="button" className="justify-self-start text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setRefund(receipt)} data-testid="pos-refund-open">
                {t("done.refund")}
              </button>
            ) : null}
          </div>
        </div>
        {refund ? (
          <RefundDialog
            receipt={refund}
            onClose={() => setRefund(null)}
            onDone={(result: RefundDone) => { setRefund(null); setDone({ receipt: result.receipt, points: null, member: done.member, returned: result.points }) }}
          />
        ) : null}
      </div>
    )
  }

  // ── Goods and the receipt ─────────────────────────────────────────────────
  const lines = counted.ok ? counted.cart.lines : []
  const cashCents = settled.ok ? settled.payment.cashCents : method === "card" ? 0 : totalCents
  const methodButton = (value: PosMethod, label: string) => (
    <button
      type="button"
      key={value}
      data-crm-color-role="toggle"
      aria-pressed={method === value}
      className={`h-10 flex-1 rounded-lg px-3 text-sm font-semibold transition-colors ${method === value ? "border border-border bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
      onClick={() => { setMethod(value); setGiven(null); setCardPart(""); setNotice(null) }}
      data-testid={`pos-method-${value}`}
    >
      {label}
    </button>
  )

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,1fr)]" data-testid="pos-till">
      <section className={`${CARD} min-w-0 overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-xl font-bold">{t("goods")}</h2>
          <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400" data-testid="pos-shift-chip">{t("shiftChip", { number: till.shift.number, name: till.cashier })}</span>
        </div>
        <div className="grid gap-4 p-5">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              // Enter on a typed barcode is a scan; on a name that left one product — that product.
              const code = readBarcode(query)
              const exact = code ? items.find((item) => item.barcodes.includes(code)) : null
              if (exact) { add(exact); setQuery("") } else if (items.length === 1 && searched === query.trim()) { add(items[0]); setQuery("") } else if (code && /^\d{6,}$/.test(code)) { void takeCode(code); setQuery("") }
            }}
          >
            <label className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input className={`${FIELD} pl-11`} value={query} placeholder={t("search")} aria-label={t("search")} onChange={(event) => setQuery(event.target.value)} data-testid="pos-search" />
            </label>
            <Button type="button" variant="outline" className="h-12 px-5 text-[15px]" onClick={() => (camera ? stopCamera() : void startCamera())} data-testid="pos-scan">
              <ScanBarcode className="mr-2 h-4 w-4" />{camera ? t("scanStop") : t("scan")}
            </Button>
          </form>
          {camera ? <video ref={videoRef} className="max-h-[260px] w-full rounded-xl bg-black object-cover" muted playsInline /> : null}
          {pendingCode ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm" data-testid="pos-bind">
              <span className="font-medium">{t("barcode.bindHint", { code: pendingCode })}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setPendingCode(null); setNotice(null) }}>{t("barcode.cancel")}</Button>
            </div>
          ) : notice && step === "cart" ? (
            <p className={`rounded-xl px-4 py-3 text-sm font-medium ${notice.tone === "bad" ? "border border-destructive/40 bg-destructive/10 text-destructive" : "border border-emerald-500/40 bg-emerald-500/10"}`} role="status" data-testid="pos-notice">{notice.text}</p>
          ) : null}

          {found.sellable === 0 && !searched ? (
            <div className="grid justify-items-start gap-3 rounded-xl border border-dashed border-border px-5 py-8" data-testid="pos-empty">
              <h3 className="text-lg font-bold">{t("empty.title")}</h3>
              <p className="max-w-xl text-sm text-muted-foreground">{t("empty.text")}</p>
              <Button asChild variant="outline"><Link href="/products/new">{t("empty.button")}</Link></Button>
            </div>
          ) : items.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground" data-testid="pos-nothing">{t("nothingFound", { q: searched })}</p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]" data-testid="pos-goods">
              {items.map((item) => {
                const quantity = quantityOf(item.id)
                return (
                  <button
                    type="button"
                    key={item.id}
                    disabled={!till.maySell}
                    className={`flex min-h-[104px] flex-col rounded-xl border p-3 text-left transition-colors hover:border-foreground/40 disabled:opacity-60 ${quantity > 0 ? "border-foreground/50 bg-muted/60" : "border-border bg-background"}`}
                    onClick={() => void press(item)}
                    data-testid={`pos-item-${item.id}`}
                  >
                    <span className="break-words text-sm font-semibold leading-snug">{item.name}</span>
                    <span className="mt-0.5 break-all text-[11px] text-muted-foreground">{item.barcodes[0] ?? item.sku ?? ""}</span>
                    <span className="mt-auto flex items-center justify-between gap-2 pt-2">
                      <span className="whitespace-nowrap text-sm font-bold tabular-nums">{money(item.price)}</span>
                      <span className={`grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs font-bold ${quantity > 0 ? "bg-foreground text-background" : "border border-border text-muted-foreground"}`}>
                        {quantity > 0 ? posQuantity(quantity, locale) : <Plus className="h-3.5 w-3.5" />}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {found.total > items.length ? <p className="text-sm text-muted-foreground" data-testid="pos-more">{t("more", { count: found.total - items.length })}</p> : null}
          <p className="text-xs text-muted-foreground">{t("scannerHint")}</p>
        </div>
      </section>

      <section className={`${CARD} min-w-0 overflow-hidden`} data-testid="pos-cart">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-xl font-bold">{t("cart.title")} {counted.ok ? <span className="ml-1 text-sm font-normal text-muted-foreground">{t("cart.count", { count: counted.cart.pieces })}</span> : null}</h2>
          {cart.length ? <button type="button" className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={clear} data-testid="pos-clear">{t("cart.clear")}</button> : null}
        </div>
        <div className="grid gap-4 p-5">
          {till.loyalty ? (
            <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm" data-testid="pos-customer">
              {member ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold"><Gift className="h-4 w-4" />{member.name}<span className="font-normal text-muted-foreground">· {t("customer.points", { points: member.points })}</span></span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setMember(null)} data-testid="pos-customer-drop">{t("customer.without")}</Button>
                </div>
              ) : memberQuery === null ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">{t("customer.hint")}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setMemberQuery("")} data-testid="pos-customer-add">{t("customer.add")}</Button>
                </div>
              ) : (
                <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void findMember() }}>
                  <div className="flex gap-2">
                    <input className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" autoFocus value={memberQuery} placeholder={t("customer.placeholder")} aria-label={t("customer.placeholder")} onChange={(event) => { setMemberQuery(event.target.value); setMemberProblem(false) }} data-testid="pos-customer-query" />
                    <Button type="submit" size="sm" variant="outline" className="h-10" data-testid="pos-customer-find">{t("customer.find")}</Button>
                    <Button type="button" size="sm" variant="ghost" className="h-10" aria-label={t("barcode.cancel")} onClick={() => { setMemberQuery(null); setMemberProblem(false) }}><X className="h-4 w-4" /></Button>
                  </div>
                  {memberProblem ? <p className="text-sm font-medium text-destructive" role="alert" data-testid="pos-customer-problem">{t("customer.notFound")}</p> : null}
                </form>
              )}
            </div>
          ) : null}

          {lines.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground" data-testid="pos-cart-empty">{t("cart.empty")}</p>
          ) : (
            <div className="grid" data-testid="pos-lines">
              {lines.map((line) => (
                <div key={line.productId} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-3 last:border-b-0" data-testid={`pos-line-${line.productId}`}>
                  <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                    <div className="break-words text-sm font-semibold">{line.name}</div>
                    <div className="text-xs text-muted-foreground">{t("cart.each", { price: money(line.price), quantity: posQuantity(line.quantity, locale) })}</div>
                  </div>
                  <div className="flex items-center rounded-lg border border-border">
                    <button type="button" className="grid h-9 w-9 place-items-center text-muted-foreground hover:text-foreground" aria-label={t("cart.less")} onClick={() => add(known[line.productId], -1)} data-testid={`pos-less-${line.productId}`}><Minus className="h-4 w-4" /></button>
                    <span className="min-w-8 text-center text-sm font-bold tabular-nums">{posQuantity(line.quantity, locale)}</span>
                    <button type="button" className="grid h-9 w-9 place-items-center text-muted-foreground hover:text-foreground" aria-label={t("cart.more")} onClick={() => add(known[line.productId], 1)} data-testid={`pos-more-${line.productId}`}><Plus className="h-4 w-4" /></button>
                  </div>
                  <div className="ml-auto w-24 whitespace-nowrap text-right text-sm font-bold tabular-nums">{money(line.total)}</div>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-1.5 border-t border-border pt-4">
            {counted.ok && counted.cart.vatCents > 0 ? (
              <div className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
                <span>{t("vat", { pct: posQuantity(till.context.vatPct, locale) })}</span>
                <span className="whitespace-nowrap tabular-nums" data-testid="pos-vat">{money(fromCents(counted.cart.vatCents))}</span>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">{t("total")}</span>
              <span className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="pos-total">{money(fromCents(totalCents))}</span>
            </div>
          </div>

          {step === "cart" ? (
            <Button className="h-auto min-h-14 w-full whitespace-normal py-2 text-base font-bold" disabled={!counted.ok || !till.maySell} onClick={() => { setStep("pay"); setNotice(null) }} data-testid="pos-pay">
              <Banknote className="mr-2 h-5 w-5" />{t("pay", { amount: money(fromCents(totalCents)) })}
            </Button>
          ) : (
            <div className="grid gap-3" data-testid="pos-payment">
              <div className="text-sm font-semibold">{t("payment.how")}</div>
              <div className="flex gap-1 rounded-xl border border-border bg-muted/50 p-1">
                {methodButton("cash", t("payment.cash"))}{methodButton("card", t("payment.card"))}{methodButton("split", t("payment.split"))}
              </div>
              {method === "split" ? (
                <label className="grid gap-1.5 text-sm font-semibold">
                  {t("payment.cardPart")}
                  <input className={FIELD} inputMode="decimal" value={cardPart} placeholder="0,00" onChange={(event) => { setCardPart(event.target.value); setGiven(null); setNotice(null) }} data-testid="pos-card-part" />
                  {settled.ok ? <span className="font-normal text-muted-foreground" data-testid="pos-cash-part">{t("payment.cashPart", { amount: money(fromCents(settled.payment.cashCents)) })}</span> : null}
                </label>
              ) : null}
              {method !== "card" && (method === "cash" || settled.ok || given !== null) ? (
                <div className="grid gap-2">
                  <div className="text-sm text-muted-foreground">{t("payment.given")}</div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" data-crm-color-role="toggle" aria-pressed={given === null} className={`h-10 rounded-full border px-4 text-sm font-semibold ${given === null ? "border-foreground/60 bg-muted" : "border-border text-muted-foreground"}`} onClick={() => { setGiven(null); setNotice(null) }} data-testid="pos-given-exact">{t("payment.exact")}</button>
                    {cashSuggestions(cashCents).map((cents) => {
                      const value = String(fromCents(cents))
                      return (
                        <button type="button" key={cents} data-crm-color-role="toggle" aria-pressed={given === value} className={`h-10 rounded-full border px-4 text-sm font-semibold tabular-nums ${given === value ? "border-foreground/60 bg-muted" : "border-border text-muted-foreground"}`} onClick={() => { setGiven(value); setNotice(null) }} data-testid={`pos-given-${cents}`}>
                          {money(fromCents(cents))}
                        </button>
                      )
                    })}
                  </div>
                  <input className={FIELD} inputMode="decimal" value={given ?? ""} placeholder={t("payment.other")} aria-label={t("payment.other")} onChange={(event) => { setGiven(event.target.value === "" ? null : event.target.value); setNotice(null) }} data-testid="pos-given" />
                </div>
              ) : null}
              {settled.ok && settled.payment.changeCents > 0 ? (
                <div className="flex items-baseline justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3">
                  <span className="text-sm">{t("payment.change")}</span>
                  <span className="whitespace-nowrap text-2xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400" data-testid="pos-change">{money(fromCents(settled.payment.changeCents))}</span>
                </div>
              ) : null}
              {notice ? <p className="text-sm font-medium text-destructive" role="alert" data-testid="pos-payment-problem">{notice.text}</p> : null}
              <div className="flex flex-wrap items-center gap-4">
                <Button className="h-12 px-6 text-[15px] font-bold" disabled={busy || !counted.ok} onClick={() => void issue()} data-testid="pos-issue">
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{t("payment.issue")}
                </Button>
                <button type="button" className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => { setStep("cart"); setNotice(null) }} data-testid="pos-pay-back">{t("payment.back")}</button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
