"use client"

/**
 * CLM Slice 2b — Public e-sign portal page.
 *
 * Route: /sign/[token]
 * Outside the (dashboard) group — no sidebar, no app chrome, no auth redirect.
 * The HMAC token in the URL IS the only authentication; the server re-verifies
 * it on every API call.
 *
 * Features:
 *   - Loads the contract via GET /api/v1/sign/[token]
 *   - Displays contract body (read-only, scrollable)
 *   - Two signature capture modes: typed (cursive CSS) + drawn (canvas)
 *   - Sign + Decline actions
 *   - Terminal state screens (already signed / declined / expired / invalid)
 *   - i18n via next-intl (en/ru/az, no dashboard deps)
 */

import { useEffect, useRef, useState, useCallback } from "react"
import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { HandwritingFonts, handwritingFamily, SignFileDocument, type SignFile } from "@/components/signatures/sign-file-document"

// ─── Types ────────────────────────────────────────────────────────────────────

interface SignerData {
  fullName: string
  email: string | null
  status: string
}

/**
 * The code that confirms the signature (owner 2026-12-01, «Подпись с кодом в
 * WhatsApp»): required when the sender put a mobile number on the envelope.
 */
interface CodeData {
  required: boolean
  phoneMasked: string | null
}

/** What the page knows once the signature is taken. */
interface SignedData {
  copyToken: string | null
  completed: boolean
  withCode: boolean
  finalCopy: { whatsapp: boolean; email: boolean }
}

interface EnvelopeData {
  subject: string
  message: string | null
  status: string
  expiresAt: string | null
}

interface ContractData {
  title: string
  contractNumber: string
  renderedBody: string | null
}

/** Back to the CRM for a colleague who came from «İmzalar»: only that page of this site, nothing else a link could name. */
function crmReturn(): string | null {
  if (typeof window === "undefined") return null
  const back = new URLSearchParams(window.location.search).get("back")
  return back && /^\/signatures\/[A-Za-z0-9_-]{1,64}$/.test(back) ? back : null
}

type PortalState =
  | { phase: "loading" }
  | { phase: "error"; reason: ErrorReason }
  | { phase: "ready"; signer: SignerData; envelope: EnvelopeData; contract: ContractData; file: SignFile | null; canSignNow: boolean; code: CodeData }
  | { phase: "signed"; signed: SignedData; returning?: boolean }
  | { phase: "completed"; copyToken: string | null }
  | { phase: "declined"; returning?: boolean }

/**
 * Why the link shows no document (audit 2026-12-05): each ending has its own sentence — the page is
 * read by the company's client, and «expired» said about a document everyone signed reads as a failure.
 */
type ErrorReason = "invalid" | "expired" | "voided" | "declined" | "load"

/** What a refusal's code means for the whole page; null — it is about this one press only. */
function endingOf(code: unknown, status: number): ErrorReason | "completed" | null {
  if (code === "ENVELOPE_COMPLETED") return "completed"
  if (code === "ENVELOPE_VOIDED") return "voided"
  if (code === "ENVELOPE_DECLINED") return "declined"
  if (code === "ENVELOPE_EXPIRED" || code === "LINK_EXPIRED") return "expired"
  if (code === "LINK_INVALID") return "invalid"
  if (typeof code === "string") return null
  // an answer without a code: the link itself (401, 404, 410), else the server or the network
  if (status === 410) return "expired"
  if (status === 401 || status === 403 || status === 404) return "invalid"
  return null
}

type SignMode = "typed" | "drawn"

/** The browser's zone, for the times on the signature sheet of the downloaded copy. */
function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

// ─── Canvas signature component ───────────────────────────────────────────────

