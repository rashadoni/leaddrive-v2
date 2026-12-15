"use client"

/**
 * The loyalty till (owner 2026-12-07, mockup «Касса делает всё» — «Давай»):
 * find the customer — by phone, card number or QR — then «Покупка» or «Выдать
 * награду».
 *
 * The cashier types the bill only. The server checks the promo code, works out
 * the most points the customer can pay with at the company's rate, what is left
 * to pay and the points that earns (`…/till/quote`), and records the purchase by
 * the same plan (`…/till/purchase`) — what the summary shows is what is written.
 * Paying with points is confirmed by the customer's WhatsApp code, like a
 * reward (`…/till/code` with `pointsPayment`). A purchase is cancelled within 30
 * minutes by its cashier (or an administrator). Points typed by hand are not the
 * till's: an administrator does that on the member's page.
 *
 * On a phone the same in one column; «К оплате» and «Провести» stay at the
 * bottom of the screen.
 *
 * A QR scanner needs no click: a scan anywhere on the page opens that customer (src/lib/loyalty/till-scanner.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, Check, Loader2, ScanLine, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { TillRewards, type TillGuard } from "@/components/loyalty/till-rewards"
import { TillOperations, cancelError } from "@/components/loyalty/till-operations"
import { cameraProblem, createScanReader, documentAllowsCamera, type CameraProblem } from "@/lib/loyalty/till-scanner"
import { seedLanguage, shownRuleName } from "@/lib/loyalty/seed-texts"
import { tillMoney } from "@/components/loyalty/till-money"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { formatDate } from "@/lib/format-date"
import { getCurrencySymbol } from "@/lib/currency"

interface Member {
  accountId: string | null
  contactId: string
  name: string | null
  email: string | null
  points: number
  lifetimePoints: number
  tier: string | null
  cardTail: string
  phone: string | null
  tierName: string | null
  tierMultiplier: number
  nextTier: { name: string; pointsToGo: number } | null
  lastVisitAt: string | null
  pointValue: string | null
  currency: string
}

interface Quote {
  currency: string
  pointValue: string | null
  balance: number
  amount: number
  promo:
    | null
    | { status: "ok"; code: string; discount: number; discountType: "percentage" | "fixed"; discountValue: number; validUntil: string | null }
    | { status: "refused"; code: string; reason: string; minOrderAmount: number | null }
  promoDiscount: number
  pointsMax: number
  pointsSpent: number
  pointsValue: number
  pointsProblem: "no_rate" | "too_many" | "too_few" | null
  pay: number
  earn: { points: number; ruleName: string | null; base: number; multiplier: number; source: string }
  pointsNeedCode: boolean
}

interface Done {
  id: string
  paid: number
  currency: string
  spent: number
  earned: number
  balance: number
  tier: string | null
  tierChanged: boolean
  cancelUntil: string
}

type Step =
  | { at: "form" }
  | { at: "sending" }
  | { at: "code"; sentTo: string }
  | { at: "noCode"; why: string }
  | { at: "done"; done: Done }

// BarcodeDetector is shipped by Chromium browsers; not in lib.dom types.
type BarcodeDetectorLike = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike
  }
}

/** «48,50» / «48.50» → 48.5; null when it is not an amount with at most two decimals. */
function readAmount(text: string): number | null {
  const clean = text.replace(/\s/g, "").replace(",", ".")
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null
  const value = Number(clean)
  return value > 0 ? value : null
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function initials(name: string | null): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "•"
}

const PROMO_REASON: Record<string, string> = {
  not_found: "promoNotFound",
  inactive: "promoInactive",
  not_yet_valid: "promoNotYet",
  expired: "promoExpired",
  currency_mismatch: "promoCurrency",
  min_order_not_met: "promoMinOrder",
  usage_limit_exceeded: "promoUsedUp",
  per_customer_limit_exceeded: "promoUsedByClient",
  malformed_code: "promoBroken",
}

const CAMERA_ERROR: Record<CameraProblem, string> = {
  reload: "errorCameraReload",
  denied: "errorCameraDenied",
  none: "errorCameraNone",
  busy: "errorCameraBusy",
  unknown: "errorCamera",
}

const CODE_ERROR: Record<string, string> = {
  CODE_WRONG: "rewardErrCodeWrong",
  CODE_EXPIRED: "rewardErrCodeExpired",
  CODE_LOCKED: "rewardErrCodeLocked",
  CODE_NONE: "rewardErrCodeNone",
  CODE_REQUIRED: "rewardErrCodeRequired",
}

