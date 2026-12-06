/**
 * The two scheduled attribution jobs (scripts/install-resilience-crons.sh):
 *
 * - **drain**, every five minutes (/api/cron/attribution-drain): gives an
 *   organization that runs campaigns its default model (default-model.ts),
 *   then recomputes the active models marked dirty — the new default model,
 *   and every model of an org whose deal entered or left a won stage
 *   (update-deal.ts sets `recomputeRequestedAt`). A won deal is in «Результаты»
 *   within about five minutes.
 * - **sweep**, nightly (/api/cron/attribution-recompute): recomputes every
 *   active model, the backstop for what marks nothing — a deal created already
 *   won, a touch recorded after the fact, an open deal's changed probability.
 *
 * Both run under one lease, ATTRIBUTION_JOB_LEASE: the sweep and a drain would
 * otherwise write the same model's influences at once, and the one that finds
 * the lease taken skips its tick (the next drain takes the dirty marks the
 * sweep left). Callers run under the RLS bypass.
 */
import { prisma } from "@/lib/prisma"
import { recomputeModel, type RecomputeModel } from "./recompute-worker"
import { ensureDefaultAttributionModels } from "./default-model"

export const ATTRIBUTION_JOB_LEASE = "attribution-recompute"

/**
 * A drain takes the oldest dirty models first, capped so a mass reopen cannot
 * keep one tick running for ever — the rest drain on the next tick (FIFO).
 */
const DRAIN_BATCH = 50

type ModelError = { organizationId: string; modelId?: string; error: string }

export type AttributionRunSummary = {
  defaultModelsCreated: number
  modelsRun: number
  succeeded: number
  failed: number
  errors: ModelError[]
}

async function recomputeEach(models: RecomputeModel[], after?: (model: RecomputeModel) => Promise<void>) {
  let modelsRun = 0
  let succeeded = 0
  let failed = 0
  const errors: ModelError[] = []
  for (const model of models) {
    try {
      const result = await recomputeModel(model.organizationId, model, { triggerSource: "cron" })
      modelsRun++
      if (result.status === "succeeded") succeeded++
      else {
        failed++
        errors.push({ organizationId: model.organizationId, modelId: model.id, error: result.errorMessage ?? "failed" })
      }
    } catch (e) {
      failed++
      errors.push({ organizationId: model.organizationId, modelId: model.id, error: e instanceof Error ? e.message : String(e) })
    }
    if (after) await after(model)
  }
  return { modelsRun, succeeded, failed, errors }
}

export async function runAttributionDrain(): Promise<AttributionRunSummary> {
  const { created } = await ensureDefaultAttributionModels()

  const dirty = (await prisma.attributionModel.findMany({
    where: { status: "active", recomputeRequestedAt: { not: null } },
    orderBy: { recomputeRequestedAt: "asc" },
    take: DRAIN_BATCH,
    select: { id: true, organizationId: true, modelType: true, config: true, recomputeRequestedAt: true },
  })) as (RecomputeModel & { recomputeRequestedAt: Date | null })[]
  const requestedAt = new Map(dirty.map((model) => [model.id, model.recomputeRequestedAt]))

  const result = await recomputeEach(dirty, async (model) => {
    // Compare-and-clear: only clear the mark if no NEWER request arrived while
    // the model was recomputed (a deal won meanwhile bumps it, the WHERE does
    // not match, and the model stays dirty for the next drain). A failed
    // recompute clears it too — the nightly sweep retries — so one broken
    // model cannot hold the head of the queue every five minutes.
    await prisma.attributionModel
      .updateMany({
        where: { id: model.id, recomputeRequestedAt: requestedAt.get(model.id) },
        data: { recomputeRequestedAt: null },
      })
      .catch(() => {
        /* leave the mark set; the next drain retries */
      })
  })
  return { defaultModelsCreated: created.length, ...result }
}

export async function runAttributionSweep(): Promise<AttributionRunSummary & { orgs: number }> {
  const { created } = await ensureDefaultAttributionModels()
  const orgs = (await prisma.organization.findMany({ where: { isActive: true }, select: { id: true } })) as { id: string }[]

  const total = { modelsRun: 0, succeeded: 0, failed: 0, errors: [] as ModelError[] }
  for (const org of orgs) {
    try {
      const models = (await prisma.attributionModel.findMany({
        where: { organizationId: org.id, status: "active" },
        select: { id: true, organizationId: true, modelType: true, config: true },
      })) as RecomputeModel[]
      const result = await recomputeEach(models)
      total.modelsRun += result.modelsRun
      total.succeeded += result.succeeded
      total.failed += result.failed
      total.errors.push(...result.errors)
    } catch (e) {
      total.errors.push({ organizationId: org.id, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { orgs: orgs.length, defaultModelsCreated: created.length, ...total }
}
