"use client"

import { HintValue } from "@/components/hint"
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Lock, X } from "lucide-react"
import { useAgentSections } from "@/hooks/use-agent-sections"
import { cn } from "@/lib/utils"
import {
  AGENT_PERMISSION_GROUPS,
  AGENT_PERMISSION_ROWS,
  AGENT_SWITCH_ROWS,
  agentCardFlagCount,
  agentCardGrants,
  type AgentCardFlag,
  type AgentPermissionRow,
  type AgentPermissionSettingKey,
  type AgentPermissionSettings,
} from "@/lib/mtm/agent-permissions"
import type { AccessCard } from "@/lib/mtm/access-roster"

/** The switches, and whether Attendance is on at all: its rows are rules, shown only then. */
type MatrixSettings = Partial<AgentPermissionSettings> & { attendanceEnabled?: boolean }

/**
 * "What an agent may do": every function of a field agent in one list (owner,
 * 2026-10-04: "a role matrix — what the agent can do and what not, for all
 * functions").
 *
 * A switch is a tenant MTM setting the API already checks where it refuses the
 * agent, so flipping it here changes what the server does — and the row
 * re-reads the settings afterwards, so it shows what the server now holds, not
 * what the click hoped for. A row without a switch states a rule of the system
 * in words; nothing can be stored for it.
 */
