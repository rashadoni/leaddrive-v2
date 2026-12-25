/**
 * A break is the employee's own time, told by the workday's journal
 * (owner 2026-12-25, «Исправить заново»). History guessed it from the silence
 * of the GPS: in seven ordinary days out of seven it showed no break at all —
 * a lunch was «Нет данных», a stand at the place where he ate, or a drive.
 *
 * The days run through the same functions as the API, at the default policy.
 */
import { describe, expect, it } from "vitest"
import { buildDayTrip, type DayTripEntry } from "@/lib/mtm/day-trip"
import { splitHistoryPathAtGaps } from "@/lib/mtm/history-path"
import { historyReplayCuts } from "@/lib/mtm/history-replay"
import { detectHistoryGaps, detectHistoryStops, withoutBreakPoints, type HistoryLocationPoint, type HistoryVisit } from "@/lib/mtm/location-history"
import { buildMatchChunks } from "@/lib/mtm/map-matching"
import { mtmWorkdayBreakIntervals } from "@/lib/mtm/workday-pauses"

type Spot = readonly [number, number]
const at = (clock: string) => new Date(`2026-12-22T${clock.length === 5 ? `${clock}:00` : clock}.000Z`)
const hms = (date: Date) => date.toISOString().slice(11, 19)
const HOME: Spot = [40.40, 49.80]
const DOOR: Spot = [40.50, 49.90]
const ROAD: Spot = [40.455, 49.95]
const NEXT: Spot = [40.41, 50.00]

let sequence = 0
function fixes(from: Date, to: Date, start: Spot, end: Spot = start): HistoryLocationPoint[] {
  const span = to.getTime() - from.getTime()
  const steps = Math.max(1, Math.round(span / 30_000))
  return Array.from({ length: steps + 1 }, (_, index) => ({
    id: `p${String(sequence++).padStart(6, "0")}`,
    latitude: start[0] + (end[0] - start[0]) * index / steps,
    longitude: start[1] + (end[1] - start[1]) * index / steps,
    accuracy: 8, speed: null, heading: null, battery: 80, isMoving: start !== end,
    recordedAt: new Date(from.getTime() + span * index / steps), workdayId: "w",
  }))
}
const go = (from: string, to: string, start: Spot, end?: Spot) => fixes(at(from), at(to), start, end)

function visit(checkIn: string, checkOut: string | null): HistoryVisit {
  return {
    id: "v", customerId: "c", status: checkOut ? "CHECKED_OUT" : "CHECKED_IN",
    checkInAt: at(checkIn), checkOutAt: checkOut ? at(checkOut) : null, checkInLat: DOOR[0], checkInLng: DOOR[1],
    customer: { name: "Aptek", address: null, latitude: DOOR[0], longitude: DOOR[1] },
  }
}

type Break = { startedAt: Date; endedAt: Date | null }
function day(raw: HistoryLocationPoint[], pauses: Break[], visits: HistoryVisit[] = [], completedAt: Date | null = at("18:00")) {
  const points = withoutBreakPoints(raw, pauses).filter((point, index, all) => index === 0 || point.recordedAt > all[index - 1].recordedAt)
  const gaps = detectHistoryGaps(points, 300, pauses)
  const stops = detectHistoryStops({ points, visits, radiusMeters: 50, minimumSeconds: 300, offlineThresholdSeconds: 300, pauses })
  const trip = buildDayTrip({ points, stops, visits, gaps, workday: { startedAt: at("09:00"), completedAt } })
  return { points, gaps, stops, trip }
}
const breaksOf = (...pairs: Array<[string, string]>): Break[] => pairs.map(([from, to]) => ({ startedAt: at(from), endedAt: at(to) }))
type Row = Exclude<DayTripEntry, { kind: "START" | "END" }>
const rows = (entries: DayTripEntry[]) => entries.filter((entry): entry is Row => !("at" in entry))
const told = (row: Row) => `${row.kind === "GAP" ? row.reason : row.kind === "STAY" ? `STAY${row.visit ? " visit" : ""}${row.afterBreak ? " after" : ""}` : row.kind} ${hms(row.startedAt)}-${hms(row.endedAt)}`