export default function LoyaltyTillPage() {
  const t = useTranslations("slice2.loyaltyTill")
  const tp = useTranslations("slice2.loyaltyPos")
  const locale = useLocale()
  const { data: session } = useSession()

  const [query, setQuery] = useState("")
  const [member, setMember] = useState<Member | null>(null)
  const [mayOperate, setMayOperate] = useState(true)
  const [guard, setGuard] = useState<TillGuard | null>(null)
  const [resolving, setResolving] = useState(false)
  const [findError, setFindError] = useState<string | null>(null)
  const [tab, setTab] = useState<"buy" | "reward">("buy")

  const [amountText, setAmountText] = useState("")
  const [promoText, setPromoText] = useState("")
  const [promoApplied, setPromoApplied] = useState<string | null>(null)
  const [usePoints, setUsePoints] = useState(false)
  const [pointsText, setPointsText] = useState("")
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [step, setStep] = useState<Step>({ at: "form" })
  const [code, setCode] = useState("")
  const [resendIn, setResendIn] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [rewardsVersion, setRewardsVersion] = useState(0)
  const [opsVersion, setOpsVersion] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  const [rulesReady, setRulesReady] = useState<boolean | null>(null)
  const [scanning, setScanning] = useState(false)
  const [cameraSupported, setCameraSupported] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)
  const quotes = useRef(0)

  const amount = readAmount(amountText)
  const pointsWanted = usePoints ? Math.max(0, Math.floor(Number(pointsText.replace(/\s/g, "")) || 0)) : 0
  // One key per purchase as asked: a repeat of the same tap is the same purchase; a changed purchase is a new one.
  const requestKey = useMemo(
    () => newKey(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [member?.contactId, amount, promoApplied, pointsWanted, step.at === "done"],
  )

  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setScanning(false)
  }, [])

  useEffect(() => {
    setCameraSupported(Boolean(window.BarcodeDetector && navigator.mediaDevices?.getUserMedia))
  }, [])
  useEffect(() => () => stopCamera(), [stopCamera])
  useEffect(() => {
    fetch("/api/v1/loyalty-earn-rules")
      .then((response) => response.json())
      .then((json) => setRulesReady((json.rules ?? []).some((rule: { isActive?: boolean }) => rule.isActive !== false)))
      .catch(() => setRulesReady(null))
  }, [])
  useEffect(() => {
    if (resendIn <= 0) return
    const timer = setTimeout(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendIn])
  useEffect(() => {
    if (step.at !== "done") return
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [step.at])

  const clearPurchase = useCallback(() => {
    setAmountText("")
    setPromoText("")
    setPromoApplied(null)
    setUsePoints(false)
    setPointsText("")
    setQuote(null)
    setCode("")
    setStep({ at: "form" })
    setError(null)
  }, [])

  const loadGuard = useCallback(async (contactId: string) => {
    try {
      const response = await fetch(`/api/v1/loyalty-accounts/till?contactId=${encodeURIComponent(contactId)}`)
      const json = await response.json()
      if (response.ok) setGuard(json.guard)
    } catch {
      /* the code step asks again */
    }
  }, [])

  /** The customer card again after a purchase: balance, tier, «до следующего уровня», last visit. */
  const refreshMember = useCallback(async (contactId: string) => {
    try {
      const response = await fetch("/api/v1/loyalty-accounts/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: contactId }),
      })
      const json = await response.json()
      if (response.ok) setMember((current) => (current && current.contactId === json.member.contactId ? json.member : current))
    } catch {
      /* the balance from the answer stays */
    }
  }, [])

  const resolve = useCallback(
    async (scanned: string) => {
      const value = scanned.trim()
      if (!value) return
      stopCamera()
      setResolving(true)
      setFindError(null)
      setStatus(null)
      try {
        const response = await fetch("/api/v1/loyalty-accounts/resolve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: value }),
        })
        const json = await response.json()
        if (!response.ok) {
          const known: Record<string, string> = {
            ambiguous_code: tp("errorAmbiguous"),
            stale_card: tp("errorStaleCard"),
            "Member not found": tp("errorNotFound"),
            phone_search_off: t("phoneSearchOff"),
          }
          throw new Error(known[json.error] ?? t("errGeneric"))
        }
        setMember(json.member)
        setMayOperate(json.mayOperate !== false)
        setGuard(null)
        setTab("buy")
        clearPurchase()
        void loadGuard(json.member.contactId)
      } catch (e) {
        setMember(null)
        setFindError(e instanceof Error ? e.message : t("errGeneric"))
      } finally {
        setResolving(false)
      }
    },
    [clearPurchase, loadGuard, stopCamera, t, tp],
  )

  const startCamera = useCallback(async () => {
    if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
      setFindError(tp("errorCamera"))
      return
    }
    setFindError(null)
    setScanning(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] })
      const tick = async () => {
        if (!videoRef.current || !streamRef.current) return
        try {
          const codes = await detector.detect(videoRef.current)
          if (codes.length > 0 && codes[0].rawValue) {
            setQuery(codes[0].rawValue)
            void resolve(codes[0].rawValue)
            return
          }
        } catch {
          /* a transient detect error — keep scanning */
        }
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch (problem) {
      stopCamera()
      setFindError(tp(CAMERA_ERROR[cameraProblem(problem, documentAllowsCamera())]))
    }
  }, [resolve, stopCamera, tp])

  // The scanner: its keys are heard before the page's, wherever the focus is. A purchase being written or a customer
  // being looked up is not interrupted.
  const onScan = useRef<(code: string) => void>(() => {})
  useEffect(() => {
    onScan.current = (scanned) => {
      if (busy || resolving) return
      setQuery(scanned)
      void resolve(scanned)
    }
  })
  useEffect(() => {
    const read = createScanReader()
    const listen = (event: KeyboardEvent) => {
      const { code: scanned, swallow } = read(event)
      if (swallow) {
        event.preventDefault()
        event.stopPropagation()
      }
      if (scanned) onScan.current(scanned)
    }
    window.addEventListener("keydown", listen, true)
    return () => window.removeEventListener("keydown", listen, true)
  }, [])

  // The summary: asked of the server whenever what the cashier typed changes.
  useEffect(() => {
    if (!member || !mayOperate || amount === null || step.at === "done") {
      if (amount === null) setQuote(null)
      return
    }
    const mine = ++quotes.current
    setQuoting(true)
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/v1/loyalty-accounts/till/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ contactId: member.contactId, amount, promoCode: promoApplied, pointsToSpend: pointsWanted }),
        })
        const json = await response.json()
        if (mine !== quotes.current) return
        if (!response.ok) throw new Error(json.code)
        setQuote(json as Quote)
      } catch {
        if (mine === quotes.current) setQuote(null)
      } finally {
        if (mine === quotes.current) setQuoting(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [member, mayOperate, amount, promoApplied, pointsWanted, step.at])

  function reset() {
    stopCamera()
    setMember(null)
    setQuery("")
    setGuard(null)
    setFindError(null)
    setStatus(null)
    clearPurchase()
  }

  function togglePoints(on: boolean) {
    setUsePoints(on)
    if (on && !pointsText && quote && quote.pointsMax > 0) setPointsText(String(quote.pointsMax))
  }

  // Ticked before the sum was known: the most the customer can pay with, once the server says it.
  useEffect(() => {
    if (usePoints && pointsText === "" && quote && quote.pointsMax > 0) setPointsText(String(quote.pointsMax))
  }, [usePoints, pointsText, quote])

  async function sendCode() {
    if (!member || !quote) return
    setError(null)
    setCode("")
    setStep({ at: "sending" })
    try {
      const response = await fetch("/api/v1/loyalty-accounts/till/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactId: member.contactId, pointsPayment: quote.pointsSpent }),
      })
      const json = await response.json().catch(() => ({}))
      if (response.ok) {
        setResendIn(json.resendInSeconds ?? 60)
        return setStep({ at: "code", sentTo: json.sentTo ?? "" })
      }
      if (json.code === "CODE_TOO_SOON" || json.code === "CODE_TOO_MANY") {
        setResendIn(json.retryAfterSeconds ?? 60)
        setStep({ at: "code", sentTo: json.sentTo ?? guard?.phone ?? "" })
        if (json.code === "CODE_TOO_MANY") setError(tp("rewardErrTooMany"))
        return
      }
      if (json.code === "NO_PHONE") return setStep({ at: "noCode", why: "codeNoPhone" })
      if (json.code === "CODE_UNAVAILABLE") return setStep({ at: "noCode", why: "codeUnavailable" })
      if (json.code === "CODE_NOT_SENT") return setStep({ at: "noCode", why: json.noWhatsApp ? "codeNoWhatsApp" : "codeNotSent" })
      setStep({ at: "form" })
      setError(json.code === "INSUFFICIENT" ? t("errPlanChanged") : t("errGeneric"))
    } catch {
      setStep({ at: "form" })
      setError(t("errGeneric"))
    }
  }

  async function commit(how: { code?: string; withoutCode?: boolean } = {}) {
    if (!member || !quote || amount === null || busy) return
    // Points spent are the customer's: the code from their WhatsApp first, unless the company turned it off.
    if (quote.pointsSpent > 0 && quote.pointsNeedCode && !how.code && !how.withoutCode) {
      if (guard && !guard.phone) return setStep({ at: "noCode", why: "codeNoPhone" })
      if (guard && !guard.codeAvailable) return setStep({ at: "noCode", why: "codeUnavailable" })
      return void sendCode()
    }
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      const response = await fetch("/api/v1/loyalty-accounts/till/purchase", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contactId: member.contactId,
          amount,
          promoCode: promoApplied,
          pointsToSpend: pointsWanted,
          requestKey,
          ...how,
        }),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        const codeKey = CODE_ERROR[json.code]
        if (codeKey) {
          setError(json.code === "CODE_WRONG" ? tp(codeKey, { left: json.attemptsLeft ?? 0 }) : tp(codeKey))
          setCode("")
          if (json.code !== "CODE_WRONG" || json.attemptsLeft === 0) setStep({ at: "form" })
          return
        }
        setStep({ at: "form" })
        setError(purchaseError(json))
        if (json.code === "PLAN_CHANGED" || json.code === "POINTS_TOO_MANY") setPointsText("")
        return
      }
      const purchase = json.purchase
      const done: Done = {
        id: purchase.id,
        paid: purchase.paidAmount,
        currency: purchase.currency,
        spent: purchase.pointsSpent,
        earned: purchase.pointsEarned,
        balance: json.balance,
        tier: json.tier,
        tierChanged: json.tierChanged,
        cancelUntil: purchase.cancelUntil,
      }
      setStep({ at: "done", done })
      setNow(Date.now())
      setCode("")
      setMember((current) => (current ? { ...current, points: json.balance } : current))
      void refreshMember(member.contactId)
      setRewardsVersion((version) => version + 1)
      setOpsVersion((version) => version + 1)
    } catch {
      setError(t("errGeneric"))
    } finally {
      setBusy(false)
    }
  }

  async function undo(done: Done) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/v1/loyalty-accounts/till/purchase/${encodeURIComponent(done.id)}/cancel`, { method: "POST" })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(cancelError(t, json.code))
        return
      }
      setMember((current) => (current ? { ...current, points: json.balance } : current))
      if (member) void refreshMember(member.contactId)
      setStatus(t("undone", { balance: loyaltyNumber(Number(json.balance), locale) }))
      setStep({ at: "form" })
      setRewardsVersion((version) => version + 1)
      setOpsVersion((version) => version + 1)
    } catch {
      setError(t("errGeneric"))
    } finally {
      setBusy(false)
    }
  }

  function purchaseError(json: { code?: string; pointsMax?: number; awardLimit?: number; promo?: Quote["promo"] }): string {
    switch (json.code) {
      case "PROMO_REFUSED":
        return json.promo && json.promo.status === "refused" ? promoWords(json.promo) : t("promoNotFound")
      case "POINTS_TOO_MANY":
        return t("payPointsTooMany", { max: loyaltyNumber(json.pointsMax ?? 0, locale) })
      case "POINTS_TOO_FEW":
        return t("payPointsTooFew")
      case "POINTS_NO_RATE":
        return t("errPlanChanged")
      case "NO_EARN_RULE":
        return t("errNoRule")
      case "PLAN_CHANGED":
        return t("errPlanChanged")
      case "AWARD_LIMIT":
        return tp("errorAwardLimit", { limit: json.awardLimit ?? 5 })
      case "ADMIN_ONLY":
        return tp("errorAdminOnly")
      case "NOT_TILL_STAFF":
        return t("errNotStaff")
      case "BAD_AMOUNT":
        return t("errAmount")
      default:
        return t("errGeneric")
    }
  }

  function promoWords(promo: Extract<Quote["promo"], { status: "refused" }>): string {
    const key = PROMO_REASON[promo.reason] ?? "promoNotFound"
    return t(key, {
      code: promo.code,
      min: promo.minOrderAmount !== null ? tillMoney(promo.minOrderAmount, member?.currency ?? "AZN", locale) : "",
    })
  }

  const currency = quote?.currency ?? member?.currency ?? "AZN"
  const money = (value: number) => tillMoney(value, currency, locale)
  const pointsMoney = member?.pointValue ? Number(member.pointValue) * (member.points ?? 0) : null
  const offerPoints = !!member?.pointValue && (member?.points ?? 0) > 0
  const promoOk = quote?.promo?.status === "ok" ? quote.promo : null
  const promoRefused = quote?.promo?.status === "refused" ? quote.promo : null
  const canCommit =
    !!quote && amount !== null && !quoting && !busy && quote.pointsProblem === null && !promoRefused &&
    (quote.earn.points > 0 || quote.pointsSpent > 0 || !!promoOk)

  function lastVisitWords(iso: string | null): string {
    if (!iso) return t("lastVisitNever")
    const days = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000)
    // Not Intl.RelativeTimeFormat: Chrome has no Azerbaijani data and said «today» on the az till.
    return t("lastVisit", { when: t("lastVisitDays", { days: Math.max(0, days) }) })
  }

  function doneLine(done: Done): string {
    const values = { spent: loyaltyNumber(done.spent, locale), earned: loyaltyNumber(done.earned, locale), balance: loyaltyNumber(done.balance, locale) }
    if (done.spent > 0 && done.earned > 0) return t("doneSpentEarned", values)
    if (done.spent > 0) return t("doneSpent", values)
    if (done.earned > 0) return t("doneEarned", values)
    return t("doneNothing", values)
  }

  const cancelMinutes = step.at === "done" ? Math.max(0, Math.ceil((new Date(step.done.cancelUntil).getTime() - now) / 60_000)) : 0

  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[1_1_320px]">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold sm:text-[26px]">
            <ScanLine className="h-7 w-7 text-primary" aria-hidden="true" />
            {t("title")}
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-3">
          {session?.user?.name && <span className="text-sm text-muted-foreground">{t("cashier", { name: session.user.name })}</span>}
          <HelpButton slug="loyalty-pos" variant="label" />
        </div>
      </header>

      {rulesReady === false && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">{tp("setupMissingTitle")}</p>
            <p className="mt-1 text-xs leading-5 opacity-90">{tp("setupMissingDesc")}</p>
            <Link href="/loyalty/earn-rules" className="mt-2 inline-flex rounded-md bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted">
              {tp("setupMissingCta")}
            </Link>
          </div>
        </div>
      )}

      {!member && (
        <section className="rounded-xl border border-border bg-card p-4 sm:p-5" data-testid="till-find">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void resolve(query)
            }}
          >
            <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1.5">
              <label htmlFor="till-find" className="text-sm font-semibold">
                {t("clientLabel")}
              </label>
              <input
                id="till-find"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("clientPlaceholder")}
                autoComplete="off"
                className="h-12 rounded-lg border border-input bg-background px-3.5 text-[15px]"
              />
            </div>
            <Button type="submit" className="h-12 px-6 text-[15px] font-bold" disabled={resolving || !query.trim()}>
              {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("find")}
            </Button>
            {cameraSupported && !scanning && (
              <Button type="button" variant="outline" className="h-12 px-5 text-[15px]" onClick={() => void startCamera()}>
                <ScanLine className="h-4 w-4" aria-hidden="true" /> {t("scan")}
              </Button>
            )}
            <p className="basis-full text-xs leading-5 text-muted-foreground">{t("findHint")}</p>
          </form>
          {scanning && (
            <div className="mt-4 max-w-sm space-y-2">
              <video ref={videoRef} className="aspect-square w-full rounded-lg bg-black object-cover" muted playsInline />
              <Button type="button" variant="outline" className="w-full" onClick={stopCamera}>
                <X className="h-4 w-4" /> {t("stopScan")}
              </Button>
            </div>
          )}
          {findError && (
            <p className="mt-3 flex items-start gap-2 text-sm text-red-700 dark:text-red-300" role="alert" data-testid="till-find-error">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {findError}
            </p>
          )}
        </section>
      )}

      {!member && <TillOperations days={1} refreshKey={opsVersion} />}

      {member && (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <aside className="flex flex-col gap-3.5 rounded-xl border border-border bg-card p-4 lg:w-[340px] lg:shrink-0 lg:p-5" data-testid="till-member">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-orange-100 font-extrabold text-orange-800 dark:bg-orange-950 dark:text-orange-200" aria-hidden="true">
                {initials(member.name)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-extrabold leading-snug lg:truncate lg:text-[17px]">{member.name || member.email || "—"}</div>
                <div className="text-[13px] text-muted-foreground max-lg:hidden">
                  {[member.phone, t("cardTail", { tail: member.cardTail })].filter(Boolean).join(" · ")}
                </div>
                {/* On a phone the card is one line, as in the mockup: the till's form must fit above the bottom bar. */}
                <div className="text-[13px] text-muted-foreground lg:hidden" data-testid="till-member-line">
                  {[member.tierName ? `${member.tierName}${member.tierMultiplier !== 1 ? ` ×${loyaltyNumber(member.tierMultiplier, locale)}` : ""}` : null, t("pointsCount", { points: loyaltyNumber(member.points, locale) })]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" className="shrink-0 lg:hidden" onClick={reset}>
                {t("otherClientShort")}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 max-lg:hidden">
              <div className="rounded-lg bg-muted/60 p-3">
                <div className="text-xs text-muted-foreground">{t("balance")}</div>
                <div className="text-2xl font-extrabold tabular-nums" data-testid="till-balance">{loyaltyNumber(member.points, locale)}</div>
                {pointsMoney !== null && member.points > 0 && (
                  <div className="text-xs text-muted-foreground">{t("balanceMoney", { money: tillMoney(pointsMoney, member.currency, locale) })}</div>
                )}
              </div>
              <div className="rounded-lg bg-muted/60 p-3">
                <div className="text-xs text-muted-foreground">{t("tier")}</div>
                <div className="truncate text-lg font-extrabold">{member.tierName ?? t("noTier")}</div>
                {member.tierName && member.tierMultiplier !== 1 && (
                  <div className="text-xs text-muted-foreground">{t("tierMultiplier", { multiplier: loyaltyNumber(member.tierMultiplier, locale) })}</div>
                )}
              </div>
            </div>
            <p className="text-[13px] leading-5 text-muted-foreground max-lg:hidden">
              {member.accountId === null
                ? t("newMember")
                : [member.nextTier ? t("nextTier", { tier: member.nextTier.name, points: loyaltyNumber(member.nextTier.pointsToGo, locale) }) : null, lastVisitWords(member.lastVisitAt)]
                    .filter(Boolean)
                    .join(" ")}
            </p>
            <Button type="button" variant="outline" className="self-start max-lg:hidden" onClick={reset}>
              {t("otherClient")}
            </Button>
          </aside>

          <section className="min-w-0 flex-1 rounded-xl border border-border bg-card">
            {!mayOperate ? (
              <p className="p-5 text-sm text-muted-foreground" data-testid="till-read-only">
                {t("errNotStaff")}
              </p>
            ) : (
              <>
                <nav aria-label={t("tabsLabel")} className="flex gap-1 border-b border-border px-4" role="tablist">
                  {(["buy", "reward"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={tab === key}
                      data-testid={`till-tab-${key}`}
                      onClick={() => setTab(key)}
                      className={`-mb-px border-b-2 px-3 py-3.5 text-[15px] font-bold ${
                        tab === key ? "border-orange-600 text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {key === "buy" ? t("tabPurchase") : t("tabReward")}
                    </button>
                  ))}
                </nav>

                {tab === "reward" ? (
                  <div className="p-5">
                    <TillRewards
                      embedded
                      contactId={member.contactId}
                      refreshKey={rewardsVersion}
                      onPoints={(next) => {
                        setMember((current) => (current ? { ...current, points: next } : current))
                        setOpsVersion((version) => version + 1)
                      }}
                      onGuard={setGuard}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-5 p-4 lg:flex-row lg:gap-6 lg:p-5">
                    <div className="flex min-w-0 flex-col gap-4 lg:flex-[1_1_300px]">
                      {status && (
                        <p className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm font-medium text-green-800 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300" role="status">
                          {status}
                        </p>
                      )}
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="till-amount" className="text-sm font-semibold">
                          {t("amountLabel")}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="till-amount"
                            value={amountText}
                            onChange={(event) => {
                              setAmountText(event.target.value)
                              if (step.at !== "done") setStep({ at: "form" })
                            }}
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="0,00"
                            disabled={step.at === "done"}
                            className="h-12 w-40 rounded-lg border border-input bg-background px-3.5 text-lg font-bold tabular-nums disabled:opacity-60"
                          />
                          <span className="text-base font-bold">{getCurrencySymbol(currency)}</span>
                        </div>
                        {amountText.trim() !== "" && amount === null && <p className="text-xs text-red-700 dark:text-red-300">{t("errAmount")}</p>}
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="till-promo" className="text-sm font-semibold">
                          {t("promoLabel")} <span className="font-normal text-muted-foreground">{t("promoHint")}</span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="till-promo"
                            value={promoText}
                            onChange={(event) => {
                              setPromoText(event.target.value)
                              if (promoApplied) setPromoApplied(null)
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault()
                                if (promoText.trim()) setPromoApplied(promoText.trim().toUpperCase())
                              }
                            }}
                            autoComplete="off"
                            disabled={step.at === "done"}
                            className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3.5 text-[15px] uppercase disabled:opacity-60"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            className="h-11"
                            disabled={step.at === "done" || (!promoApplied && !promoText.trim())}
                            onClick={() => (promoApplied ? (setPromoApplied(null), setPromoText("")) : setPromoApplied(promoText.trim().toUpperCase()))}
                          >
                            {promoApplied ? t("promoRemove") : t("promoApply")}
                          </Button>
                        </div>
                        {promoOk && (
                          <p className="text-[13px] font-semibold text-green-800 dark:text-green-300" role="status" data-testid="till-promo-ok">
                            {t("promoOk", {
                              code: promoOk.code,
                              discount: promoOk.discountType === "percentage"
                                ? t("promoPercent", { value: loyaltyNumber(promoOk.discountValue, locale) })
                                : t("promoFixed", { money: money(promoOk.discountValue) }),
                              money: money(promoOk.discount),
                            })}
                            {promoOk.validUntil
                              ? ` ${t("promoUntil", { date: formatDate(promoOk.validUntil, locale, { day: "numeric", month: "long" }) })}`
                              : ""}
                          </p>
                        )}
                        {promoRefused && (
                          <p className="text-[13px] font-semibold text-red-700 dark:text-red-300" role="alert" data-testid="till-promo-refused">
                            {promoWords(promoRefused)}
                          </p>
                        )}
                      </div>

                      {offerPoints && (
                        <div className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3.5" data-testid="till-points">
                          <label className="flex cursor-pointer items-center gap-2.5 text-[15px] font-semibold">
                            <input
                              type="checkbox"
                              checked={usePoints}
                              disabled={step.at === "done"}
                              onChange={(event) => togglePoints(event.target.checked)}
                              className="h-5 w-5"
                            />
                            {t("payPoints")}
                          </label>
                          {usePoints && (
                            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                              <label htmlFor="till-points">{t("payPointsSpend")}</label>
                              <input
                                id="till-points"
                                value={pointsText}
                                onChange={(event) => setPointsText(event.target.value.replace(/[^\d]/g, ""))}
                                inputMode="numeric"
                                disabled={step.at === "done"}
                                className="h-10 w-24 rounded-md border border-input bg-background px-2.5 text-[15px] tabular-nums text-foreground disabled:opacity-60"
                              />
                              <span>
                                {t("payPointsUnit", { money: money(quote?.pointsValue ?? 0) })}
                                {quote ? ` · ${t("payPointsMax", { max: loyaltyNumber(quote.pointsMax, locale) })}` : ""}
                              </span>
                              {quote?.pointsProblem === "too_many" && (
                                <span className="basis-full text-xs font-semibold text-red-700 dark:text-red-300">
                                  {t("payPointsTooMany", { max: loyaltyNumber(quote.pointsMax, locale) })}
                                </span>
                              )}
                              {quote?.pointsProblem === "too_few" && <span className="basis-full text-xs font-semibold text-red-700 dark:text-red-300">{t("payPointsTooFew")}</span>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div
                      className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-4 lg:flex-[1_1_280px] max-lg:sticky max-lg:bottom-3 max-lg:z-10 max-lg:p-3 max-lg:shadow-lg"
                      data-testid="till-summary"
                    >
                      {step.at !== "done" && (
                        <>
                          {/* On a phone these lines are already in the form (the promo code's and the points' own lines); the bar keeps the total. */}
                          <div className="flex flex-col gap-2.5 max-lg:hidden">
                            <Row label={t("sumPurchase")} value={amount !== null ? money(amount) : "—"} />
                            {promoOk && quote && <Row label={t("sumPromo", { code: promoOk.code })} value={`−${money(quote.promoDiscount)}`} />}
                            {quote && quote.pointsSpent > 0 && <Row label={t("sumPoints", { points: loyaltyNumber(quote.pointsSpent, locale) })} value={`−${money(quote.pointsValue)}`} />}
                          </div>
                          <div className="flex items-baseline justify-between border-t border-border pt-2.5 max-lg:border-t-0 max-lg:pt-0">
                            <b className="text-[15px]">{t("sumPay")}</b>
                            <b className="text-2xl tabular-nums" data-testid="till-pay">
                              {quote ? money(quote.pay) : amount !== null ? money(amount) : "—"}
                            </b>
                          </div>
                          <div className="flex justify-between text-sm font-semibold text-green-800 dark:text-green-300">
                            <span>{t("sumEarn")}</span>
                            <span data-testid="till-earn">{quote ? t("sumEarnPoints", { points: loyaltyNumber(quote.earn.points, locale) }) : "—"}</span>
                          </div>
                          {quote && (
                            <p className="text-xs leading-[18px] text-muted-foreground max-lg:hidden">
                              {quote.earn.points > 0 && quote.earn.ruleName
                                ? t("sumRule", { rule: shownRuleName(quote.earn.ruleName, seedLanguage(locale)) }) +
                                  (quote.earn.multiplier !== 1 && member.tierName
                                    ? ` ${t("sumTier", { tier: member.tierName, multiplier: loyaltyNumber(quote.earn.multiplier, locale) })}`
                                    : "")
                                : quote.pay > 0
                                  ? t("sumNoRule")
                                  : t("sumAllByPoints")}
                            </p>
                          )}
                          {error && (
                            <p className="rounded-lg border border-destructive bg-destructive/10 p-2.5 text-sm" role="alert" data-testid="till-error">
                              {error}
                            </p>
                          )}

                          {step.at === "form" && (
                            <Button className="mt-auto h-12 text-[15px] font-bold" disabled={!canCommit} onClick={() => void commit()} data-testid="till-commit">
                              {busy ? t("committing") : t("commit")}
                            </Button>
                          )}
                          {step.at === "sending" && (
                            <p className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Loader2 className="h-4 w-4 animate-spin" /> {tp("rewardCodeSending")}
                            </p>
                          )}
                          {step.at === "code" && quote && (
                            <form
                              className="space-y-2.5 rounded-lg bg-muted/60 p-3"
                              data-testid="till-points-code"
                              onSubmit={(event) => {
                                event.preventDefault()
                                if (code.length === 6) void commit({ code })
                              }}
                            >
                              <p className="text-sm font-semibold">{t("codeTitle", { points: loyaltyNumber(quote.pointsSpent, locale) })}</p>
                              <p className="text-sm text-muted-foreground">{t("codeSent", { phone: step.sentTo })}</p>
                              <input
                                value={code}
                                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                autoFocus
                                aria-label={tp("rewardCodeLabel")}
                                placeholder="••••••"
                                className="w-full rounded-md border border-input bg-background px-3 py-2 text-center font-mono text-2xl tracking-[0.4em]"
                              />
                              <div className="flex flex-wrap gap-2 max-lg:flex-col">
                                <Button type="submit" className="max-lg:h-auto max-lg:min-h-10 max-lg:whitespace-normal max-lg:py-2" disabled={busy || code.length !== 6}>
                                  {busy ? t("committing") : t("codeConfirm")}
                                </Button>
                                <Button type="button" variant="outline" className="max-lg:h-auto max-lg:min-h-10 max-lg:whitespace-normal max-lg:py-2" disabled={busy || resendIn > 0} onClick={() => void sendCode()}>
                                  {resendIn > 0 ? tp("rewardResendIn", { seconds: resendIn }) : tp("rewardResend")}
                                </Button>
                                <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep({ at: "form" })}>
                                  {tp("rewardBack")}
                                </Button>
                              </div>
                              {guard?.admin && (
                                <button
                                  type="button"
                                  className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                                  onClick={() => setStep({ at: "noCode", why: "codeAdminChoice" })}
                                >
                                  {tp("rewardWithoutCodeLink")}
                                </button>
                              )}
                            </form>
                          )}
                          {step.at === "noCode" && (
                            <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="till-points-no-code">
                              <p className="font-medium">{t(step.why)}</p>
                              <p className="text-xs leading-5">{guard?.admin ? t("codeWithoutAdmin") : t("codeWithoutStaff")}</p>
                              <div className="flex flex-wrap gap-2">
                                {guard?.admin && (
                                  <Button disabled={busy} onClick={() => void commit({ withoutCode: true })}>
                                    {busy ? t("committing") : t("codeWithoutBtn")}
                                  </Button>
                                )}
                                <Button variant="outline" disabled={busy} onClick={() => setStep({ at: "form" })}>
                                  {tp("rewardBack")}
                                </Button>
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {step.at === "done" && (
                        <div className="flex flex-col gap-2.5" data-testid="till-done">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-green-700 text-white">
                              <Check className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <b className="text-[17px]">{t("doneTitle")}</b>
                          </div>
                          <p className="text-[15px] leading-[22px]">
                            {t("donePaid", { money: tillMoney(step.done.paid, step.done.currency, locale) })}{" "}
                            {doneLine(step.done)}
                            {step.done.tierChanged && member.tierName ? ` ${t("doneTier", { tier: member.tierName })}` : ""}
                          </p>
                          <p className="text-[13px] text-muted-foreground">{t("doneWhatsApp")}</p>
                          {error && (
                            <p className="rounded-lg border border-destructive bg-destructive/10 p-2.5 text-sm" role="alert">
                              {error}
                            </p>
                          )}
                          <Button className="mt-auto h-12 text-[15px] font-bold" onClick={reset} data-testid="till-next">
                            {t("nextClient")}
                          </Button>
                          {cancelMinutes > 0 && (
                            <Button variant="outline" className="h-11 max-lg:h-auto max-lg:min-h-10 max-lg:whitespace-normal max-lg:py-2" disabled={busy} onClick={() => void undo(step.done)} data-testid="till-undo">
                              {t("undo", { minutes: cancelMinutes })}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )

}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