export function MtmAgentPermissionMatrix({
  cards,
  onCardsChanged,
}: {
  cards: readonly AccessCard[]
  /** Re-read the employee cards after a per-agent grant was written here. */
  onCardsChanged?: () => Promise<void> | void
}) {
  const t = useTranslations("mtmAccess")
  const sections = useAgentSections()
  // A row about a section the company does not have says nothing about its agents.
  const shown = (row: AgentPermissionRow) => row.kind !== "perAgent"
    || (row.cardFlag === "canUsePlanograms" ? sections.planograms : row.cardFlag === "canTakeOrders" ? sections.orders : true)
  const [settings, setSettings] = useState<MatrixSettings | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<AgentPermissionSettingKey | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [cardBusy, setCardBusy] = useState<string | null>(null)
  const [cardErrors, setCardErrors] = useState<Partial<Record<AgentCardFlag, string>>>({})

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/mtm/settings", { headers: { Accept: "application/json" } })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.data || typeof body.data !== "object" || Array.isArray(body.data)) throw new Error("settings")
    setSettings(body.data as MatrixSettings)
  }, [])

  useEffect(() => {
    let cancelled = false
    load().catch(() => { if (!cancelled) setLoadFailed(true) })
    return () => { cancelled = true }
  }, [load])

  const toggle = async (setting: AgentPermissionSettingKey, next: boolean) => {
    setBusy(setting)
    setErrors((current) => ({ ...current, [setting]: "" }))
    try {
      const response = await fetch("/api/v1/mtm/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [setting]: next }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(t("saveFailed", { reason: typeof body?.error === "string" ? body.error : String(response.status) }))
      }
      // The API drops an administrator-only key from anyone else and says so.
      if (Array.isArray(body?.data?.ignoredKeys) && body.data.ignoredKeys.includes(setting)) {
        throw new Error(t("matrixNotSaved"))
      }
    } catch (error) {
      setErrors((current) => ({ ...current, [setting]: error instanceof Error ? error.message : String(error) }))
    }
    // Re-read either way: after a refusal the switch must show what is true.
    await load().catch(() => undefined)
    setBusy(null)
  }

  // A grant that lives on the employee card is given in the row that names it.
  // It used to be a count and a link to another page — and, for publishing, an
  // organization switch on top; the owner said settings must not hide and must
  // not be doubled (2026-10-06). One tick is the whole rule. The write is the
  // card's own audited update; the row re-reads the cards afterwards and shows
  // what the server now holds.
  const grant = async (cardId: string, flag: AgentCardFlag, next: boolean) => {
    setCardBusy(cardId)
    setCardErrors((current) => ({ ...current, [flag]: "" }))
    try {
      const response = await fetch(`/api/v1/mtm/agents/${cardId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [flag]: next }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(t("saveFailed", { reason: typeof body?.error === "string" ? body.error : String(response.status) }))
      }
    } catch (error) {
      setCardErrors((current) => ({ ...current, [flag]: error instanceof Error ? error.message : String(error) }))
    }
    try { await onCardsChanged?.() } catch { /* the boxes keep showing the last read */ }
    setCardBusy(null)
  }

  const title = (id: string) => t(`perm_${id}` as never)

  return (
    <section className="space-y-3" aria-labelledby="mtm-agent-matrix-title" data-testid="mtm-agent-permission-matrix">
      <div>
        {/* The tab above already says it; the heading stays for screen readers. */}
        <h2 id="mtm-agent-matrix-title" className="sr-only">{t("matrixTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("matrixDescription")}</p>
      </div>

      {loadFailed ? (
        <p className="text-sm text-red-500">{t("matrixLoadFailed")}</p>
      ) : !settings ? (
        <div className="flex min-h-[12vh] items-center justify-center" aria-busy="true">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none" aria-hidden="true" />
        </div>
      ) : (
        // Groups side by side, rows one line each: 5.5 screens became 2.4
        // (owner 2026-10-31). What a row means is under the cursor on its name.
        <div className="grid gap-4 lg:grid-cols-2">
          {AGENT_PERMISSION_GROUPS.map((group) => (
            <div key={group} className="rounded-xl border border-border bg-card">
              <h3 className="border-b border-border px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t(`permGroup_${group}` as never)}
              </h3>
              <ul className="divide-y divide-border">
                {AGENT_PERMISSION_ROWS.filter((row) => row.group === group && shown(row) && (!["attendanceRequests", "attendanceWorkday", "attendanceLocation", "attendanceInstallation", "attendanceBranchQr"].includes(row.id) || settings.attendanceEnabled === true)).map((row) => (
                  <MatrixRow
                    key={row.id}
                    row={row}
                    settings={settings}
                    cards={cards}
                    busy={busy !== null}
                    error={row.kind === "switch" ? errors[row.setting] ?? "" : ""}
                    title={title}
                    onToggle={toggle}
                    cardBusy={cardBusy !== null}
                    cardError={row.kind === "perAgent" ? cardErrors[row.cardFlag] ?? "" : ""}
                    onGrant={grant}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function MatrixRow({
  row, settings, cards, busy, error, title, onToggle, cardBusy, cardError, onGrant,
}: {
  row: AgentPermissionRow
  settings: Partial<AgentPermissionSettings>
  cards: readonly AccessCard[]
  busy: boolean
  error: string
  title: (id: string) => string
  onToggle: (setting: AgentPermissionSettingKey, next: boolean) => void
  cardBusy: boolean
  cardError: string
  onGrant: (cardId: string, flag: AgentCardFlag, next: boolean) => void
}) {
  const t = useTranslations("mtmAccess")
  const name = title(row.id)
  const explanation = [
    t(`perm_${row.id}_hint` as never),
    row.kind === "switch" ? t(`surface_${row.surfaces.join("_")}` as never) : "",
  ].filter(Boolean).join(" ")
  // A switch that depends on another shows "may not" and cannot be pressed
  // while the other is off; its own stored value comes back with it.
  const requiredRow = row.kind === "switch" && row.requires
    ? AGENT_SWITCH_ROWS.find((candidate) => candidate.setting === row.requires)
    : undefined
  const blocked = row.kind === "switch" && row.requires !== undefined && settings[row.requires] !== true
  const on = row.kind === "switch" && settings[row.setting] === true && !blocked
  const cardFlag = row.kind === "perAgent" ? row.cardFlag : undefined
  const count = cardFlag ? agentCardFlagCount(cards, cardFlag) : null
  // The same people the count is about: active agents, by name.
  const agents = cardFlag ? cards.filter((card) => card.role === "AGENT" && card.status === "ACTIVE") : []
  const granted = (card: AccessCard) => cardFlag !== undefined && agentCardGrants(card, cardFlag)

  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2"
      data-testid={`mtm-agent-permission-${row.id}`}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium"><HintValue text={explanation}>{name}</HintValue></p>
        {/* Read aloud; on screen it is the hint on the name. */}
        <span className="sr-only">{explanation}</span>
        {blocked && requiredRow && (
          <p className="mt-0.5 text-xs text-muted-foreground">{t("requiresHint", { name: title(requiredRow.id) })}</p>
        )}
        {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
        {cardFlag && agents.length > 0 && (
          <fieldset className="mt-2" data-testid={`mtm-agent-permission-${row.id}-agents`}>
            <legend className="text-xs font-medium">{t("perAgentPick")}</legend>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
              {agents.map((card) => (
                <label key={card.id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-input"
                    checked={granted(card)}
                    disabled={cardBusy}
                    onChange={(event) => onGrant(card.id, cardFlag, event.target.checked)}
                  />
                  {card.name}
                </label>
              ))}
            </div>
            {cardError && <p className="mt-1 text-xs text-red-500">{cardError}</p>}
          </fieldset>
        )}
      </div>

      <div className="min-w-0">
        {row.kind === "switch" ? (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={name}
            disabled={busy || blocked}
            onClick={() => onToggle(row.setting, !on)}
            className="inline-flex min-h-9 items-center gap-3 rounded-lg text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              aria-hidden="true"
              className={cn("relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors", on ? "bg-primary" : "bg-muted")}
            >
              <span className={cn("inline-block h-5 w-5 rounded-full bg-white transition-transform", on ? "translate-x-6" : "translate-x-1")} />
            </span>
            <span className={on ? "text-foreground" : "text-muted-foreground"}>{on ? t("stateCan") : t("stateCannot")}</span>
          </button>
        ) : row.kind === "perAgent" ? (
          <>
            <p className="text-sm font-medium">
              {count && count.total > 0 ? <HintValue text={t("hint.perAgentCount")}>{t("perAgentCount", count)}</HintValue> : t("perAgentNoAgents")}
            </p>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <p
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                row.kind === "always"
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
              )}
            >
              {row.kind === "always"
                ? <Check className="h-3.5 w-3.5" aria-hidden="true" />
                : <X className="h-3.5 w-3.5" aria-hidden="true" />}
              {t(row.kind === "always" ? "stateAlways" : "stateNever")}
            </p>
            <HintValue text={t("fixedRule")} className="text-muted-foreground">
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span className="sr-only">{t("fixedRule")}</span>
            </HintValue>
          </div>
        )}
      </div>
    </li>
  )
}
