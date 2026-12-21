"use client"

/**
 * The buttons of «Что сделать сейчас» on the loyalty dashboard (owner
 * 2026-12-06, mockup «Панель лояльности» — «Давай»; built 2026-12-07):
 *
 *   - «Напомнить в WhatsApp» — asks the server what a press would do (who gets
 *     it, who does not and why), says it in words, and sends only on the second
 *     press. src/lib/loyalty/reward-reminders.ts decides everything.
 *   - «Отправить ссылку» (2026-12-15) — the same press for the members whose card
 *     is in no phone wallet; src/lib/loyalty/wallet-invites.ts decides.
 *   - «Показать список» — the members who stopped coming, under the line, on the
 *     page itself (no window, no inner scroll).
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { AwayMember } from "@/lib/loyalty/reward-reminders"
import { formatDate } from "@/lib/format-date"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

/** What both presses' plans share (reward-reminders `ReminderPlan`, wallet-invites `InvitePlan`). */
interface PressPlan {
  refusal: string | null
  ready: number
  notReached: { noPhone: number; stopped: number; turnedOff: number; recent: number }
  gapDays: number
  perPress: number
  wallets?: { google: boolean; apple: boolean }
}
type ReminderPlan = PressPlan

type Variant = "reward" | "wallet"
const ENDPOINT: Record<Variant, string> = {
  reward: "/api/v1/loyalty-overview/reminders",
  wallet: "/api/v1/loyalty-overview/wallet-invites",
}
/** The words that differ between the two presses; the rest are shared. */
const WORDS: Record<Variant, { action: string; willSend: string; skipRecent: string }> = {
  reward: { action: "remindAction", willSend: "remindWillSend", skipRecent: "remindSkipRecent" },
  wallet: { action: "walletAction", willSend: "walletWillSend", skipRecent: "walletSkipRecent" },
}

type ReminderView =
  | { step: "closed" }
  | { step: "loading" }
  | { step: "plan"; plan: ReminderPlan }
  | { step: "sending"; plan: ReminderPlan }
  | { step: "done"; sent: number; failed: number; left: number }
  | { step: "failed" }

const REFUSAL_WORD: Record<Variant, Record<string, string>> = {
  reward: {
    NOT_ENABLED: "remindNotEnabled",
    NO_NUMBER: "remindNoNumber",
    TEMPLATE_PENDING: "remindTemplatePending",
    TEMPLATE_REJECTED: "remindTemplateRejected",
    NO_REWARD: "remindNoReward",
  },
  wallet: {
    NOT_ENABLED: "remindNotEnabled",
    NO_NUMBER: "remindNoNumber",
    TEMPLATE_PENDING: "walletTemplatePending",
    TEMPLATE_REJECTED: "walletTemplateRejected",
    NOBODY: "walletNobody",
    NO_WALLET: "walletNoWallet",
  },
}

export function RemindAction({ onSent }: { onSent?: () => void }) {
  return <PressAction variant="reward" onSent={onSent} />
}

export function WalletInviteAction({ onSent }: { onSent?: () => void }) {
  return <PressAction variant="wallet" onSent={onSent} />
}