/** What must hold for every day with breaks. */
function holds(name: string, { points, gaps, stops, trip }: ReturnType<typeof day>, pauses: Break[]) {
  const over = pauses.filter((pause): pause is { startedAt: Date; endedAt: Date } => pause.endedAt !== null)
  const inside = (span: { startedAt: Date; endedAt: Date }) => over.some((pause) => span.startedAt < pause.endedAt && span.endedAt > pause.startedAt)
  const list = rows(trip.entries)
  const breakRows = list.filter((row) => row.kind === "GAP" && row.reason === "WORKDAY_PAUSED")
  expect(breakRows.map((row) => [row.startedAt, row.endedAt]), `${name}: the breaks are the journal's`).toEqual(over.map((pause) => [pause.startedAt, pause.endedAt]))
  expect(trip.summary.pausedSeconds, name).toBe(over.reduce((sum, pause) => sum + Math.round((pause.endedAt.getTime() - pause.startedAt.getTime()) / 1_000), 0))
  expect(list.filter((row) => !breakRows.includes(row) && inside(row)).map(told), `${name}: nothing is told inside a break`).toEqual([])
  expect(stops.filter(inside), `${name}: no stop inside a break`).toEqual([])
  for (let index = 1; index < list.length; index += 1) {
    expect(list[index].startedAt.getTime(), `${name}: ${told(list[index - 1])} / ${told(list[index])}`).toBeGreaterThanOrEqual(list[index - 1].endedAt.getTime())
  }
  // No line and no matched road joins the two sides of a break.
  const json = points.map((point) => ({ latitude: point.latitude, longitude: point.longitude, recordedAt: point.recordedAt.toISOString() }))
  const spans = gaps.map((gap) => ({ startedAt: gap.startedAt.toISOString(), endedAt: gap.endedAt.toISOString(), reason: gap.reason }))
  const cuts = historyReplayCuts(json, spans)
  const crossed = points.flatMap((point, index) => {
    const next = points[index + 1]
    return next && inside({ startedAt: point.recordedAt, endedAt: next.recordedAt }) ? [index] : []
  })
  expect(crossed.filter((index) => cuts[index] === null), `${name}: the replay is cut`).toEqual([])
  expect(splitHistoryPathAtGaps(json, spans).length, `${name}: the line is cut`).toBeLessThanOrEqual(gaps.length + 1)
  for (const chunk of buildMatchChunks(points, 100, pauses)) {
    for (let index = 1; index < chunk.length; index += 1) {
      expect(inside({ startedAt: chunk[index - 1].recordedAt as Date, endedAt: chunk[index].recordedAt as Date }), `${name}: the road is cut`).toBe(false)
    }
  }
}

const morning = () => [...go("09:00", "09:40", HOME, DOOR), ...go("09:40:30", "11:00", DOOR)]

