import type { Prisma } from "@prisma/client"
import { liveMapAdmissibleLocationWhere } from "@/lib/mtm/live-location"

/**
 * Where an employee pressed «Начать день» (owner, 2026-12-08: «когда нажимаю
 * начать день он должен показывать где, в каких координатах я начал день —
 * может, я дома сидел и начал день, а руководство будет думать, что я в пути
 * к клиентам»).
 *
 * The workday's own start coordinate is written only by the old way of
 * starting a day; the app today sends none with START. What the phone does
 * send from the moment the day is started is its GPS, tied to the workday —
 * so the place is the day's first admissible fix, if it came within
 * {@link START_FIX_WINDOW_MS} of the start. A first fix an hour later is
 * where he was an hour later, not where he started: then nothing is said.
 */
export const START_FIX_WINDOW_MS = 20 * 60_000

export interface WorkdayStartPlace {
  latitude: number
  longitude: number
  accuracy: number | null
  /** When the fix was taken; the start's own moment when it is the workday's own coordinate. */
  recordedAt: Date
}

export interface WorkdayForStartPlace {
  id: string
  startedAt: Date
  startLatitude?: number | null
  startLongitude?: number | null
}

type LocationReader = {
  mtmAgentLocation: {
    groupBy: (args: {
      by: ["workdayId"]
      where: Prisma.MtmAgentLocationWhereInput
      _min: { recordedAt: true }
    }) => Promise<Array<{ workdayId: string | null; _min?: { recordedAt: Date | null } }>>
    findMany: (args: {
      where: Prisma.MtmAgentLocationWhereInput
      select: { workdayId: true; latitude: true; longitude: true; accuracy: true; recordedAt: true }
      orderBy: { recordedAt: "asc" }
    }) => Promise<Array<{ workdayId: string | null; latitude: number; longitude: number; accuracy: number | null; recordedAt: Date }>>
  }
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value)

/** One read for the whole roster: the first fix of each workday, then those fixes themselves. */
export async function readWorkdayStartPlaces(
  db: LocationReader,
  input: { organizationId: string; workdays: readonly (WorkdayForStartPlace | undefined)[]; maxAccuracyMeters: number },
): Promise<Map<string, WorkdayStartPlace>> {
  const places = new Map<string, WorkdayStartPlace>()
  const asked: WorkdayForStartPlace[] = []
  for (const workday of input.workdays) {
    if (!workday) continue
    if (finite(workday.startLatitude) && finite(workday.startLongitude)
      && Math.abs(workday.startLatitude) <= 90 && Math.abs(workday.startLongitude) <= 180) {
      places.set(workday.id, { latitude: workday.startLatitude, longitude: workday.startLongitude, accuracy: null, recordedAt: workday.startedAt })
    } else {
      asked.push(workday)
    }
  }
  if (asked.length === 0) return places

  const admissible = liveMapAdmissibleLocationWhere(input.maxAccuracyMeters)
  const firsts = await db.mtmAgentLocation.groupBy({
    by: ["workdayId"],
    where: { organizationId: input.organizationId, workdayId: { in: asked.map((workday) => workday.id) }, ...admissible },
    _min: { recordedAt: true },
  })
  const startedAt = new Map(asked.map((workday) => [workday.id, workday.startedAt.getTime()]))
  const pairs = firsts.flatMap((row) => {
    const first = row._min?.recordedAt
    const started = row.workdayId ? startedAt.get(row.workdayId) : undefined
    if (!row.workdayId || !first || started === undefined) return []
    return first.getTime() - started <= START_FIX_WINDOW_MS ? [{ workdayId: row.workdayId, recordedAt: first }] : []
  })
  if (pairs.length === 0) return places

  const fixes = await db.mtmAgentLocation.findMany({
    // `admissible` holds an OR of its own (the accuracy): the pairs go beside it, not over it.
    where: { organizationId: input.organizationId, AND: [admissible, { OR: pairs }] },
    select: { workdayId: true, latitude: true, longitude: true, accuracy: true, recordedAt: true },
    orderBy: { recordedAt: "asc" },
  })
  for (const fix of fixes) {
    if (!fix.workdayId || places.has(fix.workdayId)) continue
    if (!finite(fix.latitude) || !finite(fix.longitude)) continue
    places.set(fix.workdayId, { latitude: fix.latitude, longitude: fix.longitude, accuracy: finite(fix.accuracy) ? fix.accuracy : null, recordedAt: fix.recordedAt })
  }
  return places
}