function PressAction({ variant, onSent }: { variant: Variant; onSent?: () => void }) {
  const t = useTranslations("slice2.loyaltyPanel")
  const [view, setView] = useState<ReminderView>({ step: "closed" })
  const refusalWord = REFUSAL_WORD[variant]
  const testId = variant === "reward" ? "loyalty-remind" : "loyalty-wallet-invite"

  async function open() {
    setView({ step: "loading" })
    try {
      const res = await fetch(ENDPOINT[variant], { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setView({ step: "plan", plan: json.data as ReminderPlan })
    } catch {
      setView({ step: "failed" })
    }
  }

  async function send(plan: ReminderPlan) {
    setView({ step: "sending", plan })
    try {
      const res = await fetch(ENDPOINT[variant], { method: "POST" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        // The server's reason, in words: the text was pulled at Meta meanwhile, the switch turned off…
        if (json?.code && refusalWord[json.code]) {
          setView({ step: "plan", plan: { ...plan, refusal: json.code } })
          return
        }
        throw new Error(String(res.status))
      }
      setView({ step: "done", sent: json.data.sent, failed: json.data.failed, left: json.data.left })
      onSent?.()
    } catch {
      setView({ step: "failed" })
    }
  }

  if (view.step === "closed") {
    return (
      <Button size="sm" onClick={() => void open()} data-testid={`${testId}-open`}>
        {t(WORDS[variant].action)}
      </Button>
    )
  }

  const close = () => setView({ step: "closed" })
  return (
    <div className="w-full rounded-lg border border-border bg-muted/40 p-3 text-sm" data-testid={`${testId}-box`}>
      {view.step === "loading" && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("remindLoading")}
        </p>
      )}
      {view.step === "failed" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-red-700 dark:text-red-300">{t("remindFailed")}</span>
          <Button size="sm" variant="outline" onClick={close}>{t("remindClose")}</Button>
        </div>
      )}
      {(view.step === "plan" || view.step === "sending") && (
        <PlanBody variant={variant} plan={view.plan} sending={view.step === "sending"} onSend={() => void send(view.plan)} onClose={close} />
      )}
      {view.step === "done" && (
        <div className="flex flex-col gap-2" data-testid={`${testId}-done`}>
          <p className="font-medium">{t("remindDone", { sent: view.sent })}</p>
          {view.failed > 0 && <p className="text-amber-800 dark:text-amber-300">{t("remindDoneFailed", { count: view.failed })}</p>}
          {view.left > 0 && <p className="text-muted-foreground">{t("remindDoneLeft", { count: view.left })}</p>}
          <div>
            <Button size="sm" variant="outline" onClick={close}>{t("remindClose")}</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function PlanBody({ variant, plan, sending, onSend, onClose }: { variant: Variant; plan: ReminderPlan; sending: boolean; onSend: () => void; onClose: () => void }) {
  const t = useTranslations("slice2.loyaltyPanel")
  const testId = variant === "reward" ? "loyalty-remind" : "loyalty-wallet-invite"
  if (plan.refusal) {
    return (
      <div className="flex flex-col gap-2" data-testid={`${testId}-refusal`}>
        <p>{t(REFUSAL_WORD[variant][plan.refusal] ?? "remindFailed")}</p>
        <div className="flex flex-wrap gap-2">
          {(plan.refusal === "NOT_ENABLED" || plan.refusal === "NO_NUMBER" || plan.refusal === "TEMPLATE_REJECTED") && (
            <Button size="sm" asChild>
              <Link href="/loyalty/builder">{t("remindOpenBuilder")}</Link>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onClose}>{t("remindClose")}</Button>
        </div>
      </div>
    )
  }
  const { noPhone, stopped, turnedOff, recent } = plan.notReached
  const skipped = [
    noPhone > 0 ? t("remindSkipNoPhone", { count: noPhone }) : null,
    stopped + turnedOff > 0 ? t("remindSkipStopped", { count: stopped + turnedOff }) : null,
    recent > 0 ? t(WORDS[variant].skipRecent, { count: recent, days: plan.gapDays }) : null,
  ].filter((line): line is string => !!line)
  return (
    <div className="flex flex-col gap-2" data-testid={`${testId}-plan`}>
      {plan.ready > 0 ? (
        <p className="font-medium">{t(WORDS[variant].willSend, { count: Math.min(plan.ready, plan.perPress) })}</p>
      ) : (
        <p className="font-medium">{t("remindNobody")}</p>
      )}
      {skipped.length > 0 && <p className="text-muted-foreground">{t("remindSkipped", { list: skipped.join(", ") })}</p>}
      {plan.ready > plan.perPress && <p className="text-muted-foreground">{t("remindPerPress", { count: plan.perPress, left: plan.ready - plan.perPress })}</p>}
      {plan.ready > 0 && plan.wallets && !plan.wallets.apple && <p className="text-muted-foreground">{t("walletNoApple")}</p>}
      {plan.ready > 0 && <p className="text-xs text-muted-foreground">{t("remindPaid", { days: plan.gapDays })}</p>}
      <div className="flex flex-wrap gap-2">
        {plan.ready > 0 && (
          <Button size="sm" onClick={onSend} disabled={sending} data-testid={`${testId}-send`}>
            {sending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {t("remindSend", { count: Math.min(plan.ready, plan.perPress) })}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onClose} disabled={sending}>{plan.ready > 0 ? t("remindCancel") : t("remindClose")}</Button>
      </div>
    </div>
  )
}

export function AwayAction() {
  const t = useTranslations("slice2.loyaltyPanel")
  const to = useTranslations("slice2.loyaltyOverview")
  const locale = useLocale()
  const [state, setState] = useState<"closed" | "loading" | "failed" | { total: number; members: AwayMember[] }>("closed")

  async function open() {
    setState("loading")
    try {
      const res = await fetch("/api/v1/loyalty-overview/away", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data)
    } catch {
      setState("failed")
    }
  }

  if (state === "closed") {
    return (
      <Button size="sm" variant="outline" onClick={() => void open()} data-testid="loyalty-away-open">
        {t("awayAction")}
      </Button>
    )
  }
  if (state === "loading") {
    return (
      <span className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("remindLoading")}
      </span>
    )
  }
  if (state === "failed") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-red-700 dark:text-red-300">{t("awayFailed")}</span>
        <Button size="sm" variant="outline" onClick={() => void open()}>{t("retry")}</Button>
      </span>
    )
  }
  return (
    <div className="w-full" data-testid="loyalty-away-list">
      <div className="mb-1 flex justify-end">
        <Button size="sm" variant="ghost" onClick={() => setState("closed")}>{t("awayHide")}</Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1.5 font-medium">{t("colMember")}</th>
              <th className="py-1.5 text-right font-medium">{t("colPoints")}</th>
              <th className="py-1.5 text-right font-medium">{t("colLastVisit")}</th>
            </tr>
          </thead>
          <tbody>
            {state.members.map((row) => (
              <tr key={row.accountId} className="border-t border-border">
                <td className="py-1.5">
                  <Link href={`/loyalty/accounts/${row.accountId}`} className="hover:underline">{row.name}</Link>
                  {row.tier && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px]">{to.has(`tierLabels.${row.tier}`) ? to(`tierLabels.${row.tier}`) : row.tier}</span>}
                </td>
                <td className="py-1.5 text-right tabular-nums">{row.points}</td>
                <td className="py-1.5 text-right tabular-nums">{formatDate(row.lastVisitAt, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short", year: "numeric" })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {state.total > state.members.length && <p className="mt-1 text-xs text-muted-foreground">{t("awayMore", { count: state.total - state.members.length })}</p>}
    </div>
  )
}
