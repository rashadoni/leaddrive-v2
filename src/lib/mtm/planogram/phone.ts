import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { rackPicture } from "@/lib/mtm/planogram/pdf"
import { RACK, placeKey, rackLayout, readMarks, readVersionShelves, scoreOf, versionSizes } from "@/lib/mtm/planogram/shelf"
import { shelfImages } from "@/lib/mtm/planogram/publish"
import { tooLate } from "@/lib/mtm/planogram/visit-photo"
import { agentSeesPlanograms, agentStores, planogramsOn, targetMatches, type Target } from "@/lib/mtm/planogram/stores"

/**
 * «Planoqram» inside a visit of the field app (owner, 2026-12-13): the shelves
 * of the store the agent is in, as one picture each with what stands where; the
 * photos he takes of them; and what he himself marked as not there. The store
 * ties a planogram to a visit — the department or brand only names the shelf.
 *
 * The whole list comes at once, with the stores each shelf is for: the phone
 * keeps it, so the button works in a shop with no coverage.
 */

export async function phonePlanograms(orgId: string, agentId: string, now = new Date()) {
  if (!(await agentSeesPlanograms(orgId, agentId))) return []
  const [planograms, stores] = await Promise.all([
    prisma.mtmPlanogram.findMany({
      where: { organizationId: orgId, archivedAt: null, publishedNumber: { gt: 0 } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        section: true,
        targets: { select: { customerId: true, objectType: true, category: true } },
        versions: { orderBy: { number: "desc" }, take: 1, select: { id: true, number: true, widthMm: true, shelves: true } },
      },
    }) as Promise<{ id: string; name: string; section: string | null; targets: Target[]; versions: { id: string; number: number; widthMm: number; shelves: unknown }[] }[]>,
    agentStores(orgId, agentId, now),
  ])
  return planograms.flatMap((planogram) => {
    const [version] = planogram.versions
    const own = stores.filter((store) => targetMatches(planogram.targets, store))
    if (!version || !own.length) return []
    const shelves = readVersionShelves(version.shelves)
    const layout = rackLayout(shelves, version.widthMm, versionSizes(shelves))
    const share = (mm: number) => Math.round((mm / layout.height) * 10_000) / 10_000
    return [{
      id: planogram.id,
      name: planogram.name,
      section: planogram.section,
      versionId: version.id,
      number: version.number,
      picture: { url: `/api/v1/mtm/mobile/planograms/pictures/${version.id}`, ratio: Math.round((layout.width / layout.height) * 10_000) / 10_000 },
      // Where each shelf is on the picture, in shares of its height: the phone shows them one by one.
      shelves: layout.rows.map((row, index) => ({
        top: share(row.top),
        bottom: share(row.floor + RACK.boardMm),
        items: shelves[index].items.map((item, place) => ({ key: placeKey(index, place), name: item.name, facings: item.facings })),
      })),
      stores: own.map((store) => store.id),
    }]
  })
}

/** A version never changes, so its picture does not either; null — not this organization's, or the section is off. */
export async function phonePicture(orgId: string, versionId: string): Promise<Buffer | null> {
  if (!(await planogramsOn(orgId))) return null
  const version = await prisma.mtmPlanogramVersion.findFirst({ where: { id: versionId, organizationId: orgId }, select: { widthMm: true, shelves: true } })
  if (!version) return null
  const shelves = readVersionShelves(version.shelves)
  const imageIds = [...new Set(shelves.flatMap((shelf) => shelf.items.flatMap((item) => (item.imageId ? [item.imageId] : []))))]
  return (await rackPicture(shelves, version.widthMm, await shelfImages(orgId, imageIds))).picture
}

export type ReportInput = { visitId: string; planogramId: string; versionId: string; marks: unknown; madeAt: Date }
export type ReportResult = { ok: true; percent: number } | { ok: false; code: "DISABLED" | "VISIT_NOT_FOUND" | "VISIT_OVER" | "GONE" | "MARKS_INVALID" }

export async function saveReport(orgId: string, agentId: string, input: ReportInput, now = new Date()): Promise<ReportResult> {
  if (!(await agentSeesPlanograms(orgId, agentId))) return { ok: false, code: "DISABLED" }
  const visit = await prisma.mtmVisit.findFirst({
    where: { id: input.visitId, organizationId: orgId, agentId, deletedAt: null, status: { not: "CANCELLED" } },
    select: { checkOutAt: true },
  })
  if (!visit) return { ok: false, code: "VISIT_NOT_FOUND" }
  if (tooLate(visit, now)) return { ok: false, code: "VISIT_OVER" }
  const version = await prisma.mtmPlanogramVersion.findFirst({
    where: { id: input.versionId, planogramId: input.planogramId, organizationId: orgId, planogram: { archivedAt: null } },
    select: { shelves: true },
  })
  if (!version) return { ok: false, code: "GONE" }
  const shelves = readVersionShelves(version.shelves)
  const marks = readMarks(input.marks, shelves)
  if (!marks) return { ok: false, code: "MARKS_INVALID" }
  const score = scoreOf(shelves, marks)
  // A phone whose clock runs ahead must not make its first answer the last word.
  const madeAt = input.madeAt > now ? now : input.madeAt
  const data = { versionId: input.versionId, marks: marks as unknown as Prisma.InputJsonValue, expectedFacings: score.expected, presentFacings: score.present, madeAt }
  const key = { visitId: input.visitId, planogramId: input.planogramId }
  // One statement for «the latest word wins»: two answers at once leave the later one.
  const replace = () => prisma.mtmPlanogramReport.updateMany({ where: { ...key, organizationId: orgId, madeAt: { lte: madeAt } }, data })
  if (!(await replace()).count && !(await prisma.mtmPlanogramReport.count({ where: { ...key, organizationId: orgId } }))) {
    try {
      await prisma.mtmPlanogramReport.create({ data: { ...key, ...data, organizationId: orgId, agentId } })
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2002") throw error
      await replace()
    }
  }
  return { ok: true, percent: score.percent }
}
