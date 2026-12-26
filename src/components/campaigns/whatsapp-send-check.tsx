"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, HelpCircle, Loader2, Send, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"
import { daysNeeded, type NumberHealth } from "@/lib/campaigns/whatsapp-pace"
import { cn } from "@/lib/utils"

type Check = { people: number; neverWrote: number; health: NumberHealth; usedToday: number; suggestedPerDay: number | null }
type State = "ok" | "warn" | "bad" | "unknown"

const ICONS = { ok: CheckCircle2, warn: AlertTriangle, bad: XCircle, unknown: HelpCircle }
const COLOURS: Record<State, string> = {
  ok: "text-green-600", warn: "text-amber-600", bad: "text-red-600", unknown: "text-muted-foreground",
}
/** What the field offers when Meta did not name a limit: its limit for a new business, with room left. */
const DEFAULT_PER_DAY = 200

function Line({ id, state, title, children }: { id: string; state: State; title: string; children: ReactNode }) {
  const Icon = ICONS[state]
  return (
    <div className="flex gap-3" data-testid={`wa-check-${id}`} data-state={state}>
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", COLOURS[state])} aria-hidden />
      <div className="min-w-0 space-y-1">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-sm text-muted-foreground">{children}</div>
      </div>
    </div>
  )
}

/**
 * The window between «Send» and a WhatsApp campaign going out: how Meta rates the number, how many people it may write
 * to, who never wrote to the company — and whether it goes at once or in daily portions. The server decides the same
 * things again when it sends.
 */
export function WhatsAppSendCheck({ campaignId, orgId, onClose, onSent }: {
  campaignId: string | null
  orgId?: string
  onClose: () => void
  onSent: (message: string) => void
}) {
  const t = useTranslations("campaigns")
  const w = useTranslations("campaigns.whatsappCheck")
  const tc = useTranslations("common")
  const [check, setCheck] = useState<Check | null>(null)
  const [problem, setProblem] = useState("")
  const [portions, setPortions] = useState(false)
  const [perDay, setPerDay] = useState("")
  const [consent, setConsent] = useState(false)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (!campaignId) return
    const controller = new AbortController()
    setCheck(null); setProblem(""); setConsent(false); setSending(false)
    void (async () => {
      try {
        const res = await fetch(`/api/v1/campaigns/${campaignId}/whatsapp-check`, { headers: orgId ? { "x-organization-id": orgId } : {}, signal: controller.signal })
        const json = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok) { setProblem(campaignRefusalText(json, t, w("failed"))); return }
        const data = json.data as Check
        const limit = typeof data.health.limit === "number" ? data.health.limit : null
        setCheck(data)
        setPortions(data.suggestedPerDay !== null && data.people + data.usedToday > data.suggestedPerDay)
        setPerDay(String(data.suggestedPerDay ?? Math.min(DEFAULT_PER_DAY, limit ?? DEFAULT_PER_DAY)))
      } catch {
        if (!controller.signal.aborted) setProblem(w("failed"))
      }
    })()
    return () => controller.abort()
    // The translators are new functions on every render; the check runs once per opened campaign.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, orgId])

  const limit = check && typeof check.health.limit === "number" ? check.health.limit : null
  const max = limit ?? 100_000
  const amount = /^\d+$/.test(perDay.trim()) ? Number(perDay.trim()) : NaN
  const amountOk = amount >= 1 && amount <= max
  const allTooMany = Boolean(check && limit !== null && check.people + check.usedToday > limit)
  const red = check?.health.quality === "RED"
  const ready = Boolean(check) && !red && !sending && (!check!.neverWrote || consent) && (portions ? amountOk : !allTooMany)

  const send = async () => {
    if (!ready) return
    setSending(true); setProblem("")
    try {
      const res = await fetch(`/api/v1/campaigns/${campaignId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {}) },
        body: JSON.stringify({ perDay: portions ? amount : null, consent }),
      })
      const json = await res.json()
      if (!res.ok) { setProblem(campaignRefusalText(json, t, tc("errorGeneric"))); return }
      const { queued = 0, perDay: daily, days } = json.data ?? {}
      onSent(daily ? w("sentPortions", { count: queued, perDay: daily, days }) : t("queuedRecipients", { count: queued }))
    } catch { setProblem(tc("errorGeneric")) } finally { setSending(false) }
  }

  const choice = (chosen: boolean, disabled = false) => cn(
    "flex w-full gap-3 rounded-lg border p-3 text-left",
    chosen ? "border-primary bg-primary/5" : "border-border",
    disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
  )

  return (
    <Dialog open={Boolean(campaignId)} onOpenChange={(open) => { if (!open && !sending) onClose() }}>
      <DialogHeader><DialogTitle>{w("title")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="space-y-5">
          {!check && !problem && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{w("loading")}</p>}
          {check && <>
            <p className="text-base font-semibold">{w("people", { count: check.people })}</p>
            <Line id="quality" title={w("quality")} state={red ? "bad" : check.health.quality === "YELLOW" ? "warn" : check.health.quality ? "ok" : "unknown"}>
              {w(`quality_${check.health.quality ?? "unknown"}`)}
            </Line>
            <Line id="limit" title={w("limit")} state={check.health.limit === null ? "unknown" : allTooMany ? "warn" : "ok"}>
              {check.health.limit === null ? w("limitUnknown") : limit === null ? w("limitUnlimited") : w("limitKnown", { limit, used: check.usedToday })}
            </Line>
            <Line id="consent" title={w("consent")} state={check.neverWrote ? "warn" : "ok"}>
              {check.neverWrote ? w("consentCold", { count: check.neverWrote }) : w("consentAll")}
              {check.neverWrote > 0 && !red && (
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-foreground">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={consent} onChange={event => setConsent(event.target.checked)} />
                  <span>{w("consentConfirm")}</span>
                </label>
              )}
            </Line>
            {!red && (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">{w("how")}</legend>
                <label className={choice(portions)}>
                  <input type="radio" name="wa-pace" className="mt-1" checked={portions} onChange={() => setPortions(true)} />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block text-sm font-medium">{w("portions")}</span>
                    <span className="block text-sm text-muted-foreground">{w("portionsHint")}</span>
                    {portions && (
                      <span className="block space-y-1 pt-1">
                        <span className="flex flex-wrap items-center gap-2 text-sm">
                          {w("perDay")}
                          <Input aria-label={w("perDay")} aria-invalid={!amountOk} inputMode="numeric" className="h-9 w-28" value={perDay} onChange={event => setPerDay(event.target.value)} />
                          {amountOk && <span data-testid="wa-check-days">{w("days", { days: daysNeeded(check.people, amount, check.usedToday) })}</span>}
                        </span>
                        {!amountOk && <span role="alert" className="block text-sm text-destructive">{w("perDayWrong", { max })}</span>}
                      </span>
                    )}
                  </span>
                </label>
                <label className={choice(!portions, allTooMany)}>
                  <input type="radio" name="wa-pace" className="mt-1" checked={!portions} disabled={allTooMany} onChange={() => setPortions(false)} />
                  <span className="min-w-0 space-y-1">
                    <span className="block text-sm font-medium">{w("all")}</span>
                    <span className="block text-sm text-muted-foreground">{allTooMany ? w("allOver") : w("allHint")}</span>
                  </span>
                </label>
              </fieldset>
            )}
          </>}
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={sending}>{tc("cancel")}</Button>
        {check && !red && (
          <Button onClick={send} disabled={!ready}>
            {sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}{w("send")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}
