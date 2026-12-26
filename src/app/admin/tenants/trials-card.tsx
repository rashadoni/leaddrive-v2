"use client"

import { ProductLineBadge } from "@/components/admin/product-line-badge"
import Link from "next/link"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { OwnerTrialRow } from "@/lib/trial/owner-trials"
import { trialRowState, type TrialRowState } from "@/lib/trial/owner-row-state"

const PLANS = ["starter", "professional", "enterprise"] as const
const PLAN_NAME: Record<string, string> = { starter: "Starter", professional: "Professional", enterprise: "Enterprise" }
const STATE_BADGE: Record<TrialRowState, "default" | "secondary" | "destructive" | "outline"> = {
  asked: "default", over: "destructive", new: "secondary", quiet: "outline", active: "secondary",
}

/**
 * The trials companies registered for themselves (src/lib/trial): one row each — which day it is,
 * what the company has done, what it asks for — and the two things the owner can do about it.
 */
export function TrialsCard({ rows, now }: { rows: OwnerTrialRow[]; now: number }) {
  const t = useTranslations("admin.trials")
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)

  async function act(id: string, body: { action: "extend" } | { action: "plan"; plan: string }) {
    setBusy(id)
    setProblem(null)
    try {
      const response = await fetch(`/api/v1/admin/trials/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error("refused")
      setChoosing(null)
      router.refresh()
    } catch {
      setProblem({ id, text: t("failed") })
    } finally {
      setBusy(null)
    }
  }

  if (rows.length === 0) return null
  return (
    <Card className="overflow-hidden" data-testid="trials-card">
      <div className="border-b px-4 py-3">
        <h2 className="text-base font-semibold">{t("title", { count: rows.length })}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ul className="divide-y">
        {rows.map((row) => {
          const { state, quietDays } = trialRowState(row, now)
          const share = Math.min(100, Math.max(3, Math.round((row.day / Math.max(1, row.of)) * 100)))
          const said = state === "asked" ? t("said.asked", { plan: PLAN_NAME[row.asked ?? ""] ?? row.asked ?? "" })
            : state === "over" ? (row.leaving ? t("said.leaving") : t("said.over"))
            : state === "new" ? t("said.new")
            : state === "quiet" ? t("said.quiet", { count: quietDays ?? 0 })
            : row.employees > 0 && row.leads + row.deals === 0 ? t("said.activeStaff", { count: row.employees })
            : t("said.active", { leads: row.leads, deals: row.deals })
          return (
            <li key={row.id} className="grid items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto]" data-testid="trial-row" data-state={state}>
              <div className="min-w-0">
                <span className="flex min-w-0 items-center gap-2"><Link href={`/admin/tenants/${row.id}`} className="block min-w-0 truncate font-medium hover:text-primary hover:underline">{row.name}</Link><ProductLineBadge line={row.line} /></span>
                {(row.person || row.phone) && (
                  <span className="block truncate text-xs text-muted-foreground">{[row.person, row.phone].filter(Boolean).join(" · ")}</span>
                )}
              </div>
              <div className="min-w-0">
                <span className="text-xs text-muted-foreground">{t("day", { day: row.day, of: row.of })}</span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className={`block h-full rounded-full ${row.ended ? "bg-destructive" : "bg-primary"}`} style={{ width: `${share}%` }} />
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <Badge variant={STATE_BADGE[state]} className="text-xs">{t(`state.${state}`)}</Badge>
                <span className="text-muted-foreground">{said}</span>
                {row.extended && state !== "over" && <span className="text-xs text-muted-foreground">· {t("extended")}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-2 md:justify-end">
                {choosing === row.id ? (
                  <>
                    {PLANS.map((plan) => (
                      <Button key={plan} size="sm" variant={plan === (row.asked ?? "professional") ? "default" : "outline"} disabled={busy === row.id} onClick={() => void act(row.id, { action: "plan", plan })} data-testid={`trial-plan-${plan}`}>
                        {PLAN_NAME[plan]}
                      </Button>
                    ))}
                    <Button size="sm" variant="ghost" disabled={busy === row.id} onClick={() => setChoosing(null)}>{t("cancel")}</Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => void act(row.id, { action: "extend" })} data-testid="trial-extend">{t("extend")}</Button>
                    <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => { setChoosing(row.id); setProblem(null) }} data-testid="trial-to-plan">{t("toPlan")}</Button>
                  </>
                )}
                {problem?.id === row.id && <span role="alert" className="basis-full text-xs text-destructive md:text-right">{problem.text}</span>}
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
