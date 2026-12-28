"use client"

import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Crown, Plus, UserMinus, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"

type Assignment = { id: string; role: string; agent: { id: string; name: string } }
type Card = { id: string; name: string; role: string; status: string }

/**
 * «Agentlər» on a doctor's card (owner 2026-12-28): the manager sees at once
 * which agents the doctor belongs to, and attaches, detaches or makes one the
 * main agent here — before, only the bulk dialog of the list could do it.
 *
 * Each press is one call of the routes the list uses: attaching is the PUT of
 * field-assignments beside whoever the doctor has (`keepOthers`), detaching
 * ends the assignment today (PATCH), the main agent is the PUT with PRIMARY —
 * which ends the former main agent's assignment, so he is attached again
 * beside. Every press can be taken back from the toast.
 */
export function ContactAgentsBlock({
  contactId,
  assignments,
  asOf,
  canManage,
  onChanged,
}: {
  contactId: string
  assignments: Assignment[]
  /** Today in the company's time zone, as the card's server read it. */
  asOf: string
  canManage: boolean
  onChanged: () => Promise<void> | void
}) {
  const t = useTranslations("mtmContactAgents")
  const [cards, setCards] = useState<Card[]>([])
  const [picked, setPicked] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!canManage) return
    let alive = true
    void fetch("/api/v1/mtm/agents?status=ACTIVE&limit=200", { headers: { Accept: "application/json" } })
      .then((response) => response.json())
      .then((body) => {
        if (alive && Array.isArray(body?.data?.agents)) setCards(body.data.agents as Card[])
      })
      .catch(() => {})
    return () => { alive = false }
  }, [canManage])

  const sorted = useMemo(
    () => [...assignments].sort((a, b) => Number(b.role === "PRIMARY") - Number(a.role === "PRIMARY") || a.agent.name.localeCompare(b.agent.name, "az")),
    [assignments],
  )
  const attached = new Set(assignments.map((row) => row.agent.id))
  const free = cards
    .filter((card) => card.status === "ACTIVE" && card.role !== "EMPLOYEE" && !attached.has(card.id))
    .sort((a, b) => a.name.localeCompare(b.name, "az"))

  const refusal = async (response: Response) => {
    const body = await response.json().catch(() => null)
    const code = typeof body?.code === "string" ? body.code : ""
    return t.has(`refusals.${code}`) ? t(`refusals.${code}`) : t("failed")
  }
  const attach = async (agentId: string, role?: "PRIMARY") => {
    const response = await fetch("/api/v1/mtm/field-assignments", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(role
        ? { subjectType: "CONTACT", subjectId: contactId, agentId, role, reason: t("reasonCard") }
        : { subjectType: "CONTACT", subjectId: contactId, agentId, keepOthers: true, reason: t("reasonCard") }),
    })
    if (!response.ok) throw new Error(await refusal(response))
    const body = await response.json().catch(() => null)
    return (body?.data?.id ?? null) as string | null
  }
  const detach = async (assignmentId: string) => {
    const response = await fetch(`/api/v1/mtm/field-assignments/${assignmentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ effectiveTo: asOf, reason: t("reasonCard") }),
    })
    if (!response.ok) throw new Error(await refusal(response))
  }

  const run = async (work: () => Promise<void>, done: string, undo?: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
      await onChanged()
      toast.success(done, undo ? {
        action: {
          label: t("undo"),
          onClick: () => void run(undo, t("undone")),
        },
      } : undefined)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"))
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  const add = (card: Card) => {
    let made: string | null = null
    return run(async () => {
      made = await attach(card.id)
      setPicked("")
    }, t("added", { name: card.name }), async () => {
      if (made) await detach(made)
    })
  }
  const remove = (row: Assignment) => run(
    () => detach(row.id),
    t("removed", { name: row.agent.name }),
    async () => { await attach(row.agent.id, row.role === "PRIMARY" ? "PRIMARY" : undefined) },
  )
  const makeMain = (row: Assignment) => {
    const former = sorted.find((item) => item.role === "PRIMARY" && item.id !== row.id) ?? null
    return run(async () => {
      await attach(row.agent.id, "PRIMARY")
      // The PUT ends the former main agent's assignment; he stays the doctor's agent beside the new one.
      if (former) await attach(former.agent.id)
    }, t("madeMain", { name: row.agent.name }), former ? async () => {
      await attach(former.agent.id, "PRIMARY")
      await attach(row.agent.id)
    } : undefined)
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-4" data-testid="mtm-contact-agents">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <span className="text-xs text-muted-foreground">{t("count", { count: assignments.length })}</span>
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">{canManage ? t("descriptionManage") : t("description")}</p>

      <div className="mt-3 grid gap-2">
        {sorted.length === 0 ? (
          <p className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200">{t("none")}</p>
        ) : null}
        {sorted.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-2.5" data-testid={`mtm-contact-agent-${row.agent.id}`}>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-muted"><UserRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <b className="block truncate text-sm font-semibold">{row.agent.name}</b>
              <span className="text-xs text-muted-foreground">{row.role === "PRIMARY" ? t("main") : t("beside")}</span>
            </span>
            {canManage ? (
              <span className="flex flex-wrap gap-1.5">
                {row.role !== "PRIMARY" ? (
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void makeMain(row)}><Crown className="mr-1 h-3.5 w-3.5" />{t("makeMain")}</Button>
                ) : null}
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void remove(row)} data-testid="mtm-contact-agent-remove"><UserMinus className="mr-1 h-3.5 w-3.5" />{t("remove")}</Button>
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {canManage ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={picked}
            onChange={(event) => setPicked(event.target.value)}
            aria-label={t("pick")}
            data-testid="mtm-contact-agent-pick"
            className="h-10 min-w-[14rem] flex-1 rounded-xl border border-border bg-card px-3 text-sm"
          >
            <option value="">{t("pick")}</option>
            {free.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
          </select>
          <Button
            type="button"
            disabled={busy || !picked}
            data-testid="mtm-contact-agent-add"
            onClick={() => {
              const card = free.find((item) => item.id === picked)
              if (card) void add(card)
            }}
          >
            <Plus className="mr-1 h-4 w-4" />{t("add")}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
