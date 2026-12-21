import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { mtmPhotoFieldScopeWhere } from "@/lib/mtm/field-access"
import { notifyAgentOfAssignedTask } from "@/lib/mtm/task-assigned-notify"
import { quickTaskDueDate } from "@/lib/mtm/task-quick-due"
import { AGENT_LANGUAGE_SELECT, agentLanguage } from "@/lib/mtm/agent-language"
import type { PlanogramContext } from "@/lib/mtm/planogram/access"
import { drawnLines, readPhotoFrame, type PhotoFrame } from "@/lib/mtm/planogram/photo-frame"
import { percentOf, placeAt, readMarks, readVersionShelves, scoreOf, type Marks, type ShelfCount, type VersionShelf } from "@/lib/mtm/planogram/shelf"
import { targetMatches, targetStoresWhere, type Store, type Target } from "@/lib/mtm/planogram/stores"
import { planogramLocale, planogramWords } from "@/lib/mtm/planogram/words"

/**
 * The office's look at a visit's photo beside the planogram. What waits is
 * never stored: a store waits while its newest photo is newer than the last
 * look at it — so a photo retaken on the same visit comes back by itself, and
 * a store visited five times waits once.
 */

export const QUEUE_DAYS = 30
const QUEUE_PHOTO_LIMIT = 3000
const VISIT_PHOTO_LIMIT = 24

export const CHECK_REASONS = ["PHOTO_DARK", "SHELF_CUT", "FILL_GAPS"] as const
export type CheckReason = (typeof CHECK_REASONS)[number]
/** With one of these the photo says nothing about the shelf. */
const PHOTO_REASONS: readonly string[] = ["PHOTO_DARK", "SHELF_CUT"]

type PhotoRow = {
  id: string
  /** Taken from «Planoqram» on the phone: of this shelf, not of another one. */
  planogramPhoto: { planogramId: string } | null
  url: string
  createdAt: Date
  visit: { id: string; agentId: string; customer: Store & { name: string; address: string | null }; agent: { id: string; name: string } } | null
}

export type QueueItem = {
  planogramId: string
  planogramName: string
  versionId: string
  customerId: string
  customerName: string
  agentId: string
  agentName: string
  visitId: string
  photoId: string
  photoUrl: string
  photoAt: Date
  /** What the agent said himself, from the shelf: the office starts from it, the week never counts it. */
  agentPercent: number | null
  agentMarks: unknown
}

type LivePlanogram = {
  id: string
  name: string
  targets: Target[]
  versions: { id: string; publishedAt: Date }[]
}

async function livePlanograms(orgId: string, planogramId?: string): Promise<LivePlanogram[]> {
  return prisma.mtmPlanogram.findMany({
    where: { organizationId: orgId, archivedAt: null, publishedNumber: { gt: 0 }, ...(planogramId ? { id: planogramId } : {}) },
    select: {
      id: true,
      name: true,
      targets: { select: { customerId: true, objectType: true, category: true } },
      versions: { orderBy: { number: "desc" }, select: { id: true, publishedAt: true } },
    },
  })
}

