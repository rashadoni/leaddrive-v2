import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readTrialState, settingsWithTrial, type TrialState } from "./trial"

/**
 * The one writer of a company's trial (`organizations.settings.trial`, see ./trial.ts).
 *
 * The settings are one JSON that a dozen routes save whole, so a trial is changed by
 * compare-and-set on the row's `updatedAt`: read, decide, write only if nobody saved in between,
 * and read again otherwise. Runs in the caller's scope — the company's own (asking for a plan) or
 * the bypass (the platform's administrator, the hourly upkeep).
 */

const ATTEMPTS = 4

type Row = { settings: unknown; updatedAt: Date }

export type TrialChangeResult =
  | { kind: "not_found" }
  /** `decide` returned «leave it»: nothing was written. */
  | { kind: "kept"; state: TrialState | null }
  | { kind: "changed"; state: TrialState | null }
  | { kind: "busy" }

/**
 * `decide` sees the trial as it is now and answers the trial it should become — `null` for «on no
 * trial any more», `undefined` for «leave it». `also` is written to the row with it.
 */
export async function changeTrial(
  organizationId: string,
  decide: (state: TrialState | null) => TrialState | null | undefined,
  also: Record<string, unknown> = {},
): Promise<TrialChangeResult> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const row: Row | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true, updatedAt: true } })
    if (!row) return { kind: "not_found" }
    const state = readTrialState(row.settings)
    const next = decide(state)
    if (next === undefined) return { kind: "kept", state }
    const saved = await prisma.organization.updateMany({
      where: { id: organizationId, updatedAt: row.updatedAt },
      data: { ...also, settings: settingsWithTrial(row.settings, next) as Prisma.InputJsonValue },
    })
    if (saved.count) return { kind: "changed", state: next }
  }
  return { kind: "busy" }
}