describe("a break is told by the journal", () => {
  it("a lunch on the road, standing on one spot: the break, not a stand there", () => {
    const pauses = breaksOf(["11:20:10", "12:05:10"])
    const told_ = day([...morning(), ...go("11:00:30", "11:20", DOOR, ROAD), ...go("12:05:30", "12:25", ROAD, NEXT), ...go("12:25:30", "18:00", NEXT)], pauses)
    holds("road", told_, pauses)
    expect(told_.trip.summary).toMatchObject({ pausedSeconds: 45 * 60, unknownSeconds: 0 })
    expect(rows(told_.trip.entries).filter((row) => row.kind === "STAY" && row.latitude === ROAD[0])).toEqual([])
  })

  it("a lunch where he worked parts the stand in two", () => {
    const pauses = breaksOf(["11:00:10", "11:40:10"])
    const result = day([...morning(), ...go("11:40:30", "12:10", DOOR), ...go("12:10:30", "12:50", DOOR, NEXT), ...go("12:50:30", "18:00", NEXT)], pauses)
    holds("same place", result, pauses)
    expect(result.stops.slice(0, 2).map((stop) => [hms(stop.startedAt), hms(stop.endedAt)])).toEqual([["09:40:00", "11:00:00"], ["11:40:30", "12:10:30"]])
  })

  it("a first fix five minutes late does not turn the break into a lost signal", () => {
    const pauses = breaksOf(["11:00:10", "11:30:10"])
    const result = day([...morning(), ...go("11:35:10", "12:10", [40.48, 49.925], NEXT), ...go("12:10:30", "18:00", NEXT)], pauses)
    holds("late fix", result, pauses)
    expect(result.trip.summary).toMatchObject({ pausedSeconds: 30 * 60, unknownSeconds: 0 })
  })

  it("a four-minute break is a break, and the line is not drawn across it", () => {
    const pauses = breaksOf(["11:20:10", "11:24:10"])
    const result = day([...morning(), ...go("11:00:30", "11:20", DOOR, ROAD), ...go("11:24:30", "11:50", [40.445, 49.96], NEXT), ...go("11:50:30", "18:00", NEXT)], pauses)
    holds("short", result, pauses)
    expect(splitHistoryPathAtGaps(result.points.map((point) => ({ ...point, recordedAt: point.recordedAt.toISOString() })),
      result.gaps.map((gap) => ({ startedAt: gap.startedAt.toISOString(), endedAt: gap.endedAt.toISOString() })))).toHaveLength(2)
  })

  it("a day closed from the break shows it", () => {
    const pauses = breaksOf(["17:00:10", "18:00"])
    const result = day([...morning(), ...go("11:00:30", "11:40", DOOR, NEXT), ...go("11:40:30", "17:00", NEXT)], pauses)
    holds("last", result, pauses)
    expect(told(rows(result.trip.entries).at(-1)!)).toBe("WORKDAY_PAUSED 17:00:10-18:00:00")
  })

  it("two breaks in one silence are two, and the work between them without a fix is the lost signal", () => {
    const pauses = breaksOf(["11:00:10", "11:10:10"], ["11:30:10", "11:40:10"])
    const result = day([...morning(), ...go("11:40:20", "12:10", [40.48, 49.925], NEXT), ...go("12:10:30", "18:00", NEXT)], pauses)
    holds("two", result, pauses)
    expect(result.gaps.map((gap) => [gap.reason, hms(gap.startedAt), hms(gap.endedAt)])).toEqual([
      ["WORKDAY_PAUSED", "11:00:10", "11:10:10"],
      ["TELEMETRY_GAP", "11:10:10", "11:30:10"],
      ["WORKDAY_PAUSED", "11:30:10", "11:40:10"],
    ])
    // Where he was at the edge of a break nobody knows: no distance, no stand.
    expect(rows(result.trip.entries).find((row) => row.kind === "GAP" && row.reason === "TELEMETRY_GAP")).toMatchObject({ displacementMeters: 0, roadMeters: null })
  })

  it("an hour lost around a short break stays a lost signal", () => {
    const pauses = breaksOf(["11:30", "11:34"])
    const result = day([...morning(), ...go("12:00", "12:30", ROAD, NEXT), ...go("12:30:30", "18:00", NEXT)], pauses)
    holds("hour", result, pauses)
    expect(result.trip.summary).toMatchObject({ pausedSeconds: 4 * 60, unknownSeconds: 56 * 60 })
  })

  it("fixes taken during a break (days before 2026-10-11) say nothing", () => {
    const pauses = breaksOf(["11:00:10", "11:40:10"])
    const lunch: Spot = [40.52, 49.93]
    const result = day([...morning(), ...go("11:01", "11:10", DOOR, lunch), ...go("11:10:30", "11:39", lunch), ...go("11:40:30", "12:10", DOOR, NEXT), ...go("12:10:30", "18:00", NEXT)], pauses)
    holds("inside", result, pauses)
    expect(result.points.some((point) => point.latitude > DOOR[0])).toBe(false)
  })

  it("a visit goes on after the break, named once — also while it is still open", () => {
    const pauses = breaksOf(["10:20:10", "10:40:10"])
    const at_ = [...go("09:00", "09:40", HOME, DOOR), ...go("09:40:30", "10:20", DOOR), ...go("10:40:30", "11:10", DOOR)]
    const open = day(at_, pauses, [visit("09:42", null)], null)
    holds("open visit", open, pauses)
    expect(rows(open.trip.entries).slice(1).map(told)).toEqual(["STAY visit 09:40:00-10:20:10", "WORKDAY_PAUSED 10:20:10-10:40:10", "STAY visit after 10:40:10-11:10:00"])
    expect(open.trip.summary.visitCount).toBe(1)
    expect(open.stops.map((stop) => stop.visit?.id)).toEqual(["v", "v"])

    const closed = day([...at_, ...go("11:10:30", "11:40", DOOR, NEXT), ...go("11:40:30", "18:00", NEXT)], pauses, [visit("09:42", "11:10")])
    holds("closed visit", closed, pauses)
    expect(rows(closed.trip.entries).filter((row) => row.kind === "STAY" && row.visit && !row.afterBreak)).toHaveLength(1)
  })

  it("a break still running is not told yet, and one shift's FINISH does not end another's break", () => {
    const running: Break[] = [{ startedAt: at("11:00:10"), endedAt: null }]
    const result = day(morning(), running, [], null)
    expect(result.gaps).toEqual([])
    const event = (workdayId: string, type: string, clock: string) => ({ workdayId, type, occurredAt: at(clock) })
    expect(mtmWorkdayBreakIntervals([event("b", "PAUSE", "12:00"), event("a", "PAUSE", "11:00"), event("a", "FINISH", "12:10"), event("b", "RESUME", "12:30")]))
      .toEqual([{ startedAt: at("11:00"), endedAt: at("12:10") }, { startedAt: at("12:00"), endedAt: at("12:30") }])
  })
})