function DrawCanvas({
  onPathChange,
  clearLabel,
}: {
  onPathChange: (svgPath: string, width: number, height: number) => void
  clearLabel: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const isDrawing = useRef(false)
  const pathPoints = useRef<Array<{ x: number; y: number; type: "M" | "L" }>>([])

  const getPos = (e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement) => {
    // The canvas is 600 × 180 and is shown as wide as the screen: on a phone the line ran away from the
    // finger and the signature came out small in the corner. A point is where the finger is, in its units.
    const rect = canvas.getBoundingClientRect()
    const at = "touches" in e ? e.touches[0] : e
    const kx = rect.width > 0 ? canvas.width / rect.width : 1
    const ky = rect.height > 0 ? canvas.height / rect.height : 1
    return { x: (at.clientX - rect.left) * kx, y: (at.clientY - rect.top) * ky }
  }

  const buildSvgPath = () => {
    if (pathPoints.current.length === 0) return ""
    return pathPoints.current
      .map((p) => `${p.type}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ")
  }

  const startDraw = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    isDrawing.current = true
    const pos = getPos(e, canvas)
    pathPoints.current.push({ ...pos, type: "M" })
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.beginPath()
    ctx.moveTo(pos.x, pos.y)
  }

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    if (!isDrawing.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const pos = getPos(e, canvas)
    pathPoints.current.push({ ...pos, type: "L" })
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.lineTo(pos.x, pos.y)
    ctx.strokeStyle = "#1a1a2e"
    ctx.lineWidth = 2
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.stroke()
  }

  const endDraw = () => {
    if (!isDrawing.current) return
    isDrawing.current = false
    const canvas = canvasRef.current
    if (!canvas) return
    const svgPath = buildSvgPath()
    if (svgPath) {
      onPathChange(svgPath, canvas.width, canvas.height)
    }
  }

  const clearCanvas = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    pathPoints.current = []
    onPathChange("", canvas.width, canvas.height)
  }

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        width={600}
        height={180}
        className="w-full border border-zinc-300 rounded-lg bg-white touch-none cursor-crosshair"
        style={{ touchAction: "none" }}
        onMouseDown={startDraw}
        onMouseMove={draw}
        onMouseUp={endDraw}
        onMouseLeave={endDraw}
        onTouchStart={startDraw}
        onTouchMove={draw}
        onTouchEnd={endDraw}
      />
      <button
        type="button"
        onClick={clearCanvas}
        className="text-sm text-zinc-500 hover:text-zinc-800 underline"
      >
        {clearLabel}
      </button>
    </div>
  )
}

// ─── Decline dialog ───────────────────────────────────────────────────────────

function DeclineDialog({
  t,
  onConfirm,
  onCancel,
  loading,
}: {
  t: ReturnType<typeof useTranslations>
  onConfirm: (reason: string) => void
  onCancel: () => void
  loading: boolean
}) {
  const [reason, setReason] = useState("")

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4">
        <h3 className="text-lg font-semibold text-zinc-900">{t("declineDialogTitle")}</h3>
        <div>
          <label htmlFor="sign-decline-reason" className="block text-sm font-medium text-zinc-700 mb-1">
            {t("declineReasonLabel")}
          </label>
          <textarea
            id="sign-decline-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("declineReasonPlaceholder")}
            rows={3}
            maxLength={500}
            className="w-full border border-zinc-300 rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 text-sm rounded-lg border border-zinc-200 hover:bg-zinc-50 disabled:opacity-50"
          >
            {t("declineCancel")}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason)}
            disabled={loading}
            className="px-4 py-2 text-sm rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
          >
            {loading ? "…" : t("declineConfirm")}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function SignPortalPage() {
  const params = useParams()
  const rawToken = params.token as string
  const t = useTranslations("signPortal")

  const [state, setState] = useState<PortalState>({ phase: "loading" })
  const [signMode, setSignMode] = useState<SignMode>("typed")
  const [typedName, setTypedName] = useState("")
  const [drawnPath, setDrawnPath] = useState("")
  const [drawnSize, setDrawnSize] = useState({ width: 600, height: 180 })
  const [signing, setSigning] = useState(false)
  const [decliningOpen, setDecliningOpen] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  // The confirmation code: asked for by «sign», typed here, sent with the signature.
  const [codeStep, setCodeStep] = useState<"idle" | "sending" | "entry">("idle")
  const [code, setCode] = useState("")
  const [codePhone, setCodePhone] = useState<string | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [clock, setClock] = useState(() => Date.now())

  // The countdown to «send again» ticks only while it is on screen.
  useEffect(() => {
    if (codeStep !== "entry" || resendAt <= Date.now()) return
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [codeStep, resendAt, clock])

  /** A refusal's code decided the whole page (the envelope is over, the link is dead): true — nothing more to say. */
  const endedBy = (json: { code?: unknown; copyToken?: unknown } | null, status: number): boolean => {
    const ending = endingOf(json?.code, status)
    if (!ending) return false
    if (ending === "completed") setState({ phase: "completed", copyToken: typeof json?.copyToken === "string" ? json.copyToken : null })
    else setState({ phase: "error", reason: ending })
    return true
  }
  /** A refusal of one press, in words — never the server's English. */
  const refusalText = (code: unknown): string => {
    if (code === "NOT_A_SIGNER") return t("refusalNotSigner")
    if (code === "NOT_YOUR_TURN" || code === "OUT_OF_ORDER") return t("waitingForEarlierSigners")
    if (code === "ALREADY_SIGNED") return t("errorAlreadySigned")
    if (code === "ALREADY_DECLINED") return t("errorAlreadyDeclined")
    return t("errSign")
  }

  // Load on mount, and again on «try again»
  const [attempt, setAttempt] = useState(0)
  // A PDF from «İmzalar»: what the signer writes into their text fields, and which ones are still empty.
  const [placeValues, setPlaceValues] = useState<Record<string, string>>({})
  const [missingPlaces, setMissingPlaces] = useState<string[]>([])
  const panel = useRef<HTMLDivElement>(null)
  const toPanel = () => panel.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })
  useEffect(() => {
    if (!rawToken) return
    let stale = false
    setState({ phase: "loading" })

    fetch(`/api/v1/sign/${encodeURIComponent(rawToken)}`)
      .then(async (res) => {
        const json = await res.json().catch(() => null)
        if (stale) return
        if (!res.ok || !json?.data) {
          if (!endedBy(json, res.status)) setState({ phase: "error", reason: "load" })
          return
        }
        const { signer, envelope, contract, file, canSignNow, code: codeData } = json.data
        // Whoever already answered sees their answer, not the form again.
        if (signer.status === "signed") {
          setState({
            phase: "signed",
            returning: true,
            signed: { copyToken: typeof json.data.copyToken === "string" ? json.data.copyToken : null, completed: false, withCode: false, finalCopy: { whatsapp: false, email: false } },
          })
          return
        }
        if (signer.status === "declined") {
          setState({ phase: "declined", returning: true })
          return
        }
        setState({
          phase: "ready",
          signer,
          envelope,
          contract,
          file: file ?? null,
          canSignNow: canSignNow !== false,
          code: { required: codeData?.required === true, phoneMasked: codeData?.phoneMasked ?? null },
        })
        setTypedName(signer.fullName ?? "")
      })
      .catch(() => {
        if (!stale) setState({ phase: "error", reason: "load" })
      })
    return () => {
      stale = true
    }
  }, [rawToken, attempt])

  const handleDrawChange = useCallback(
    (svgPath: string, width: number, height: number) => {
      setDrawnPath(svgPath)
      setDrawnSize({ width, height })
    },
    []
  )

  /** The signature as it will be submitted, or null with the reason shown. */
  const signaturePayload = (): { method: string; payload: Record<string, unknown> } | null => {
    if (signMode === "typed") {
      if (!typedName.trim()) {
        setSignError(t("errNameRequired"))
        return null
      }
      return { method: "typed", payload: { typedName: typedName.trim(), font: "dancing-script" } }
    }
    if (!drawnPath) {
      setSignError(t("errDrawRequired"))
      return null
    }
    return { method: "drawn", payload: { svgPath: drawnPath, widthPx: drawnSize.width, heightPx: drawnSize.height } }
  }

  /** Asks for a code to the signer's number, and opens the field to type it into. */
  const requestCode = async () => {
    setSignError(null)
    setCodeStep((step) => (step === "entry" ? "entry" : "sending"))
    try {
      const res = await fetch(`/api/v1/sign/${encodeURIComponent(rawToken)}/code`, { method: "POST" })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        setCodePhone(json.data.phoneMasked ?? null)
        setCode("")
        setResendAt(Date.now() + (json.data.resendAfterSeconds ?? 60) * 1000)
        setClock(Date.now())
        setCodeStep("entry")
        return
      }
      // A code went out a moment ago (a second tap, a reloaded page): it is still good.
      if (json?.code === "CODE_TOO_SOON") {
        setResendAt(Date.now() + (json.retryAfterSeconds ?? 60) * 1000)
        setClock(Date.now())
        setCodeStep("entry")
        return
      }
      if (json?.code === "ALREADY_SIGNED") {
        setAttempt((n) => n + 1)
        return
      }
      if (endedBy(json, res.status)) return
      setSignError(
        json?.code === "CODE_TOO_MANY"
          ? t("codeTooMany")
          : json?.code === "CODE_LIMIT_REACHED"
            ? t("codeLimitReached")
            : json?.code === "CODE_NOT_SENT"
              ? t("codeNotSent")
              : refusalText(json?.code),
      )
      setCodeStep((step) => (step === "sending" ? "idle" : step))
    } catch {
      setSignError(t("errNetwork"))
      setCodeStep((step) => (step === "sending" ? "idle" : step))
    }
  }

  const handleSign = async () => {
    if (signing || codeStep === "sending" || state.phase !== "ready") return
    setSignError(null)
    const signature = signaturePayload()
    if (!signature) return
    const empty = (state.file?.places ?? []).filter((p) => p.kind === "text" && !placeValues[p.id]?.trim()).map((p) => p.id)
    setMissingPlaces(empty)
    if (empty.length > 0) {
      setSignError(t("fillPlaces"))
      document.getElementById(`sign-place-${empty[0]}`)?.focus()
      return
    }

    const needsCode = state.code.required
    if (needsCode && codeStep !== "entry") {
      await requestCode()
      return
    }
    const digits = code.replace(/\D/g, "")
    if (needsCode && digits.length !== 6) {
      setSignError(t("codeNeedsDigits"))
      return
    }

    setSigning(true)
    try {
      const res = await fetch(`/api/v1/sign/${encodeURIComponent(rawToken)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...signature, ...(needsCode ? { code: digits } : {}), ...(state.file ? { placeValues } : {}) }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json) {
        // signed in another tab a moment ago: the page reads itself again and shows the signer their copy
        if (json?.code === "ALREADY_SIGNED") {
          setAttempt((n) => n + 1)
          return
        }
        if (endedBy(json, res.status)) return
        const refusal: Record<string, string> = {
          CODE_WRONG: t("codeWrong", { left: json?.attemptsLeft ?? 0 }),
          CODE_EXPIRED: t("codeExpired"),
          CODE_LOCKED: t("codeLocked"),
          CODE_NONE: t("codeExpired"),
          CODE_REQUIRED: t("codeNeedsDigits"),
          PLACES_REQUIRED: t("fillPlaces"),
          FILE_UNAVAILABLE: t("fileUnavailable"),
        }
        setSignError(refusal[json?.code as string] ?? refusalText(json?.code))
        if (json?.code === "CODE_WRONG") setCode("")
        if (json?.code === "PLACES_REQUIRED" && Array.isArray(json.places)) setMissingPlaces(json.places)
        return
      }
      setState({
        phase: "signed",
        signed: {
          copyToken: json.data?.copyToken ?? null,
          completed: json.data?.envelopeCompleted === true,
          withCode: needsCode,
          finalCopy: { whatsapp: json.data?.finalCopy?.whatsapp === true, email: json.data?.finalCopy?.email === true },
        },
      })
    } catch {
      setSignError(t("errNetwork"))
    } finally {
      setSigning(false)
    }
  }

  const handleDeclineConfirm = async (reason: string) => {
    if (declining) return
    setDeclining(true)
    try {
      const res = await fetch(`/api/v1/sign/${encodeURIComponent(rawToken)}/decline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason || null }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setDecliningOpen(false)
        if (json?.code === "ALREADY_SIGNED") {
          setAttempt((n) => n + 1)
          return
        }
        if (json?.code === "ALREADY_DECLINED") {
          setState({ phase: "declined", returning: true })
          return
        }
        if (endedBy(json, res.status)) return
        setSignError(refusalText(json?.code))
        return
      }
      setState({ phase: "declined" })
    } catch {
      setSignError(t("errNetwork"))
    } finally {
      setDeclining(false)
      setDecliningOpen(false)
    }
  }

  // ── Render states ──────────────────────────────────────────────────────────

  if (state.phase === "loading") {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-zinc-500">{t("loading")}</p>
        </div>
      </div>
    )
  }

  if (state.phase === "error") {
    const msg =
      state.reason === "expired" ? t("errorExpired")
        : state.reason === "voided" ? t("closedVoided")
          : state.reason === "declined" ? t("closedDeclined")
            : state.reason === "load" ? t("errorLoadFailed")
              : t("errorInvalidToken")

    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-zinc-200 p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-red-50 flex items-center justify-center mx-auto">
            <svg className="w-7 h-7 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <p className="text-zinc-700 text-base" data-testid={`sign-closed-${state.reason}`}>{msg}</p>
          {/* the document may be fine and only the connection failed: the same link is read again */}
          {state.reason === "load" && (
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2.5 rounded-lg text-sm transition-colors"
              data-testid="sign-retry"
            >
              {t("tryAgain")}
            </button>
          )}
        </div>
      </div>
    )
  }

  // Everyone has signed: the link has done its work — said so, with the signer's copy when the server offers it.
  if (state.phase === "completed") {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-zinc-200 p-8 text-center space-y-4" data-testid="sign-completed">
          <div className="w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mx-auto">
            <svg className="w-7 h-7 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-zinc-900">{t("completedTitle")}</h2>
          <p className="text-zinc-600 text-sm">{state.copyToken ? t("completedWithCopy") : t("completedMessage")}</p>
          {state.copyToken && (
            <a
              href={`/api/v1/sign/copy/${encodeURIComponent(state.copyToken)}?${new URLSearchParams({ tz: browserZone() }).toString()}`}
              className="block w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2.5 rounded-lg text-sm transition-colors"
              data-testid="sign-download-copy"
            >
              {t("downloadCopy")}
            </a>
          )}
        </div>
      </div>
    )
  }

  if (state.phase === "signed") {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-zinc-200 p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mx-auto">
            <svg className="w-7 h-7 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-zinc-900" data-testid={state.returning ? "sign-already-signed" : undefined}>
            {state.returning ? t("alreadySignedTitle") : t("successTitle")}
          </h2>
          <p className="text-zinc-600 text-sm" data-testid="sign-success-note">
            {state.returning ? t("alreadySignedMessage") : state.signed.withCode ? t("successWithCode") : t("successMessage")}
          </p>
          {/* The signer's own copy: the text they signed, with the signature sheet as it stands. */}
          {state.signed.copyToken && (
            <a
              href={`/api/v1/sign/copy/${encodeURIComponent(state.signed.copyToken)}?${new URLSearchParams({ tz: browserZone() }).toString()}`}
              className="block w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2.5 rounded-lg text-sm transition-colors"
              data-testid="sign-download-copy"
            >
              {t("downloadCopy")}
            </a>
          )}
          {(state.signed.finalCopy.whatsapp || state.signed.finalCopy.email) && (
            <p className="text-zinc-500 text-sm" data-testid="sign-final-copy-note">
              {t(
                state.signed.completed
                  ? "finalCopySent"
                  : state.signed.finalCopy.whatsapp && state.signed.finalCopy.email
                    ? "finalCopyBoth"
                    : state.signed.finalCopy.whatsapp
                      ? "finalCopyWhatsapp"
                      : "finalCopyEmail",
              )}
            </p>
          )}
          {crmReturn() && (
            <a href={crmReturn()!} className="block text-sm font-medium text-indigo-700 underline" data-testid="sign-back-to-crm">{t("backToCrm")}</a>
          )}
        </div>
      </div>
    )
  }

  if (state.phase === "declined") {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-zinc-200 p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-amber-50 flex items-center justify-center mx-auto">
            <svg className="w-7 h-7 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-zinc-900">{t("declinedTitle")}</h2>
          <p className="text-zinc-600 text-sm" data-testid={state.returning ? "sign-already-declined" : undefined}>
            {state.returning ? t("alreadyDeclinedMessage") : t("declinedMessage")}
          </p>
        </div>
      </div>
    )
  }

  // phase === "ready"
  const { signer, envelope, contract, file, canSignNow } = state

  return (
    <div className="min-h-screen bg-zinc-50">
      {/* Header */}
      <header className="border-b border-zinc-200 bg-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg className="w-6 h-6 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <span className="font-semibold text-zinc-800 text-sm">{file?.organizationName ?? t("documentTitle")}</span>
          </div>
          <div className="text-sm text-zinc-500">
            <span className="font-medium text-zinc-700">{t("signedBy")}:</span>{" "}
            {signer.fullName}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Envelope info */}
        <div className="bg-indigo-50 border border-indigo-100 rounded-xl px-5 py-4 space-y-1">
          <p className="font-semibold text-indigo-900 text-base">{envelope.subject}</p>
          {envelope.message && (
            <p className="text-indigo-700 text-sm">{envelope.message}</p>
          )}
          {!file && (
            <p className="text-xs text-indigo-500 font-medium uppercase tracking-wide mt-1">
              #{contract.contractNumber} — {contract.title}
            </p>
          )}
        </div>

        {/* A PDF is shown as it is, with this signer's own places on it */}
        {file && (
          <SignFileDocument
            url={`/api/v1/sign/${encodeURIComponent(rawToken)}/file`}
            file={file}
            preview={signMode === "typed" ? { typedName } : { svgPath: drawnPath, ...drawnSize }}
            values={placeValues}
            missing={missingPlaces}
            locked={!canSignNow || signing}
            onValue={(id, value) => {
              setPlaceValues((all) => ({ ...all, [id]: value }))
              setMissingPlaces((all) => all.filter((one) => one !== id))
            }}
            onSignaturePress={toPanel}
          />
        )}
        {/* under the finger while the document is read; it stays where the signature begins */}
        {file && canSignNow && (
          <div className="sticky bottom-0 z-10 -mx-4 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
            <button type="button" onClick={toPanel} className="w-full rounded-lg bg-orange-600 py-3 text-sm font-semibold text-white hover:bg-orange-700" data-testid="sign-go">{t("goToSignature")}</button>
          </div>
        )}

        {/* Contract body */}
        {!file && <div className="bg-white border border-zinc-200 rounded-xl shadow-sm overflow-hidden">
          <div className="border-b border-zinc-100 px-5 py-3">
            <h2 className="text-sm font-medium text-zinc-700">{contract.title}</h2>
          </div>
          <div className="px-6 py-6 max-h-[480px] overflow-y-auto">
            {contract.renderedBody ? (
              <div
                className="prose prose-sm prose-zinc max-w-none text-zinc-800 leading-relaxed whitespace-pre-wrap"
                // renderedBody is org-internal rich text — safe to display as text
              >
                {contract.renderedBody}
              </div>
            ) : (
              <p className="text-zinc-400 italic text-sm">{t("noDocumentBody")}</p>
            )}
          </div>
        </div>}

        {/* Waiting for earlier signers */}
        {!canSignNow && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 flex items-start gap-3">
            <svg className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <p className="font-semibold text-amber-800 text-sm">{t("waitingForEarlierSigners")}</p>
              <p className="text-amber-700 text-sm mt-0.5">{t("waitingForEarlierSignersHint")}</p>
            </div>
          </div>
        )}

        {/* Signature capture */}
        {canSignNow && (
        <div ref={panel} className="scroll-mt-4 bg-white border border-zinc-200 rounded-xl shadow-sm p-6 space-y-5">
          <p className="text-sm text-zinc-600">{t(file ? "fileSignHint" : "scrollToSign")}</p>

          {/* Mode tabs */}
          <div className="flex gap-1 bg-zinc-100 rounded-lg p-1 w-fit">
            {(["typed", "drawn"] as SignMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSignMode(mode)}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  signMode === mode
                    ? "bg-white text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-700"
                }`}
              >
                {mode === "typed" ? t("tabTyped") : t("tabDrawn")}
              </button>
            ))}
          </div>

          {/* Typed mode */}
          {signMode === "typed" && (
            <div className="space-y-3">
              <label htmlFor="sign-typed-name" className="block text-sm font-medium text-zinc-700">
                {t("typeNameLabel")}
              </label>
              <input
                id="sign-typed-name"
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder={t("typeNamePlaceholder")}
                maxLength={200}
                className="w-full border border-zinc-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {typedName.trim() && (
                <div className="border border-zinc-200 rounded-lg p-4 bg-zinc-50">
                  <p
                    className="text-3xl text-zinc-800"
                    style={{ fontFamily: handwritingFamily(typedName) }}
                  >
                    {typedName}
                  </p>
                </div>
              )}
              <p className="text-xs text-zinc-400">{t("typeNameHint")}</p>
            </div>
          )}

          {/* Drawn mode */}
          {signMode === "drawn" && (
            <div className="space-y-2">
              <p className="text-sm text-zinc-500">{t("drawCanvasHint")}</p>
              <DrawCanvas onPathChange={handleDrawChange} clearLabel={t("clearDrawing")} />
            </div>
          )}

          {/* Error */}
          {signError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
              {signError}
            </p>
          )}

          {/* The confirmation code: sent to the signer's own number when they press «sign» */}
          {codeStep === "entry" && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3" data-testid="sign-code">
              <p className="font-semibold text-zinc-900 text-sm">{t("codeTitle")}</p>
              <p className="text-sm text-zinc-600">{t("codeSentTo", { phone: codePhone ?? state.code.phoneMasked ?? "" })}</p>
              <label htmlFor="sign-code-input" className="block text-xs font-medium text-zinc-600">
                {t("codeLabel")}
              </label>
              <input
                id="sign-code-input"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="••••••"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-center text-2xl font-semibold tracking-[0.4em] text-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {resendAt > clock ? (
                <p className="text-xs text-zinc-500" data-testid="sign-code-wait">
                  {t("codeResendIn", { seconds: Math.max(1, Math.ceil((resendAt - clock) / 1000)) })}
                </p>
              ) : (
                <button type="button" onClick={requestCode} className="text-sm font-medium text-indigo-700 underline" data-testid="sign-code-resend">
                  {t("codeResend")}
                </button>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={handleSign}
              disabled={signing || codeStep === "sending"}
              className={`flex-1 ${file ? "bg-orange-600 hover:bg-orange-700" : "bg-indigo-600 hover:bg-indigo-700"} text-white font-medium py-2.5 rounded-lg text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
              data-testid="sign-submit"
            >
              {signing ? t("signingInProgress") : codeStep === "sending" ? t("codeSending") : codeStep === "entry" ? t("codeConfirm") : t("signButton")}
            </button>
            <button
              type="button"
              onClick={() => setDecliningOpen(true)}
              disabled={signing || declining}
              className="px-5 py-2.5 rounded-lg border border-zinc-200 text-sm text-zinc-600 hover:bg-zinc-50 transition-colors disabled:opacity-50"
            >
              {t("declineButton")}
            </button>
          </div>
        </div>
        )}
      </main>

      {/* Decline dialog */}
      {decliningOpen && (
        <DeclineDialog
          t={t}
          onConfirm={handleDeclineConfirm}
          onCancel={() => setDecliningOpen(false)}
          loading={declining}
        />
      )}

      {/* The same hands the PDF is signed with, from this site: the page asks nobody else for a font */}
      <HandwritingFonts />
    </div>
  )
}