/** Photos waiting for a look, the longest waiting first. */
export async function checkQueue(
  ctx: Pick<PlanogramContext, "orgId" | "scope">,
  only: { planogramId?: string; customerId?: string } = {},
  now = new Date(),
): Promise<QueueItem[]> {
  const planograms = await livePlanograms(ctx.orgId, only.planogramId)
  const targets = planograms.flatMap((planogram) => planogram.targets)
  if (!targets.length) return []
  const [photos, seen, reports] = await Promise.all([
    prisma.mtmPhoto.findMany({
      where: {
        AND: [
          {
            organizationId: ctx.orgId,
            createdAt: { gte: new Date(now.getTime() - QUEUE_DAYS * 86_400_000) },
            status: { not: "REJECTED" },
            visit: { is: { deletedAt: null, status: { not: "CANCELLED" }, customer: { AND: [targetStoresWhere(ctx.orgId, targets), only.customerId ? { id: only.customerId } : {}] } } },
          },
          mtmPhotoFieldScopeWhere(ctx.scope),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: QUEUE_PHOTO_LIMIT,
      select: {
        id: true,
        url: true,
        createdAt: true,
        planogramPhoto: { select: { planogramId: true } },
        visit: {
          select: {
            id: true,
            agentId: true,
            customer: { select: { id: true, name: true, address: true, objectType: true, category: true } },
            agent: { select: { id: true, name: true } },
          },
        },
      },
    }) as Promise<PhotoRow[]>,
    prisma.mtmPlanogramCheck.groupBy({
      by: ["planogramId", "customerId"],
      where: { organizationId: ctx.orgId, planogramId: { in: planograms.map((planogram) => planogram.id) } },
      _max: { checkedAt: true },
    }) as unknown as Promise<{ planogramId: string; customerId: string; _max: { checkedAt: Date | null } }[]>,
    prisma.mtmPlanogramReport.findMany({
      where: { organizationId: ctx.orgId, planogramId: { in: planograms.map((planogram) => planogram.id) }, createdAt: { gte: new Date(now.getTime() - QUEUE_DAYS * 86_400_000) } },
      select: { planogramId: true, visitId: true, versionId: true, marks: true, presentFacings: true, expectedFacings: true },
    }) as Promise<{ planogramId: string; visitId: string; versionId: string; marks: unknown; presentFacings: number; expectedFacings: number }[]>,
  ])
  const byStore = new Map<string, (PhotoRow & { visit: NonNullable<PhotoRow["visit"]> })[]>()
  for (const photo of photos) {
    if (!photo.visit) continue
    const rows = byStore.get(photo.visit.customer.id)
    if (rows) rows.push({ ...photo, visit: photo.visit })
    else byStore.set(photo.visit.customer.id, [{ ...photo, visit: photo.visit }])
  }
  const reported = new Map(reports.map((row) => [`${row.planogramId}:${row.visitId}`, row]))
  const lookedAt = new Map(seen.map((row) => [`${row.planogramId}:${row.customerId}`, row._max.checkedAt]))
  const items: QueueItem[] = []
  for (const planogram of planograms) {
    for (const rows of byStore.values()) {
      const { customer } = rows[0].visit
      if (!targetMatches(planogram.targets, customer)) continue
      // A photo of another shelf says nothing of this one. On his latest visit the
      // photo he took of this very shelf speaks before any other taken beside it.
      const ours = rows.filter((row) => !row.planogramPhoto || row.planogramPhoto.planogramId === planogram.id)
      const photo = ours.find((row) => row.planogramPhoto && row.visit.id === ours[0].visit.id) ?? ours[0]
      if (!photo) continue
      const { agent, id: visitId } = photo.visit
      const report = reported.get(`${planogram.id}:${visitId}`) ?? null
      // Against the shelf the agent had before him, else the one told that day — not one published since.
      const version = planogram.versions.find((row) => (report ? row.id === report.versionId : row.publishedAt <= photo.createdAt))
      const looked = lookedAt.get(`${planogram.id}:${customer.id}`)
      if (!version || (looked && looked >= photo.createdAt)) continue
      items.push({
        planogramId: planogram.id, planogramName: planogram.name, versionId: version.id,
        customerId: customer.id, customerName: customer.name, agentId: agent.id, agentName: agent.name,
        visitId, photoId: photo.id, photoUrl: photo.url, photoAt: photo.createdAt,
        agentPercent: report ? percentOf(report.presentFacings, report.expectedFacings) : null, agentMarks: report?.marks ?? null,
      })
    }
  }
  return items.sort((a, b) => a.photoAt.getTime() - b.photoAt.getTime() || a.planogramName.localeCompare(b.planogramName))
}

/** One waiting store with everything the screen draws, or null when it no longer waits. */
export async function checkItem(ctx: Pick<PlanogramContext, "orgId" | "scope">, planogramId: string, customerId: string, now = new Date()) {
  const [item] = await checkQueue(ctx, { planogramId, customerId }, now)
  if (!item) return null
  const [version, photos, framed, last] = await Promise.all([
    prisma.mtmPlanogramVersion.findFirst({
      where: { id: item.versionId, organizationId: ctx.orgId },
      select: { id: true, number: true, name: true, widthMm: true, shelves: true },
    }),
    prisma.mtmPhoto.findMany({
      where: { organizationId: ctx.orgId, visitId: item.visitId, status: { not: "REJECTED" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: VISIT_PHOTO_LIMIT,
      select: { id: true, url: true, createdAt: true, planogramPhoto: { select: { planogramId: true, stage: true } } },
    }) as Promise<{ id: string; url: string; createdAt: Date; planogramPhoto: { planogramId: string; stage: string } | null }[]>,
    prisma.mtmPlanogramCheck.findMany({
      where: { organizationId: ctx.orgId, planogramId, versionId: item.versionId, frame: { not: Prisma.DbNull } },
      orderBy: { checkedAt: "desc" },
      take: 20,
      select: { customerId: true, frame: true },
    }) as Promise<{ customerId: string; frame: unknown }[]>,
    prisma.mtmPlanogramCheck.findFirst({
      where: { organizationId: ctx.orgId, planogramId, customerId, scored: true },
      orderBy: { checkedAt: "desc" },
      select: { presentFacings: true, expectedFacings: true, checkedAt: true },
    }),
  ])
  if (!version) return null
  const shelves = readVersionShelves(version.shelves)
  // The rack's shelves do not move between visits: the lines somebody set for this store are reused.
  const known = framed.find((row) => row.customerId === customerId) ?? framed[0]
  const lines = (known && readPhotoFrame(known.frame, shelves.length)?.lines) ?? drawnLines(shelves)
  return {
    ...item,
    agentMarks: item.agentMarks === null ? null : readMarks(item.agentMarks, shelves),
    version: { id: version.id, number: version.number, name: version.name, widthMm: version.widthMm, shelves },
    // Photos of another shelf stay with that shelf's own check.
    photos: photos.filter((photo) => !photo.planogramPhoto || photo.planogramPhoto.planogramId === planogramId)
      .map(({ planogramPhoto, ...photo }) => ({ ...photo, stage: planogramPhoto?.stage ?? null })),
    lines,
    previous: last ? { percent: percentOf(last.presentFacings, last.expectedFacings), at: last.checkedAt } : null,
  }
}

export type CheckInput = {
  requestKey: string
  planogramId: string
  customerId: string
  versionId: string
  visitId: string
  /** The newest photo the screen knew of: one that came since has not been looked at. */
  newestPhotoId: string
  /** The photo the marks were made on. */
  photoId: string
  marks: unknown
  frame: unknown
  /** Counted on the photo by whoever looked; null — nobody counted. */
  share: ShelfCount | null
  action: "ACCEPT" | "FIX" | "SKIP"
  reasons: CheckReason[]
  note: string | null
}

export type CheckResult =
  | { ok: true; id: string; percent: number; taskId: string | null; repeated: boolean }
  | { ok: false; code: "NOT_WAITING" | "MARKS_INVALID" | "FRAME_INVALID" | "PHOTO_INVALID" | "NOTHING_TO_FIX" }

function taskLines(shelves: VersionShelf[], marks: Marks, words: ReturnType<typeof planogramWords>): string[] {
  return Object.entries(marks).map(([key, mark]) => {
    const place = placeAt(shelves, key)!
    if (mark.type === "FEW") return words.few(place.name, mark.present, place.facings)
    return mark.type === "MISSING" ? words.missing(place.name) : words.other(place.name)
  })
}

export async function saveCheck(ctx: PlanogramContext, input: CheckInput, now = new Date()): Promise<CheckResult> {
  const { orgId, auth } = ctx
  const replay = await prisma.mtmPlanogramCheck.findFirst({
    where: { organizationId: orgId, requestKey: input.requestKey },
    select: { id: true, presentFacings: true, expectedFacings: true, taskId: true },
  })
  if (replay) return { ok: true, id: replay.id, percent: percentOf(replay.presentFacings, replay.expectedFacings), taskId: replay.taskId, repeated: true }

  const item = await checkItem(ctx, input.planogramId, input.customerId, now)
  if (!item || item.visitId !== input.visitId || item.version.id !== input.versionId || item.photoId !== input.newestPhotoId) return { ok: false, code: "NOT_WAITING" }
  if (!item.photos.some((photo) => photo.id === input.photoId)) return { ok: false, code: "PHOTO_INVALID" }
  const { shelves } = item.version
  const marks = readMarks(input.marks, shelves)
  if (!marks) return { ok: false, code: "MARKS_INVALID" }
  const frame: PhotoFrame | null = input.frame == null ? null : readPhotoFrame(input.frame, shelves.length)
  if (input.frame != null && !frame) return { ok: false, code: "FRAME_INVALID" }

  const fix = input.action === "FIX"
  const photoUnusable = fix && input.reasons.some((reason) => PHOTO_REASONS.includes(reason))
  const note = input.note?.trim() || null
  if (fix && !note && !input.reasons.length && !Object.keys(marks).length) return { ok: false, code: "NOTHING_TO_FIX" }
  const score = scoreOf(shelves, marks)
  // A photo nobody can read has no share to count either.
  const share = input.action === "SKIP" || photoUnusable ? null : input.share
  const agent = await prisma.mtmAgent.findFirst({
    where: { id: item.agentId, organizationId: orgId },
    select: { id: true, ...AGENT_LANGUAGE_SELECT },
  })
  const words = planogramWords(planogramLocale(agentLanguage(agent)))
  const visit = await prisma.mtmVisit.findFirst({ where: { id: item.visitId, organizationId: orgId }, select: { status: true } })
  // Still in the store: today, while the shelf is in front of him.
  const dueDate = fix ? quickTaskDueDate(visit?.status === "CHECKED_IN" ? "today" : "tomorrow", now, ctx.timezone) : null
  const title = (photoUnusable ? words.photoTitle(item.customerName) : words.fixTitle(item.customerName)).slice(0, 200)

  let saved: { id: string; taskId: string | null }
  try {
    saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      let taskId: string | null = null
      if (fix) {
        const task = await tx.mtmTask.create({
          data: {
            organizationId: orgId, agentId: item.agentId, customerId: item.customerId, visitId: item.visitId, title, priority: "MEDIUM", dueDate,
            description: [item.version.name, note, ...(photoUnusable ? [] : taskLines(shelves, marks, words))].filter(Boolean).join("\n").slice(0, 2000),
            sourceKey: `planogram-check:${input.requestKey}`,
          },
          select: { id: true },
        })
        await tx.mtmTaskEvent.create({
          data: {
            organizationId: orgId, taskId: task.id, agentId: item.agentId, type: "CREATED", occurredAt: now, toStatus: "PENDING",
            evidence: { kind: "MTM_TASK_CREATED", actorUserId: auth.userId, actorName: auth.name, channel: "planogram" },
          },
        })
        taskId = task.id
      }
      const check = await tx.mtmPlanogramCheck.create({
        data: {
          organizationId: orgId, planogramId: item.planogramId, versionId: item.version.id, customerId: item.customerId, visitId: item.visitId, agentId: item.agentId,
          photoId: input.photoId, ...(frame ? { frame: frame as unknown as Prisma.InputJsonValue } : {}), marks: marks as unknown as Prisma.InputJsonValue,
          expectedFacings: score.expected, presentFacings: score.present,
          rivalFacings: share?.rival ?? null, extraOwnFacings: share?.extraOwn ?? null,
          status: input.action === "ACCEPT" ? "ACCEPTED" : fix ? "FIX_REQUESTED" : "SKIPPED",
          scored: input.action === "SKIP" ? false : !photoUnusable,
          reasons: fix ? input.reasons : [], note: fix ? note : null, taskId, requestKey: input.requestKey,
          checkedByUserId: auth.userId || null, checkedByName: auth.name || null, checkedAt: now,
        },
        select: { id: true, taskId: true },
      })
      // The same look answers the photo's own «waiting for review».
      if (input.action === "ACCEPT") {
        await tx.mtmPhoto.updateMany({
          where: { id: input.photoId, organizationId: orgId, status: "PENDING" },
          data: { status: "APPROVED", reviewedAt: now, reviewedBy: auth.userId || ctx.actor.agentId },
        })
      }
      return check
    })
  } catch (error) {
    // Two presses at once: the other one wrote this check.
    if ((error as { code?: string })?.code !== "P2002") throw error
    return saveCheck(ctx, input, now)
  }

  if (saved.taskId) {
    await notifyAgentOfAssignedTask({
      organizationId: orgId, taskId: saved.taskId, agentId: item.agentId, taskTitle: title, dueDate, timezone: ctx.timezone,
      giverAgentId: ctx.actor.agentId, giverName: auth.name || null, now,
    }).catch((error) => console.warn("[MTM/planograms] agent notice failed", error))
  }
  return { ok: true, id: saved.id, percent: score.percent, taskId: saved.taskId, repeated: false }
}