describe("three hundred random days", () => {
  it("hold the same facts", () => {
    let seed = 20261225
    const random = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648 }
    for (let number = 0; number < 300; number += 1) {
      const spots: Spot[] = Array.from({ length: 5 }, () => [40.38 + random() * 0.1, 49.8 + random() * 0.1])
      const raw: HistoryLocationPoint[] = []
      const pauses: Break[] = []
      const visits: HistoryVisit[] = []
      let clock = at("09:00").getTime()
      const after = (minutes: number) => new Date(clock += Math.round(minutes * 60) * 1_000)
      for (let leg = 0; leg < 6; leg += 1) {
        const from = spots[leg % 5]
        const to = random() < 0.3 ? from : spots[(leg + 1) % 5]
        const start = new Date(clock)
        raw.push(...fixes(start, after(2 + random() * 40), from, to))
        if (to === from && random() < 0.6) {
          visits.push({ ...visit("09:00", null), id: `v${leg}`, checkInAt: start, checkOutAt: random() < 0.8 ? new Date(clock + random() * 3_600_000) : null, checkInLat: from[0], checkInLng: from[1], customer: { name: "A", address: null, latitude: from[0], longitude: from[1] } })
        }
        if (random() < 0.6) pauses.push({ startedAt: after(random() * 8), endedAt: after(0.5 + random() * 50) })
        after(random() < 0.7 ? 0.2 : random() * 25)
      }
      holds(`day ${number}`, day(raw, pauses, visits, random() < 0.7 ? new Date(clock) : null), pauses)
    }
  })
})
