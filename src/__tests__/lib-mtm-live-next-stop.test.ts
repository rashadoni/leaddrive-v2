/** Where each employee goes next, when he is there, and when that is late (src/lib/mtm/live-next-stop.ts). */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { liveNextStop, liveStopLateMinutes, readLiveNextStops, resetLiveTripCache, type LiveRoutePointFact } from "@/lib/mtm/live-next-stop"
import { roadJourney, roadTrips } from "@/lib/mtm/road-router"

const NOW = new Date("2027-01-02T08:00:00.000Z")
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const point = (orderIndex: number, extra: Partial<LiveRoutePointFact> = {}): LiveRoutePointFact => ({
  id: `p${orderIndex}`, orderIndex, status: "PENDING", plannedTime: null, visitedAt: null,
  customerName: `Aptek ${orderIndex}`, latitude: 40.4 + orderIndex / 100, longitude: 49.8, ...extra,
})

describe("the next stop", () => {
  it("is the first one left after the latest visit, and the one passed by once nothing is after it", () => {
    const visited = point(1, { status: "VISITED", visitedAt: at(-30) })
    expect(liveNextStop([{ id: "r", status: "IN_PROGRESS", points: [point(0), visited, point(2)] }])?.point.id).toBe("p2")
    expect(liveNextStop([{ id: "r", status: "IN_PROGRESS", points: [point(0), visited] }])?.point.id).toBe("p0")
  })

  it("is not the stop he is at now", () => {
    expect(liveNextStop([{ id: "r", status: "IN_PROGRESS", points: [point(0), point(1)] }], "p0")?.point.id).toBe("p1")
  })

  it("reads all of the day's routes: the one begun first, drafts and cancelled ones never", () => {
    const routes = [
      { id: "draft", status: "DRAFT", points: [point(0, { id: "d" })] },
      { id: "cancelled", status: "CANCELLED", points: [point(0, { id: "c" })] },
      { id: "later", status: "PLANNED", points: [point(0, { id: "l", plannedTime: at(-60) })] },
      { id: "begun", status: "IN_PROGRESS", points: [point(0, { id: "b", plannedTime: at(60) })] },
    ]
    expect(liveNextStop(routes)).toMatchObject({ routeId: "begun", point: { id: "b" } })
    expect(liveNextStop(routes.slice(0, 2))).toBeNull()
  })
})

describe("late", () => {
  it("is said only past the tolerance, and never of a stop without a planned time", () => {
    expect(liveStopLateMinutes(at(0), 15 * 60, NOW)).toBeNull()
    expect(liveStopLateMinutes(at(0), 16 * 60, NOW)).toBe(16)
    expect(liveStopLateMinutes(null, 9_000, NOW)).toBeNull()
  })
})

describe("arrival by the roads", () => {
  beforeEach(() => resetLiveTripCache())
  const traveller = (agentId: string, position: { latitude: number; longitude: number } | null, planned: Date | null = null) =>
    ({ agentId, position, next: { routeId: "r", point: point(0, { plannedTime: planned }) } })

  it("gives the time and the metres, and says nothing where the roads are silent", async () => {
    const trips = vi.fn(async () => [{ seconds: 600, metres: 5_200.4 }, null])
    const found = await readLiveNextStops([traveller("a", { latitude: 40.5, longitude: 49.9 }, at(-20)), traveller("b", { latitude: 40.6, longitude: 49.9 })], NOW, trips)
    expect(found.get("a")).toMatchObject({ customerName: "Aptek 0", arrivesAt: at(10).toISOString(), metersLeft: 5_200, lateMinutes: 30 })
    expect(found.get("b")).toMatchObject({ arrivesAt: null, metersLeft: null, lateMinutes: null })
  })

  it("says no time and no lateness of somebody whose place is not shown, and does not ask the roads about him", async () => {
    const trips = vi.fn(async () => [])
    const found = await readLiveNextStops([traveller("pause", null, at(-120))], NOW, trips)
    expect(found.get("pause")).toMatchObject({ customerName: "Aptek 0", arrivesAt: null, lateMinutes: null })
    expect(trips).not.toHaveBeenCalled()
  })

  it("does not ask twice about the same trip, and survives roads that fail", async () => {
    const trips = vi.fn(async () => [{ seconds: 60, metres: 500 }])
    const same = [traveller("a", { latitude: 40.5, longitude: 49.9 })]
    await readLiveNextStops(same, NOW, trips)
    await readLiveNextStops(same, at(1), trips)
    expect(trips).toHaveBeenCalledTimes(1)
    resetLiveTripCache()
    const failed = await readLiveNextStops(same, NOW, vi.fn(async () => { throw new Error("down") }))
    expect(failed.get("a")?.arrivesAt).toBeNull()
  })
})

describe("the roads themselves", () => {
  beforeEach(() => vi.stubEnv("MTM_MAP_MATCHING_URL", "http://127.0.0.1:5000"))

  it("keeps the order of many trips across tables of forty", async () => {
    const fetcher = vi.fn(async (input: unknown) => {
      const url = new URL(String(input))
      const starts = url.searchParams.get("sources")!.split(";").length
      const first = Number(url.pathname.split("/").pop()!.split(";")[0].split(",")[1])
      const row = Array.from({ length: starts }, (_, i) => Array.from({ length: starts }, (_, j) => (i === j ? Math.round(first * 100) + i : 9_999)))
      return Response.json({ code: "Ok", durations: row, distances: row })
    }) as unknown as typeof fetch
    const trips = Array.from({ length: 41 }, (_, index) => ({ from: { latitude: index < 40 ? 1 : 2, longitude: 49 }, to: { latitude: 3, longitude: 49 } }))
    const answers = await roadTrips(trips, fetcher)
    expect(answers).toHaveLength(41)
    expect([answers[0]?.seconds, answers[39]?.seconds, answers[40]?.seconds]).toEqual([100, 139, 200])
  })

  it("returns a line with its length, or null", async () => {
    const ok = vi.fn(async () => Response.json({ code: "Ok", routes: [{ distance: 900, duration: 120, geometry: { coordinates: [[49.8, 40.4], [49.9, 40.5]] } }] })) as unknown as typeof fetch
    const places = [{ latitude: 40.4, longitude: 49.8 }, { latitude: 40.5, longitude: 49.9 }]
    expect(await roadJourney(places, ok)).toEqual({ path: [[40.4, 49.8], [40.5, 49.9]], metres: 900, seconds: 120 })
    expect(await roadJourney(places, vi.fn(async () => new Response("", { status: 500 })) as unknown as typeof fetch)).toBeNull()
  })
})
