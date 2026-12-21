/**
 * Where «Начать день» was pressed (owner, 2026-12-08: «может, я дома сидел и
 * начал день, а руководство будет думать, что я в пути к клиентам»). The
 * query itself is read on a real Postgres in
 * mtm-mobile-location-break-postgres.test.ts; here, which answer wins.
 */
import { describe, expect, it } from "vitest"
import { readWorkdayStartPlaces, START_FIX_WINDOW_MS } from "@/lib/mtm/workday-start-place"

const START = new Date("2026-12-08T05:00:00.000Z")
const later = (minutes: number) => new Date(START.getTime() + minutes * 60_000)
type Fix = { workdayId: string; latitude: number; longitude: number; accuracy: number | null; recordedAt: Date }

function fakeDb(fixes: Fix[]) {
  const asked: unknown[] = []
  return {
    asked,
    mtmAgentLocation: {
      groupBy: async (args: { where: { workdayId: { in: string[] } } }) => {
        asked.push(args)
        const ids = args.where.workdayId.in
        return ids.flatMap((id) => {
          const own = fixes.filter((fix) => fix.workdayId === id)
          if (own.length === 0) return []
          return [{ workdayId: id, _min: { recordedAt: new Date(Math.min(...own.map((fix) => fix.recordedAt.getTime()))) } }]
        })
      },
      findMany: async (args: { where: { AND: [unknown, { OR: Array<{ workdayId: string; recordedAt: Date }> }] } }) => {
        asked.push(args)
        const pairs = args.where.AND[1].OR
        return fixes.filter((fix) => pairs.some((pair) => pair.workdayId === fix.workdayId && pair.recordedAt.getTime() === fix.recordedAt.getTime()))
      },
    },
  }
}

describe("where the day was started", () => {
  it("is the workday's own coordinate when it has one, and the day's first fix otherwise", async () => {
    const db = fakeDb([
      { workdayId: "w-fix", latitude: 40.41, longitude: 49.86, accuracy: 9, recordedAt: later(12) },
      { workdayId: "w-fix", latitude: 40.5, longitude: 49.9, accuracy: 5, recordedAt: later(30) },
    ])
    const places = await readWorkdayStartPlaces(db as never, {
      organizationId: "org",
      maxAccuracyMeters: 100,
      workdays: [
        { id: "w-own", startedAt: START, startLatitude: 40.3, startLongitude: 49.7 },
        { id: "w-fix", startedAt: START },
        undefined,
      ],
    })
    expect(places.get("w-own")).toEqual({ latitude: 40.3, longitude: 49.7, accuracy: null, recordedAt: START })
    expect(places.get("w-fix")).toEqual({ latitude: 40.41, longitude: 49.86, accuracy: 9, recordedAt: later(12) })
  })

  it("says nothing when the first fix came later than twenty minutes after the start: that is where he was then", async () => {
    expect(START_FIX_WINDOW_MS).toBe(20 * 60_000)
    const db = fakeDb([{ workdayId: "w-late", latitude: 40.41, longitude: 49.86, accuracy: 9, recordedAt: later(21) }])
    const places = await readWorkdayStartPlaces(db as never, { organizationId: "org", maxAccuracyMeters: 100, workdays: [{ id: "w-late", startedAt: START }] })
    expect(places.size).toBe(0)
    // Only the first fixes were asked for; no second read for nothing.
    expect(db.asked).toHaveLength(1)
  })

  it("asks the table nothing when every workday says its own place, or there is none", async () => {
    const db = fakeDb([])
    await readWorkdayStartPlaces(db as never, { organizationId: "org", maxAccuracyMeters: 100, workdays: [undefined, { id: "w", startedAt: START, startLatitude: 1, startLongitude: 2 }] })
    expect(db.asked).toHaveLength(0)
  })

  it("keeps the accuracy rule beside the pairs, never overwritten by them", async () => {
    const db = fakeDb([{ workdayId: "w", latitude: 40.41, longitude: 49.86, accuracy: 9, recordedAt: later(1) }])
    await readWorkdayStartPlaces(db as never, { organizationId: "org", maxAccuracyMeters: 50, workdays: [{ id: "w", startedAt: START }] })
    const read = db.asked[1] as { where: { AND: [{ OR: unknown[] }, unknown] } }
    expect(read.where.AND[0].OR).toEqual([{ accuracy: null }, { accuracy: { gte: 0, lte: 50 } }])
  })
})
