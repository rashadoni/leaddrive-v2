"use client"

/**
 * «Награды» at the till (owner 2026-12-06, mockup «Касса» and «Защита карты» —
 * «Давай»): what the found customer can be handed, what they claimed in the
 * portal and are waiting for, and the step that confirms the hand-over — the
 * code sent to the customer's own WhatsApp, which the cashier does not know.
 *
 * The server decides everything (`/api/v1/loyalty-accounts/till/*`): whether a
 * code is needed, where it goes, who may hand over without one. This draws
 * what it answers and never offers a button the server would refuse.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Gift, Loader2, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"

interface RewardOption {
  id: string
  name: string
  description: string | null
  pointsCost: number
  affordable: boolean
  missing: number
  soldOut: boolean
}
interface WaitingClaim {
  id: string
  rewardName: string
  pointsSpent: number
}
export interface TillGuard {
  rewardCode: boolean
  phone: string | null
  codeAvailable: boolean
  admin: boolean
  awardsToday: number
  awardLimit: number
  awardAllowed: boolean
}
type Guard = TillGuard
interface TillState {
  points: number
  rewards: RewardOption[]
  waiting: WaitingClaim[]
  guard: Guard
}

type Target = { kind: "reward"; id: string; name: string; cost: number } | { kind: "waiting"; id: string; name: string; cost: number }

type Step =
  | { at: "idle" }
  /** The company hands over without a code: one plain «are you sure». */
  | { at: "confirm"; target: Target }
  | { at: "sending"; target: Target }
  | { at: "code"; target: Target; sentTo: string }
  /** No code can reach the customer; `why` is the text key that says so. */
  | { at: "noCode"; target: Target; why: string }
  | { at: "cancel"; target: Target }

const ISSUE_ERROR: Record<string, string> = {
  CODE_WRONG: "rewardErrCodeWrong",
  CODE_EXPIRED: "rewardErrCodeExpired",
  CODE_LOCKED: "rewardErrCodeLocked",
  CODE_NONE: "rewardErrCodeNone",
  CODE_REQUIRED: "rewardErrCodeRequired",
  INSUFFICIENT: "rewardErrInsufficient",
  SOLD_OUT: "rewardErrSoldOut",
  REWARD_GONE: "rewardErrGone",
  NOT_WAITING: "rewardErrNotWaiting",
  NO_ACCOUNT: "rewardErrInsufficient",
  ADMIN_ONLY: "rewardErrAdminOnly",
}

