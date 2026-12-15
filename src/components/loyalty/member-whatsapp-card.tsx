"use client"

/**
 * «Карта клиента и сообщения» on a loyalty member's page (owner 2026-12-04,
 * mockup «клиент видит баллы» — «Да, делай»): the member's personal card link,
 * whether they opened it, «send the card to WhatsApp», a new link, and the
 * messages that went (or did not) with Meta's status.
 *
 * The server answers what can be done (`/api/v1/loyalty-accounts/[id]/whatsapp-card`):
 * a member who wrote STOP or turned the messages off on their card is told
 * nothing, and only they can change that.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"

type Reach = "ok" | "no_phone" | "stopped" | "turned_off"

interface MessageRow {
  id: string
  kind: "earned" | "spent" | "card" | "reward_ready" | "wallet_invite" | string
  points: number
  balance: number
  status: "sent" | "delivered" | "read" | "failed" | "not_sent" | string
  reason: string | null
  createdAt: string
}

interface CardState {
  link: string | null
  openedAt: string | null
  enabled: boolean
  reach: Reach
  phone: string | null
  messages: MessageRow[]
}

const SEND_ERROR: Record<string, string> = {
  NOT_ENABLED: "errNotEnabled",
  NO_NUMBER: "errNoNumber",
  TEMPLATE_PENDING: "errTemplatePending",
  NO_PHONE: "errNoPhone",
  STOPPED: "errStopped",
  TURNED_OFF: "errTurnedOff",
  SEND_FAILED: "errSendFailed",
}

const STATUS_WORD: Record<string, string> = {
  sent: "msgSent",
  delivered: "msgDelivered",
  read: "msgRead",
  failed: "msgFailed",
  not_sent: "msgNotSent",
}

/** Meta's «recipient is not a WhatsApp user». */
const NOT_ON_WHATSAPP = "meta_131026"

/** Why a message did not go, in the member page's words. */
export function messageReasonKey(reason: string | null): string | null {
  if (!reason) return null
  if (reason === "stopped") return "reasonStopped"
  if (reason === "turned_off") return "reasonTurnedOff"
  if (reason === "template_pending") return "reasonTemplatePending"
  if (reason === "no_number" || reason === "no_secret") return "reasonNoNumber"
  if (reason === NOT_ON_WHATSAPP) return "reasonNoWhatsApp"
  return "reasonMeta"
}

/** The shown link: the address up to the start of the token, the rest hidden. */
export function maskedCardLink(link: string): string {
  const at = link.indexOf("/k/")
  if (at < 0) return link
  const token = link.slice(at + 3)
  return `${link.slice(0, at + 3).replace(/^https?:\/\//, "")}${token.slice(0, 8)}…`
}

function when(iso: string, locale: string): string {
  return formatDateTime(iso, locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

export function MemberWhatsAppCard({ accountId, locale }: { accountId: string; locale: string }) {
  const t = useTranslations("slice2.loyaltyWhatsApp")
  const [state, setState] = useState<CardState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<"send" | "rotate" | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/loyalty-accounts/${encodeURIComponent(accountId)}/whatsapp-card`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as CardState)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [accountId])

  useEffect(() => {
    void load()
  }, [load])

  const act = useCallback(
    async (action: "send" | "rotate") => {
      setBusy(action)
      setNote(null)
      setCopied(false)
      try {
        const res = await fetch(`/api/v1/loyalty-accounts/${encodeURIComponent(accountId)}/whatsapp-card`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        })
        const json = await res.json().catch(() => null)
        if (res.ok && json?.success) {
          setState(json.data as CardState)
          setNote({ ok: true, text: t(action === "send" ? "cardSent" : "rotated") })
        } else {
          setNote({ ok: false, text: t(SEND_ERROR[String(json?.code)] ?? "errSendFailed") })
          void load()
        }
      } catch {
        setNote({ ok: false, text: t("errSendFailed") })
      } finally {
        setBusy(null)
      }
    },
    [accountId, load, t],
  )

  const copy = useCallback(async () => {
    if (!state?.link) return
    try {
      await navigator.clipboard.writeText(state.link)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }, [state?.link])

  const notOnWhatsApp = state?.messages[0]?.status === "failed" && state.messages[0].reason === NOT_ON_WHATSAPP
  const reachText =
    state?.reach === "stopped"
      ? t("reachStopped")
      : state?.reach === "turned_off"
        ? t("reachTurnedOff")
        : state?.reach === "no_phone"
          ? t("reachNoPhone")
          : notOnWhatsApp
            ? t("reachNoWhatsApp")
            : null
  const canSend = !!state && state.enabled && state.reach === "ok"

  return (
    <MotionCard className="mb-4 rounded-lg border border-border p-4" data-testid="loyalty-member-whatsapp">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{t("memberTitle")}</h2>
        <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-700 dark:bg-orange-950/40 dark:text-orange-300">
          {t("badgeNew")}
        </span>
      </div>

      {!state && !loadFailed && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      {loadFailed && !state && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {state && (
        <div className="flex flex-col gap-4">
          {reachText && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200" data-testid="loyalty-member-reach">
              {reachText}
            </p>
          )}
          {!state.enabled && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-6 text-muted-foreground">{t("notEnabled")}</p>
          )}

          <div className="flex flex-col gap-2">
            <div className="text-sm font-semibold">{t("linkLabel")}</div>
            {state.link && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-mono text-muted-foreground" data-testid="loyalty-member-link">{maskedCardLink(state.link)}</span>
                <span className="text-xs text-muted-foreground">
                  {state.openedAt ? t("openedAt", { when: when(state.openedAt, locale) }) : t("neverOpened")}
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void act("send")} disabled={!canSend || busy !== null}>
                {busy === "send" && <Loader2 className="animate-spin" />}
                {t("sendCard")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void copy()} disabled={!state.link}>
                {copied ? t("copied") : t("copyLink")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void act("rotate")} disabled={busy !== null}>
                {busy === "rotate" && <Loader2 className="animate-spin" />}
                {t("newLink")}
              </Button>
            </div>
            {note && (
              <p className={`text-sm ${note.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`} role="status">
                {note.text}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-sm font-semibold">{t("messagesTitle")}</div>
            {state.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noMessages")}</p>
            ) : (
              <div className="divide-y rounded-lg border" data-testid="loyalty-member-messages">
                {state.messages.map((message) => {
                  const reasonKey = message.status === "failed" || message.status === "not_sent" ? messageReasonKey(message.reason) : null
                  const bad = message.status === "failed" || message.status === "not_sent"
                  return (
                    <div key={message.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <span className="w-28 shrink-0 text-xs text-muted-foreground">{when(message.createdAt, locale)}</span>
                      <span className="min-w-0 flex-1">
                        {message.kind === "earned"
                          ? t("kindEarned", { points: message.points })
                          : message.kind === "spent"
                            ? t("kindSpent", { points: message.points })
                            : message.kind === "reward_ready"
                              ? t("kindRewardReady")
                              : message.kind === "wallet_invite"
                                ? t("kindWalletInvite")
                                : t("kindCard")}
                      </span>
                      <span
                        className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          bad ? "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        }`}
                      >
                        {t(STATUS_WORD[message.status] ?? "msgSent")}
                        {reasonKey ? ` · ${t(reasonKey)}` : ""}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </MotionCard>
  )
}