export function TillRewards({
  contactId,
  refreshKey,
  onPoints,
  onGuard,
  embedded = false,
}: {
  /** Drawn inside the till's «Выдать награду» tab: no frame or title of its own, rewards as cards. */
  embedded?: boolean
  contactId: string
  /** Changes when the till credited points: the list is read again. */
  refreshKey: number
  onPoints: (points: number) => void
  /** What the company's protection says about this member — the page's own form follows it. */
  onGuard?: (guard: TillGuard) => void
}) {
  const t = useTranslations("slice2.loyaltyPos")
  const locale = useLocale()
  const [state, setState] = useState<TillState | null>(null)
  const [failed, setFailed] = useState(false)
  const [step, setStep] = useState<Step>({ at: "idle" })
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ name: string; spent: number; points: number; returned?: boolean } | null>(null)
  const [resendIn, setResendIn] = useState(0)
  const reads = useRef(0)
  const guardSeen = useRef(onGuard)
  guardSeen.current = onGuard

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const response = await fetch(`/api/v1/loyalty-accounts/till?contactId=${encodeURIComponent(contactId)}`)
      const json = await response.json()
      if (mine !== reads.current) return
      if (!response.ok) throw new Error("load")
      setState({ points: json.points, rewards: json.rewards ?? [], waiting: json.waiting ?? [], guard: json.guard })
      setFailed(false)
      guardSeen.current?.(json.guard)
    } catch {
      if (mine === reads.current) setFailed(true)
    }
  }, [contactId])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = setTimeout(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendIn])

  const targetBody = (target: Target) => (target.kind === "reward" ? { rewardId: target.id } : { redemptionId: target.id })

  async function sendCode(target: Target) {
    setError(null)
    setCode("")
    setStep({ at: "sending", target })
    try {
      const response = await fetch("/api/v1/loyalty-accounts/till/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactId, ...targetBody(target) }),
      })
      const json = await response.json().catch(() => ({}))
      if (response.ok) {
        setResendIn(json.resendInSeconds ?? 60)
        setStep({ at: "code", target, sentTo: json.sentTo ?? "" })
        return
      }
      if (json.code === "CODE_TOO_SOON" || json.code === "CODE_TOO_MANY") {
        // A code went a moment ago (another tap, another till): it is still the one to type.
        setResendIn(json.retryAfterSeconds ?? 60)
        setStep({ at: "code", target, sentTo: json.sentTo ?? state?.guard.phone ?? "" })
        if (json.code === "CODE_TOO_MANY") setError(t("rewardErrTooMany"))
        return
      }
      if (json.code === "NO_PHONE") return setStep({ at: "noCode", target, why: "rewardNoPhone" })
      if (json.code === "CODE_UNAVAILABLE") return setStep({ at: "noCode", target, why: "rewardCodeUnavailable" })
      if (json.code === "CODE_NOT_SENT") return setStep({ at: "noCode", target, why: json.noWhatsApp ? "rewardNoWhatsApp" : "rewardCodeNotSent" })
      setStep({ at: "idle" })
      setError(t(ISSUE_ERROR[json.code] ?? "rewardErrGeneric"))
      void load()
    } catch {
      setStep({ at: "idle" })
      setError(t("rewardErrGeneric"))
    }
  }

  function choose(target: Target) {
    if (!state) return
    setDone(null)
    setError(null)
    if (!state.guard.rewardCode) return setStep({ at: "confirm", target })
    if (!state.guard.phone) return setStep({ at: "noCode", target, why: "rewardNoPhone" })
    if (!state.guard.codeAvailable) return setStep({ at: "noCode", target, why: "rewardCodeUnavailable" })
    void sendCode(target)
  }

  async function issue(target: Target, how: { code?: string; withoutCode?: boolean }) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/v1/loyalty-accounts/till/issue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactId, ...targetBody(target), ...how }),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        const key = ISSUE_ERROR[json.code] ?? "rewardErrGeneric"
        setError(json.code === "CODE_WRONG" ? t(key, { left: json.attemptsLeft ?? 0 }) : t(key))
        setCode("")
        // A spent or dead code: back to the list, a new one has to be asked for.
        if (["CODE_EXPIRED", "CODE_LOCKED", "CODE_NONE"].includes(json.code) || (json.code === "CODE_WRONG" && json.attemptsLeft === 0)) {
          setStep({ at: "idle" })
        }
        if (!String(json.code ?? "").startsWith("CODE_")) {
          setStep({ at: "idle" })
          void load()
        }
        return
      }
      setDone({ name: json.reward?.name ?? target.name, spent: json.reward?.pointsSpent ?? target.cost, points: json.points })
      setStep({ at: "idle" })
      setCode("")
      onPoints(json.points)
      void load()
    } catch {
      setError(t("rewardErrGeneric"))
    } finally {
      setBusy(false)
    }
  }

  async function cancelClaim(target: Target) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/v1/loyalty-accounts/till/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redemptionId: target.id }),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(t(ISSUE_ERROR[json.code] ?? "rewardErrGeneric"))
      } else {
        setDone({ name: target.name, spent: json.returned ?? target.cost, points: json.points, returned: true })
        onPoints(json.points)
      }
      setStep({ at: "idle" })
      void load()
    } catch {
      setError(t("rewardErrGeneric"))
    } finally {
      setBusy(false)
    }
  }

  if (failed && !state) {
    return (
      <section className="rounded-lg border border-border p-4 text-sm" data-testid="till-rewards">
        <p className="text-muted-foreground">{t("rewardLoadFailed")}</p>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => void load()}>
          {t("rewardRetry")}
        </Button>
      </section>
    )
  }
  if (!state) {
    return (
      <section className="flex items-center gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground" data-testid="till-rewards">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("rewardLoading")}
      </section>
    )
  }

  const { guard } = state
  const active = step.at === "idle" ? null : step.target
  const empty = state.rewards.length === 0 && state.waiting.length === 0

  return (
    <section className={embedded ? "space-y-3" : "space-y-3 rounded-lg border border-border p-4"} data-testid="till-rewards">
      <div className={`flex flex-wrap items-center gap-2 ${embedded ? "justify-end" : "justify-between"}`}>
        {!embedded && (
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Gift className="h-4 w-4 text-primary" /> {t("rewardTitle")}
          </h2>
        )}
        {guard.rewardCode && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="till-code-on">
            <ShieldCheck className="h-3.5 w-3.5" /> {t("rewardCodeOn")}
          </span>
        )}
      </div>

      {done && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm dark:border-green-900 dark:bg-green-950/30" data-testid="till-reward-done">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
          <p>
            {done.returned
              ? t("rewardCancelled", { name: done.name, points: loyaltyNumber(done.spent, locale), balance: loyaltyNumber(done.points, locale) })
              : t("rewardDone", { name: done.name, points: loyaltyNumber(done.spent, locale), balance: loyaltyNumber(done.points, locale) })}
          </p>
        </div>
      )}
      {error && (
        <p className="rounded-lg border border-destructive bg-destructive/10 p-3 text-sm" role="alert" data-testid="till-reward-error">
          {error}
        </p>
      )}

      {empty && <p className="text-sm text-muted-foreground">{t("rewardEmpty")}</p>}

      {state.waiting.length > 0 && (
        <div className="space-y-2" data-testid="till-waiting">
          <p className="text-xs font-medium text-muted-foreground">{t("rewardWaitingTitle")}</p>
          {state.waiting.map((claim) => {
            const target: Target = { kind: "waiting", id: claim.id, name: claim.rewardName, cost: claim.pointsSpent }
            return (
              <div key={claim.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{claim.rewardName}</p>
                  <p className="text-xs text-muted-foreground">{t("rewardWaitingSpent", { points: loyaltyNumber(claim.pointsSpent, locale) })}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {guard.admin && (
                    <Button size="sm" variant="outline" disabled={busy || active !== null} onClick={() => setStep({ at: "cancel", target })}>
                      {t("rewardCancelBtn")}
                    </Button>
                  )}
                  <Button size="sm" disabled={busy || active !== null} onClick={() => choose(target)}>
                    {t("rewardGiveBtn")}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {state.rewards.length > 0 && (
        <div className={embedded ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3" : "space-y-2"} data-testid="till-reward-list">
          {state.rewards.map((reward) => {
            const target: Target = { kind: "reward", id: reward.id, name: reward.name, cost: reward.pointsCost }
            const blocked = reward.soldOut ? t("rewardSoldOut") : !reward.affordable ? t("rewardMissing", { points: loyaltyNumber(reward.missing, locale) }) : null
            return (
              <div
                key={reward.id}
                className={
                  embedded
                    ? `flex flex-col gap-2 rounded-xl border border-border p-4 ${blocked ? "bg-muted/40" : ""}`
                    : "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                }
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{reward.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("rewardCost", { points: loyaltyNumber(reward.pointsCost, locale) })}
                    {blocked ? ` · ${blocked}` : ""}
                  </p>
                </div>
                <Button size="sm" disabled={busy || active !== null || blocked !== null} onClick={() => choose(target)}>
                  {t("rewardGiveBtn")}
                </Button>
              </div>
            )
          })}
        </div>
      )}

      {step.at === "sending" && (
        <div className="flex items-center gap-2 rounded-lg bg-muted/70 p-3 text-sm" data-testid="till-code-sending">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("rewardCodeSending")}
        </div>
      )}

      {step.at === "code" && (
        <form
          className="space-y-3 rounded-lg bg-muted/70 p-3"
          data-testid="till-code-step"
          onSubmit={(event) => {
            event.preventDefault()
            if (code.length === 6 && !busy) void issue(step.target, { code })
          }}
        >
          <p className="text-sm font-medium">{t("rewardCodeFor", { name: step.target.name })}</p>
          <p className="text-sm text-muted-foreground">{t("rewardCodeSent", { phone: step.sentTo })}</p>
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-label={t("rewardCodeLabel")}
            placeholder="••••••"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-center font-mono text-2xl tracking-[0.4em]"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || code.length !== 6}>
              {busy ? t("rewardGiving") : t("rewardConfirmBtn", { points: loyaltyNumber(step.target.cost, locale) })}
            </Button>
            <Button type="button" variant="outline" disabled={busy || resendIn > 0} onClick={() => void sendCode(step.target)}>
              {resendIn > 0 ? t("rewardResendIn", { seconds: resendIn }) : t("rewardResend")}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep({ at: "idle" })}>
              {t("rewardBack")}
            </Button>
          </div>
          {guard.admin && (
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              disabled={busy}
              onClick={() => setStep({ at: "noCode", target: step.target, why: "rewardAdminChoice" })}
            >
              {t("rewardWithoutCodeLink")}
            </button>
          )}
        </form>
      )}

      {step.at === "noCode" && (
        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="till-no-code">
          <p className="font-medium">{t(step.why)}</p>
          <p className="text-xs leading-5">{guard.admin ? t("rewardWithoutCodeAdmin", { name: step.target.name }) : t("rewardWithoutCodeStaff")}</p>
          <div className="flex flex-wrap gap-2">
            {guard.admin && (
              <Button disabled={busy} onClick={() => void issue(step.target, { withoutCode: true })}>
                {busy ? t("rewardGiving") : t("rewardWithoutCodeBtn")}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => setStep({ at: "idle" })}>
              {t("rewardBack")}
            </Button>
          </div>
        </div>
      )}

      {step.at === "confirm" && (
        <div className="space-y-3 rounded-lg bg-muted/70 p-3 text-sm" data-testid="till-confirm">
          <p className="font-medium">{t("rewardConfirmPlain", { name: step.target.name, points: loyaltyNumber(step.target.cost, locale) })}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void issue(step.target, {})}>
              {busy ? t("rewardGiving") : t("rewardGiveBtn")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setStep({ at: "idle" })}>
              {t("rewardBack")}
            </Button>
          </div>
        </div>
      )}

      {step.at === "cancel" && (
        <div className="space-y-3 rounded-lg bg-muted/70 p-3 text-sm" data-testid="till-cancel">
          <p className="font-medium">{t("rewardCancelConfirm", { name: step.target.name, points: loyaltyNumber(step.target.cost, locale) })}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => void cancelClaim(step.target)}>
              {t("rewardCancelBtn")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setStep({ at: "idle" })}>
              {t("rewardBack")}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
